import type {
  FloorPlan, Id, Opening, Point, Polygon, Ring, Room, SpatialConnection, ValidationResult, Wall, WallWindow,
} from '@tessora/contracts';
import {
  ensureCCW, pointInPolygon, pointInRing, polygonArea, polygonsOverlap, ringCollision, ringCentroid, ringSignedArea, validateNetPolygon,
} from './polygon';
import { extractWallLoops, planarizeWalls, pointsClose, roundCoord, roundPoint } from './wall-network';

type WallIds = readonly [south: Id, east: Id, north: Id, west: Id];

export function rectangle(origin: Point, width: number, height: number): Polygon {
  const [x, y] = origin;
  return { outer: [[x, y], [x + width, y], [x + width, y + height], [x, y + height]], holes: [] };
}

function invalid(path: string, message: string): ValidationResult<never> {
  return { ok: false, issues: [{ code: 'invalid-wall-model', path, message }] };
}

function intersectOffsetLines(
  p1: Point, d1: Point, n1: Point, off1: number,
  p2: Point, d2: Point, n2: Point, off2: number,
): Point | null {
  const a1: Point = [p1[0] + n1[0] * off1, p1[1] + n1[1] * off1];
  const a2: Point = [p2[0] + n2[0] * off2, p2[1] + n2[1] * off2];
  const cross = d1[0] * d2[1] - d1[1] * d2[0];
  if (Math.abs(cross) <= 1e-8) {
    // Collinear segments: continue straight if same direction and matching offset.
    const dot = d1[0] * d2[0] + d1[1] * d2[1];
    if (dot > 0 && Math.abs(off1 - off2) <= 1e-4) return roundPoint(a2);
    return null;
  }
  const diff: Point = [a2[0] - a1[0], a2[1] - a1[1]];
  const t = (diff[0] * d2[1] - diff[1] * d2[0]) / cross;
  return roundPoint([a1[0] + t * d1[0], a1[1] + t * d1[1]]);
}

function offsetAxisLoop(points: readonly Point[], offsets: readonly number[], sign: 1 | -1): Ring | null {
  const count = points.length;
  if (count < 3 || offsets.length !== count) return null;
  const dirs: Point[] = [];
  const normals: Point[] = [];
  for (let i = 0; i < count; i++) {
    const a = points[i];
    const b = points[(i + 1) % count];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!(len > 1e-6) || !Number.isFinite(len)) return null;
    const dx = (b[0] - a[0]) / len;
    const dy = (b[1] - a[1]) / len;
    dirs.push([dx, dy]);
    // For CCW loop, left inward normal is (-dy, dx). sign = 1 -> inward; sign = -1 -> outward.
    normals.push([-dy * sign, dx * sign]);
  }
  const result: Point[] = [];
  for (let i = 0; i < count; i++) {
    const prev = (i - 1 + count) % count;
    const cross = dirs[prev][0] * dirs[i][1] - dirs[prev][1] * dirs[i][0];
    const dot = dirs[prev][0] * dirs[i][0] + dirs[prev][1] * dirs[i][1];
    if (Math.abs(cross) <= 1e-8 && dot > 0 && Math.abs(offsets[prev] - offsets[i]) > 1e-4) {
      // A thickness transition along a straight wall has two face corners.
      result.push(roundPoint([points[i][0] + normals[prev][0] * offsets[prev], points[i][1] + normals[prev][1] * offsets[prev]]));
      result.push(roundPoint([points[i][0] + normals[i][0] * offsets[i], points[i][1] + normals[i][1] * offsets[i]]));
      continue;
    }
    const corner = intersectOffsetLines(
      points[prev], dirs[prev], normals[prev], offsets[prev],
      points[i], dirs[i], normals[i], offsets[i],
    );
    if (!corner) return null;
    result.push(corner);
  }
  return result;
}

