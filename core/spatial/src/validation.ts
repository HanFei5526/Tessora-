import { validateFrame } from '@tessora/contracts';
import type { FloorPlan, Issue, ValidationResult } from '@tessora/contracts';
import { validateNetPolygon } from './polygon';

const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const numbers = (value: unknown): value is [number, number] =>
  Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);

export function validateNetFloorPlan(input: unknown): ValidationResult<FloorPlan> {
  const issue = (path: string, message: string): Issue => ({ code: 'invalid', path, message });
  if (!record(input)) return { ok: false, issues: [issue('', 'Expected a floor plan.')] };

  const plan = input;
  const issues: Issue[] = [];
  const frame = validateFrame(input.frame);
  if (!frame.ok) issues.push(...frame.issues.map(entry => ({ ...entry, path: 'frame.' + entry.path })));
  for (const key of ['id', 'revision']) {
    if (!nonempty(input[key])) issues.push(issue(key, 'Expected a nonempty identifier.'));
  }

  function readCollection(key: string): Record<string, unknown>[] {
    const values = plan[key];
    if (!Array.isArray(values) || !values.every(record)) {
      issues.push(issue(key, 'Expected an array of records.'));
      return [];
    }
    return values;
  }

  function collectIds(key: string, values: Record<string, unknown>[]) {
    const ids = new Set<string>();
    values.forEach(({ id }, i) => {
      if (!nonempty(id) || ids.has(id)) issues.push(issue(key + '.' + i + '.id', 'Expected a unique identifier.'));
      else ids.add(id);
    });
    return ids;
  }

  const rooms = readCollection('rooms');
  const elements = readCollection('elements');
  const walls = readCollection('walls');
  const openings = readCollection('openings');
  const windows = plan.windows === undefined ? [] : readCollection('windows');
  collectIds('windows', windows);
  const connections = readCollection('connections');
  const roomIds = collectIds('rooms', rooms);
  const wallIds = collectIds('walls', walls);
  const openingIds = collectIds('openings', openings);
  collectIds('elements', elements);
  rooms.forEach((room, i) => issues.push(...validateNetPolygon(room.boundary, 'rooms.' + i + '.boundary')));
  elements.forEach((element, i) => {
    const path = 'elements.' + i;
    issues.push(...validateNetPolygon(element.footprint, path + '.footprint'));
    if (element.kind !== undefined && element.kind !== 'column') {
      issues.push(issue(path + '.kind', 'Expected a column.'));
    }
    if (element.role !== 'reference' && element.role !== 'confirmed-exclusion') {
      issues.push(issue(path + '.role', 'Expected a reference or a confirmed exclusion.'));
    }
  });
  const wallLengths = new Map<unknown, number>();
  walls.forEach((wall, i) => {
    const axis = wall.axis;
    const path = 'walls.' + i;
    if (!Array.isArray(axis) || axis.length !== 2 || !numbers(axis[0]) || !numbers(axis[1])) {
      issues.push(issue(path + '.axis', 'Expected two finite points.'));
    } else {
      const length = Math.hypot(axis[1][0] - axis[0][0], axis[1][1] - axis[0][1]);
      if (length > 0 && Number.isFinite(length)) wallLengths.set(wall.id, length);
      else issues.push(issue(path + '.axis', 'Expected a finite, positive wall length.'));
    }
    if (typeof wall.thickness !== 'number' || !Number.isFinite(wall.thickness) || wall.thickness <= 0) {
      issues.push(issue(path + '.thickness', 'Expected a finite, positive thickness.'));
    }
  });
  openings.forEach((opening, i) => {
    const path = 'openings.' + i;
    if (!nonempty(opening.wallId) || !wallIds.has(opening.wallId)) issues.push(issue(path + '.wallId', 'Unknown wall.'));
    const span = opening.spanMm;
    if (!numbers(span) || span[0] < 0 || span[0] >= span[1] || span[1] > (wallLengths.get(opening.wallId) ?? 0)) {
      issues.push(issue(path + '.spanMm', 'Expected a span contained by the wall axis.'));
    }
  });
  windows.forEach((item, i) => {
    const span = item.spanMm;
    if (openingIds.has(String(item.id)) || !numbers(span) || span[0] < 0 || span[1] <= span[0]
      || span[1] > (wallLengths.get(item.wallId) ?? 0)
      || typeof item.sillMm !== 'number' || !Number.isFinite(item.sillMm) || item.sillMm < 0
      || typeof item.heightMm !== 'number' || !Number.isFinite(item.heightMm) || item.heightMm <= 0) {
      issues.push(issue('windows.' + i, '窗户尺寸或所在墙段无效。'));
      return;
    }
    if ([...openings, ...windows.slice(0,i)].some(other => other.wallId === item.wallId
      && numbers(other.spanMm) && other.spanMm[0] < span[1] && other.spanMm[1] > span[0])) {
      issues.push(issue('windows.' + i, '窗户与其他门窗重叠。'));
    }
  });
  connections.forEach((connection, i) => {
    const path = 'connections.' + i;
    if (!nonempty(connection.openingId) || !openingIds.has(connection.openingId)) {
      issues.push(issue(path + '.openingId', 'Unknown opening.'));
    }
    const rooms = connection.rooms;
    if (!Array.isArray(rooms) || rooms.length !== 2 || !roomIds.has(rooms[0])
      || (rooms[1] !== null && (!roomIds.has(rooms[1]) || rooms[0] === rooms[1]))) {
      issues.push(issue(path + '.rooms', 'Expected distinct referenced rooms or one exterior endpoint.'));
    }
    issues.push(...validateNetPolygon(connection.threshold, path + '.threshold'));
  });

  return issues.length ? { ok: false, issues } : { ok: true, value: input as unknown as FloorPlan };
}