function chainWallLoop(walls: readonly Wall[]): { points: Point[]; orderedWalls: Wall[] } | null {
  if (walls.length < 3) return null;
  for (const startReversed of [false, true]) {
    const first = walls[0];
    const firstStart = startReversed ? first.axis[1] : first.axis[0];
    let currentEnd = startReversed ? first.axis[0] : first.axis[1];
    const points: Point[] = [firstStart];
    const ordered: Wall[] = [first];
    const remaining = walls.slice(1);
    let ok = true;
    while (remaining.length > 0) {
      const idx = remaining.findIndex(w => pointsClose(w.axis[0], currentEnd) || pointsClose(w.axis[1], currentEnd));
      if (idx === -1) { ok = false; break; }
      const [nextWall] = remaining.splice(idx, 1);
      const forward = pointsClose(nextWall.axis[0], currentEnd);
      points.push(currentEnd);
      ordered.push(nextWall);
      currentEnd = forward ? nextWall.axis[1] : nextWall.axis[0];
    }
    if (ok && pointsClose(currentEnd, firstStart)) {
      if (ringSignedArea(points) < 0) {
        const revPoints: Point[] = [];
        const revWalls: Wall[] = [];
        for (let i = points.length - 1; i >= 0; i--) {
          revPoints.push(points[(i + 1) % points.length]);
          revWalls.push(ordered[i]);
        }
        return { points: revPoints, orderedWalls: revWalls };
      }
      return { points, orderedWalls: ordered };
    }
  }
  return null;
}

export function deriveRoomBoundary(room: Room, walls: readonly Wall[]): ValidationResult<Polygon> {
  if (!room.wallBoundary) return { ok: true, value: room.boundary };

  if (room.wallBoundary.kind === 'rectangular-wall-axes') {
    if (!Array.isArray(room.wallBoundary.wallIds)
      || room.wallBoundary.wallIds.length !== 4 || new Set(room.wallBoundary.wallIds).size !== 4) {
      return invalid('room.wallBoundary', '矩形墙组需要四道不同的墙。');
    }
    const [south, east, north, west] = room.wallBoundary.wallIds.map(id => walls.find(wall => wall.id === id));
    if (!south || !east || !north || !west) return invalid('room.wallBoundary', '房间引用的墙体缺失。');
    const group = [south, east, north, west];
    const closed = group.every((wall, i) => {
      const end = wall.axis[1];
      const start = group[(i + 1) % 4].axis[0];
      return end[0] === start[0] && end[1] === start[1];
    });
    const [x, y] = south.axis[0];
    const right = south.axis[1][0];
    const top = east.axis[1][1];
    if (!closed || south.axis[1][1] !== y || east.axis[1][0] !== right
      || north.axis[1][1] !== top || west.axis[0][0] !== x || right <= x || top <= y
      || group.some(wall => !Number.isFinite(wall.thickness) || wall.thickness <= 0)) {
      return invalid('walls', '墙轴线须组成闭合的逆时针矩形，墙厚须为正数。');
    }
    const leftFace = x + west.thickness / 2;
    const lowerFace = y + south.thickness / 2;
    const width = right - east.thickness / 2 - leftFace;
    const height = top - north.thickness / 2 - lowerFace;
    if (width <= 0 || height <= 0) return invalid('walls.thickness', '墙厚使房间没有可用净面。');
    return { ok: true, value: { ...rectangle([leftFace, lowerFace], width, height), holes: room.boundary.holes } };
  }

  // General closed wall loop (concave, slanted, variable wall thickness, shared walls).
  const { wallIds } = room.wallBoundary;
  if (!Array.isArray(wallIds) || wallIds.length < 3 || new Set(wallIds).size !== wallIds.length) {
    return invalid('room.wallBoundary', '墙体闭合环至少需要三道不同的墙。');
  }
  const resolved = wallIds.map(id => walls.find(wall => wall.id === id));
  if (resolved.some(wall => !wall)) return invalid('room.wallBoundary', '房间引用的墙体缺失。');
  const loopWalls = resolved as Wall[];
  if (loopWalls.some(wall => !Number.isFinite(wall.thickness) || wall.thickness <= 0)) {
    return invalid('walls.thickness', '墙厚须为正数。');
  }
  const chained = chainWallLoop(loopWalls);
  if (!chained) return invalid('walls', '墙轴线未能组成闭合多边形环。');
  const offsets = chained.orderedWalls.map(wall => wall.thickness / 2);
  const derivedOuter = offsetAxisLoop(chained.points, offsets, 1);
  if (!derivedOuter) return invalid('walls', '墙体交角或墙厚无法派生有效内净面。');
  const polygon: Polygon = { outer: derivedOuter, holes: room.boundary.holes };
  const issues = validateNetPolygon(polygon, 'room.boundary');
  if (issues.length > 0 || polygonArea(polygon) <= 0) {
    return invalid('walls.thickness', '墙厚或墙体夹角使房间没有有效可用净面。');
  }
  return { ok: true, value: polygon };
}

export function openingFootprint(wall: Wall, spanMm: readonly [number, number]): Polygon | null {
  const [start, end] = wall.axis;
  const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
  if (!(length > 0)) return null;
  const dx = (end[0] - start[0]) / length;
  const dy = (end[1] - start[1]) / length;
  const half = wall.thickness / 2;
  const pt = (along: number, normal: number): Point =>
    roundPoint([start[0] + along * dx - normal * dy, start[1] + along * dy + normal * dx]);
  return {
    outer: [pt(spanMm[0], -half), pt(spanMm[1], -half), pt(spanMm[1], half), pt(spanMm[0], half)],
    holes: [],
  };
}

function detectAdjacentRooms(wall: Wall, spanMm: readonly [number, number], rooms: readonly Room[]): readonly [Id, Id | null] | null {
  if (rooms.length === 0) return null;
  const [start, end] = wall.axis;
  const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
  if (!(length > 0)) return null;
  const dx = (end[0] - start[0]) / length;
  const dy = (end[1] - start[1]) / length;
  const midAlong = (spanMm[0] + spanMm[1]) / 2;
  const probeOffset = wall.thickness / 2 + 10;
  const leftProbe: Point = [start[0] + midAlong * dx - probeOffset * dy, start[1] + midAlong * dy + probeOffset * dx];
  const rightProbe: Point = [start[0] + midAlong * dx + probeOffset * dy, start[1] + midAlong * dy - probeOffset * dx];
  const leftRoom = rooms.find(room => pointInPolygon(leftProbe, room.boundary));
  const rightRoom = rooms.find(room => pointInPolygon(rightProbe, room.boundary));
  if (leftRoom && rightRoom && leftRoom.id !== rightRoom.id) return [leftRoom.id, rightRoom.id];
  if (leftRoom) return [leftRoom.id, null];
  if (rightRoom) return [rightRoom.id, null];
  // Fallback: match any room referencing this wall.
  const owner = rooms.find(room => room.wallBoundary?.wallIds.includes(wall.id));
  return owner ? [owner.id, null] : null;
}

export function recomputeConnections(plan: FloorPlan): readonly SpatialConnection[] {
  const connections: SpatialConnection[] = [];
  for (const opening of plan.openings) {
    const wall = plan.walls.find(item => item.id === opening.wallId);
    if (!wall) continue;
    const threshold = openingFootprint(wall, opening.spanMm);
    const rooms = detectAdjacentRooms(wall, opening.spanMm, plan.rooms);
    if (threshold && rooms) {
      connections.push({ openingId: opening.id, rooms, threshold });
    }
  }
  return connections;
}

export interface RectangularRoomInput {
  readonly id: Id;
  readonly origin: Point;
  readonly width: number;
  readonly height: number;
  readonly thickness: number;
  readonly southOpening?: { readonly offset: number; readonly width: number };
}

/** Width and height reference the wall axes when thickness is positive. */
export function updateRectangularRoom(
  plan: FloorPlan, input: RectangularRoomInput, revision: string,
): ValidationResult<FloorPlan> {
  const { id, origin, width, height, thickness, southOpening } = input;
  if (![...origin, width, height, thickness, origin[0] + width, origin[1] + height].every(Number.isFinite) || width <= 0 || height <= 0 || thickness < 0) {
    return invalid('dimensions', '请输入有限坐标、正数长宽及非负墙厚。');
  }
  const oldRoom = plan.rooms.find(room => room.id === id);
  const previousIds = oldRoom?.wallBoundary?.wallIds ?? [];
  const otherWallRefs = new Set(
    plan.rooms.filter(r => r.id !== id).flatMap(r => r.wallBoundary?.wallIds ?? []),
  );
  const removableIds = previousIds.filter(wId => !otherWallRefs.has(wId));
  const oldOpeningIds = new Set(plan.openings.filter(opening => removableIds.includes(opening.wallId)).map(item => item.id));
  const walls = plan.walls.filter(wall => !removableIds.includes(wall.id));
  const openings = plan.openings.filter(opening => !oldOpeningIds.has(opening.id));
  const connections = plan.connections.filter(item => !oldOpeningIds.has(item.openingId));
  const axisBoundary = rectangle(origin, width, height);
  let room: Room = { id, ...(oldRoom?.name ? { name: oldRoom.name } : {}), boundary: axisBoundary };
  if (thickness > 0) {
    const wallIds: WallIds = [id + '-south', id + '-east', id + '-north', id + '-west'];
    const group = wallIds.map((wId, index): Wall => ({
      id: wId, thickness, axis: [axisBoundary.outer[index], axisBoundary.outer[(index + 1) % 4]],
    }));
    room = { ...room, wallBoundary: { kind: 'rectangular-wall-axes', wallIds } };
    const boundary = deriveRoomBoundary(room, group);
    if (!boundary.ok) return boundary;
    room = { ...room, boundary: boundary.value };
    walls.push(...group);
    if (southOpening) {
      const { offset, width: gap } = southOpening;
      if (![offset, gap].every(Number.isFinite) || gap <= 0 || offset < thickness / 2
        || offset + gap > width - thickness / 2) {
        return invalid('southOpening', '门洞须落在南墙内侧两端之间，并保留完整墙角。');
      }
      const opening: Opening = { id: id + '-door', wallId: wallIds[0], spanMm: [offset, offset + gap] };
      openings.push(opening);
      connections.push({
        openingId: opening.id, rooms: [id, null],
        threshold: rectangle([origin[0] + offset, origin[1] - thickness / 2], gap, thickness),
      });
    }
  }
  for (const pane of plan.windows ?? []) {
    if (!removableIds.includes(pane.wallId)) continue;
    const host = walls.find(w => w.id === pane.wallId);
    if (!host || pane.spanMm[1] > Math.hypot(host.axis[1][0]-host.axis[0][0],host.axis[1][1]-host.axis[0][1])
      || openings.some(o => o.wallId === pane.wallId && o.spanMm[0] < pane.spanMm[1] && o.spanMm[1] > pane.spanMm[0])) {
      return invalid('windows', '调整后无法保留原有窗户，请先移动或删除窗户。');
    }
  }
  const rooms = oldRoom ? plan.rooms.map(previous => previous.id === id ? room : previous) : [...plan.rooms, room];
  return { ok: true, value: { ...plan, revision, rooms, walls, openings, connections } };
}

export function outerWallEnvelope(room: Room, walls: readonly Wall[]): Ring | null {
  if (!room.wallBoundary) return null;
  if (room.wallBoundary.kind === 'rectangular-wall-axes') {
    const [south, east, north, west] = room.wallBoundary.wallIds.map(id => walls.find(wall => wall.id === id));
    if (!south || !east || !north || !west) return null;
    const x = south.axis[0][0] - west.thickness / 2;
    const y = south.axis[0][1] - south.thickness / 2;
    const right = south.axis[1][0] + east.thickness / 2;
    const top = east.axis[1][1] + north.thickness / 2;
    if (right <= x || top <= y) return null;
    return [roundPoint([x, y]), roundPoint([right, y]), roundPoint([right, top]), roundPoint([x, top])];
  }
  const resolved = room.wallBoundary.wallIds.map(id => walls.find(wall => wall.id === id));
  if (resolved.length < 3 || resolved.some(wall => !wall)) return null;
  const loopWalls = resolved as Wall[];
  if (loopWalls.some(wall => !Number.isFinite(wall.thickness) || wall.thickness <= 0)) return null;
  const chained = chainWallLoop(loopWalls);
  if (!chained) return null;
  const offsets = chained.orderedWalls.map(wall => wall.thickness / 2);
  const outward = offsetAxisLoop(chained.points, offsets, -1);
  return outward ? ensureCCW(outward) : null;
}

function ringStrictlyInside(inner: Ring, outer: Ring): boolean {
  return inner.length >= 3
    && inner.every(pt => pointInRing(pt, outer))
    && !ringCollision(inner, outer);
}

/**
 * Boolean-subtracts enclosed wall-loop island rooms (e.g. interior courtyard atriums or floating service pods)
 * from their directly enclosing wall room as exact wall-outer-face polygon holes.
 */
function applyContainedWallIslandHoles(wallRooms: readonly Room[], walls: readonly Wall[]): Room[] {
  if (wallRooms.length < 2) return [...wallRooms];
  const envelopes = new Map<Id, Ring>();
  const outerAreas = new Map<Id, number>();
  for (const room of wallRooms) {
    outerAreas.set(room.id, Math.abs(ringSignedArea(room.boundary.outer)));
    const env = outerWallEnvelope(room, walls);
    if (env) envelopes.set(room.id, env);
  }

  // Build containment relation: inner is contained in outer if inner's outer-wall envelope lies strictly inside outer's net ring.
  const containedBy = new Map<Id, Id[]>();
  for (const outer of wallRooms) {
    const outerArea = outerAreas.get(outer.id) ?? 0;
    const children: Id[] = [];
    for (const inner of wallRooms) {
      if (inner.id === outer.id) continue;
      if ((outerAreas.get(inner.id) ?? 0) >= outerArea) continue;
      const env = envelopes.get(inner.id);
      if (env && ringStrictlyInside(env, outer.boundary.outer)) {
        children.push(inner.id);
      }
    }
    containedBy.set(outer.id, children);
  }

  return wallRooms.map(room => {
    const allChildren = containedBy.get(room.id) ?? [];
    // Keep only direct island children (exclude grandchildren already subtracted from an intermediate child).
    const directChildren = allChildren.filter(childId =>
      !allChildren.some(otherId => otherId !== childId && (containedBy.get(otherId) ?? []).includes(childId)));
    const islandHoles: Ring[] = [];
    for (const childId of directChildren) {
      const env = envelopes.get(childId);
      if (!env) continue;
      if (islandHoles.some(existing => ringCollision(existing, env) || pointInRing(env[0], existing) || pointInRing(existing[0], env))) {
        continue;
      }
      islandHoles.push(env);
    }
    if (islandHoles.length === 0) return room;
    const candidate: Polygon = { outer: room.boundary.outer, holes: islandHoles };
    if (validateNetPolygon(candidate, 'room.boundary').length === 0 && polygonArea(candidate) > 0) {
      return { ...room, boundary: candidate };
    }
    return room;
  });
}

function matchPreviousRoom(
  centroid: Point,
  wallIds: readonly Id[],
  previousRooms: readonly Room[],
  claimed: Set<Id>,
): Room | undefined {
  // Prefer a previous wall-derived room containing the centroid or sharing the same walls.
  const byInside = previousRooms.find(r => !claimed.has(r.id) && r.wallBoundary && pointInPolygon(centroid, r.boundary));
  if (byInside) return byInside;
  let best: Room | undefined;
  let bestOverlap = 0;
  for (const r of previousRooms) {
    if (claimed.has(r.id) || !r.wallBoundary) continue;
    const overlap = wallIds.filter(id => r.wallBoundary!.wallIds.includes(id)).length;
    if (overlap > bestOverlap) { bestOverlap = overlap; best = r; }
  }
  return bestOverlap >= 2 ? best : undefined;
}

function rebuildWallRooms(
  plan: FloorPlan,
  walls: readonly Wall[],
  openings: readonly Opening[],
  revision: string,
  makeId: () => string,
): FloorPlan {
  const netRooms = plan.rooms.filter(room => !room.wallBoundary);
  const oldWallRooms = plan.rooms.filter(room => Boolean(room.wallBoundary));
  const extracted = extractWallLoops(walls);
  const claimed = new Set<Id>();
  const nextWallRooms: Room[] = [];

  // An enclosed exterior court has a bounded face too. Preserve it when
  // its entire perimeter already belongs to surrounding, intact wall rooms.
  const sameLoop = (ids: readonly Id[], other: readonly Id[]) =>
    ids.length === other.length && ids.every(id => other.includes(id));
  const intact = oldWallRooms.filter(room =>
    extracted.some(loop => sameLoop(loop.wallIds, room.wallBoundary!.wallIds)));
  const owned = new Set(intact.flatMap(room => room.wallBoundary!.wallIds));
  const changed = oldWallRooms.filter(room => !intact.includes(room));
  for (const loop of extracted) {
    const exact = intact.find(room => sameLoop(loop.wallIds, room.wallBoundary!.wallIds));
    if (!exact && loop.wallIds.every(id => owned.has(id))) continue;
    const centroid = ringCentroid(loop.axisPolygon);
    const matched = exact ?? matchPreviousRoom(centroid, loop.wallIds, changed, claimed);
    if (matched) claimed.add(matched.id);
    const candidate: Room = {
      id: matched?.id ?? makeId(),
      ...(matched?.name ? { name: matched.name } : {}),
      boundary: { outer: loop.axisPolygon, holes: [] },
      wallBoundary: { kind: 'wall-loop', wallIds: loop.wallIds },
    };
    const derived = deriveRoomBoundary(candidate, walls);
    if (derived.ok) {
      nextWallRooms.push({ ...candidate, boundary: derived.value });
    }
  }

  const clippedWallRooms = applyContainedWallIslandHoles(nextWallRooms, walls);
  const nextPlan: FloorPlan = {
    ...plan,
    revision,
    rooms: [...netRooms, ...clippedWallRooms],
    walls,
    openings,
    connections: [],
  };
  return { ...nextPlan, connections: recomputeConnections(nextPlan) };
}

/** Rebuild closed rooms from wall axes; hosted openings do not break enclosure. */
function planarizeHosted(plan: FloorPlan, walls: readonly Wall[], makeId: () => string) {
  const result = planarizeWalls(walls, [...plan.openings, ...plan.windows ?? []], makeId);
  const ids = new Set(plan.windows?.map(w => w.id));
  const windows = result.openings.filter((o): o is WallWindow => ids.has(o.id));
  if (windows.length !== ids.size) return;
  return {
    plan: ids.size ? { ...plan, windows } : plan,
    walls: result.walls,
    openings: result.openings.filter(o => !ids.has(o.id)),
  };
}

export function recognizeWallRooms(plan: FloorPlan, revision: string, makeId: () => string): FloorPlan {
  const planar = planarizeHosted(plan, plan.walls, makeId);
  if (!planar) return plan;
  plan = planar.plan;
  return rebuildWallRooms(plan, planar.walls, planar.openings, revision, makeId);
}

export function addWallSegment(
  plan: FloorPlan,
  segment: { readonly start: Point; readonly end: Point; readonly thickness: number },
  revision: string,
  makeId: () => string,
): ValidationResult<FloorPlan> {
  const start = roundPoint(segment.start);
  const end = roundPoint(segment.end);
  const len = Math.hypot(end[0] - start[0], end[1] - start[1]);
  if (![...start, ...end, segment.thickness].every(Number.isFinite) || len <= 1 || segment.thickness <= 0) {
    return invalid('wall', '墙体长度须大于 1 mm 且墙厚须为正数。');
  }
  const newWall: Wall = { id: makeId(), axis: [start, end], thickness: segment.thickness };
  const planar = planarizeHosted(plan, [...plan.walls, newWall], makeId);
  if (!planar) return invalid('windows', '墙体穿过窗户，请先调整窗户位置。');
  plan = planar.plan;
  return { ok: true, value: rebuildWallRooms(plan, planar.walls, planar.openings, revision, makeId) };
}

export function createWallLoopRoom(
  plan: FloorPlan,
  input: { readonly id?: Id; readonly name?: string; readonly axisPoints: readonly Point[]; readonly thickness: number },
  revision: string,
  makeId: () => string,
): ValidationResult<FloorPlan> {
  if (!Number.isFinite(input.thickness) || input.thickness <= 0) {
    return invalid('thickness', '墙厚须为正数。');
  }
  const ccw = ensureCCW(input.axisPoints.map(roundPoint));
  const check = validateNetPolygon({ outer: ccw, holes: [] }, 'axisPoints');
  if (check.length > 0) return { ok: false, issues: check };

  const newWalls: Wall[] = ccw.map((pt, i) => ({
    id: makeId(),
    axis: [pt, ccw[(i + 1) % ccw.length]],
    thickness: input.thickness,
  }));
  const planar = planarizeHosted(plan, [...plan.walls, ...newWalls], makeId);
  if (!planar) return invalid('windows', '墙体穿过窗户，请先调整窗户位置。');
  plan = planar.plan;
  const next = rebuildWallRooms(plan, planar.walls, planar.openings, revision, makeId);
  if (input.id || input.name) {
    const centroid = ringCentroid(ccw);
    const created = next.rooms.find(r => r.wallBoundary && pointInPolygon(centroid, r.boundary));
    if (created && !plan.rooms.some(r => r.id === created.id)) {
      const renamed = next.rooms.map(r => r.id === created.id
        ? { ...r, ...(input.id ? { id: input.id } : {}), ...(input.name ? { name: input.name } : {}) }
        : r);
      const updated = { ...next, rooms: renamed };
      return { ok: true, value: { ...updated, connections: recomputeConnections(updated) } };
    }
  }
  return { ok: true, value: next };
}

export function updateWallProperties(
  plan: FloorPlan,
  wallId: Id,
  patch: { readonly axis?: readonly [Point, Point]; readonly thickness?: number },
  revision: string,
): ValidationResult<FloorPlan> {
  const existing = plan.walls.find(w => w.id === wallId);
  if (!existing) return invalid('wallId', '未找到指定墙体。');
  const nextAxis = patch.axis ? [roundPoint(patch.axis[0]), roundPoint(patch.axis[1])] as const : existing.axis;
  const nextThickness = patch.thickness ?? existing.thickness;
  const len = Math.hypot(nextAxis[1][0] - nextAxis[0][0], nextAxis[1][1] - nextAxis[0][1]);
  if (![...nextAxis[0], ...nextAxis[1], nextThickness].every(Number.isFinite) || len <= 1 || nextThickness <= 0) {
    return invalid('wall', '墙体坐标须有效且长度、墙厚为正数。');
  }

  const nextWalls = plan.walls.map(w => w.id === wallId ? { ...w, axis: nextAxis, thickness: nextThickness } : w);
  if (plan.windows?.some(w => w.wallId === wallId && w.spanMm[1] > len)) {
    return invalid('windows', '墙体缩短后无法容纳原有窗户。');
  }
  const nextOpenings: Opening[] = [];
  for (const opening of plan.openings) {
    if (opening.wallId !== wallId) { nextOpenings.push(opening); continue; }
    if (opening.spanMm[1] > len) {
      return invalid('openings', '墙体缩短后无法容纳原有门洞，请先调整或删除门洞。');
    }
    nextOpenings.push(opening);
  }

  const nextRooms: Room[] = [];
  for (const room of plan.rooms) {
    if (!room.wallBoundary?.wallIds.includes(wallId)) {
      nextRooms.push(room);
      continue;
    }
    const derived = deriveRoomBoundary({ ...room, boundary: { ...room.boundary, holes: [] } }, nextWalls);
    if (!derived.ok) return derived;
    nextRooms.push({ ...room, boundary: derived.value });
  }
  const wallOnly = nextRooms.filter(r => Boolean(r.wallBoundary));
  const clippedWallMap = new Map(applyContainedWallIslandHoles(wallOnly, nextWalls).map(r => [r.id, r]));
  const syncedRooms = nextRooms.map(r => clippedWallMap.get(r.id) ?? r);

  const nextPlan: FloorPlan = { ...plan, revision, rooms: syncedRooms, walls: nextWalls, openings: nextOpenings, connections: [] };
  return { ok: true, value: { ...nextPlan, connections: recomputeConnections(nextPlan) } };
}

export function removeWall(
  plan: FloorPlan,
  wallId: Id,
  revision: string,
  makeId: () => string,
): ValidationResult<FloorPlan> {
  if (!plan.walls.some(w => w.id === wallId)) return invalid('wallId', '未找到指定墙体。');
  if (plan.windows) plan = { ...plan, windows: plan.windows.filter(w => w.wallId !== wallId) };
  const walls = plan.walls.filter(w => w.id !== wallId);
  const openings = plan.openings.filter(o => o.wallId !== wallId);
  return { ok: true, value: rebuildWallRooms(plan, walls, openings, revision, makeId) };
}

export function placeOpening(
  plan: FloorPlan,
  input: { readonly id: Id; readonly wallId: Id; readonly offsetMm: number; readonly widthMm: number; readonly window?: Pick<WallWindow, 'sillMm' | 'heightMm'> },
  revision: string,
): ValidationResult<FloorPlan> {
  const wall = plan.walls.find(w => w.id === input.wallId);
  if (!wall) return invalid('wallId', '门窗须附着在已有的墙体上。');
  const wallLen = Math.hypot(wall.axis[1][0] - wall.axis[0][0], wall.axis[1][1] - wall.axis[0][1]);
  const { offsetMm, widthMm } = input;
  if (![offsetMm, widthMm].every(Number.isFinite) || widthMm <= 0 || offsetMm < 0 || offsetMm + widthMm > wallLen) {
    return invalid('spanMm', `门窗范围须落在墙体长度（0–${Math.round(wallLen)} mm）内。`);
  }
  const span: readonly [number, number] = [roundCoord(offsetMm), Math.min(wallLen, roundCoord(offsetMm + widthMm))];
  if (span[0] >= span[1]) return invalid('spanMm', '门窗宽度小于空间坐标精度。');
  const conflict = [...plan.openings, ...plan.windows ?? []].some(o =>
    o.wallId === wall.id && o.id !== input.id && span[0] < o.spanMm[1] && span[1] > o.spanMm[0]);
  if (conflict) return invalid('spanMm', '同一墙体上的门窗区间不能重叠。');

  const nextOpening: Opening = { id: input.id, wallId: wall.id, spanMm: span };
  if (input.window) {
    const { sillMm, heightMm } = input.window;
    if (![sillMm,heightMm].every(Number.isFinite) || sillMm < 0 || heightMm <= 0 || plan.openings.some(o => o.id === input.id)) {
      return invalid('window', '请检查窗高、窗台高度及窗户编号。');
    }
    const windows = [...(plan.windows ?? []).filter(w => w.id !== input.id), { ...nextOpening, sillMm, heightMm }];
    return { ok: true, value: { ...plan, revision, windows } };
  }
  if (plan.windows?.some(w => w.id === input.id)) return invalid('window', '门窗编号冲突。');
  const exists = plan.openings.some(o => o.id === input.id);
  const openings = exists
    ? plan.openings.map(o => o.id === input.id ? nextOpening : o)
    : [...plan.openings, nextOpening];
  const nextPlan: FloorPlan = { ...plan, revision, openings, connections: [] };
  return { ok: true, value: { ...nextPlan, connections: recomputeConnections(nextPlan) } };
}

export function removeOpening(plan: FloorPlan, openingId: Id, revision: string): FloorPlan {
  if (plan.windows?.some(w => w.id === openingId)) {
    return { ...plan, revision, windows: plan.windows.filter(w => w.id !== openingId) };
  }
  const openings = plan.openings.filter(o => o.id !== openingId);
  const connections = plan.connections.filter(c => c.openingId !== openingId);
  return { ...plan, revision, openings, connections };
}

export function convertRoomMode(
  plan: FloorPlan,
  roomId: Id,
  target: { readonly mode: 'wall'; readonly thickness: number } | { readonly mode: 'net' },
  revision: string,
  makeId: () => string,
): ValidationResult<FloorPlan> {
  const room = plan.rooms.find(r => r.id === roomId);
  if (!room) return invalid('roomId', '未找到指定房间。');

  if (target.mode === 'net') {
    if (!room.wallBoundary) return { ok: true, value: { ...plan, revision } };
    const derived = deriveRoomBoundary(room, plan.walls);
    if (!derived.ok) return derived;
    const otherWallRefs = new Set(
      plan.rooms.filter(r => r.id !== roomId).flatMap(r => r.wallBoundary?.wallIds ?? []),
    );
    const walls = plan.walls.filter(w => otherWallRefs.has(w.id));
    const remainingWallIds = new Set(walls.map(w => w.id));
    if (plan.windows) plan = { ...plan, windows: plan.windows.filter(w => remainingWallIds.has(w.wallId)) };
    const openings = plan.openings.filter(o => remainingWallIds.has(o.wallId));
    const rooms = plan.rooms.map(r => r.id === roomId ? { id: r.id, ...(r.name ? { name: r.name } : {}), boundary: derived.value } : r);
    const nextPlan: FloorPlan = { ...plan, revision, rooms, walls, openings, connections: [] };
    return { ok: true, value: { ...nextPlan, connections: recomputeConnections(nextPlan) } };
  }

  // Net -> Wall: offset net boundary outward by thickness / 2 to derive wall centerlines.
  if (room.wallBoundary) return { ok: true, value: { ...plan, revision } };
  if (!Number.isFinite(target.thickness) || target.thickness <= 0) {
    return invalid('thickness', '转为墙体模型需要正数墙厚。');
  }
  const ccwNet = ensureCCW(room.boundary.outer);
  const offsets = ccwNet.map(() => target.thickness / 2);
  const axisPoints = offsetAxisLoop(ccwNet, offsets, -1);
  if (!axisPoints) return invalid('boundary', '当前房间轮廓存在共线或退化角，无法外扩生成墙体。');

  const netWithoutThis: FloorPlan = { ...plan, rooms: plan.rooms.filter(r => r.id !== roomId) };
  return createWallLoopRoom(netWithoutThis, { id: room.id, name: room.name, axisPoints, thickness: target.thickness }, revision, makeId);
}

export interface PlanIssue {
  readonly code: string;
  readonly message: string;
  readonly roomIds: readonly Id[];
}

export function detectPlanConflicts(plan: FloorPlan): readonly PlanIssue[] {
  const conflicts: PlanIssue[] = [];
  for (const room of plan.rooms) {
    if (room.wallBoundary) {
      const derived = deriveRoomBoundary(room, plan.walls);
      if (!derived.ok) {
        conflicts.push({ code: 'wall-derivation', message: `${room.name ?? room.id}：${derived.issues[0]?.message ?? '墙体派生失败'}`, roomIds: [room.id] });
      }
    }
  }
  for (let i = 0; i < plan.rooms.length; i++) {
    for (let j = i + 1; j < plan.rooms.length; j++) {
      const a = plan.rooms[i];
      const b = plan.rooms[j];
      if (polygonsOverlap(a.boundary, b.boundary)) {
        conflicts.push({
          code: 'room-overlap',
          message: `房间「${a.name ?? a.id}」与「${b.name ?? b.id}」存在空间重叠或边界冲突。`,
          roomIds: [a.id, b.id],
        });
      }
    }
  }
  return conflicts;
}
