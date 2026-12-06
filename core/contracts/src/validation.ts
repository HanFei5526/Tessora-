import type { Frame, GeometryInput, Issue, LayoutParameters, MultiPolygon, Point, Polygon, Ring, TileSpec, TilingZone, ValidationResult } from './model';

type RecordValue = Record<string, unknown>;
const object = (value: unknown): value is RecordValue =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const id = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const point = (value: unknown): value is Point =>
  Array.isArray(value) && value.length === 2 && finite(value[0]) && finite(value[1]);

function issue(path: string, message: string, absent = false): Issue {
  return { code: absent ? 'missing' : 'invalid', path, message };
}

function field(record: RecordValue, key: string, check: (value: unknown) => boolean, message: string): Issue[] {
  return check(record[key]) ? [] : [issue(key, message, !Object.hasOwn(record, key))];
}

function parse<T>(value: unknown, check: (record: RecordValue) => Issue[]): ValidationResult<T> {
  if (!object(value)) return { ok: false, issues: [issue('', 'Expected an object.', value === undefined)] };
  const issues = check(value);
  return issues.length ? { ok: false, issues } : { ok: true, value: value as T };
}

function ring(value: unknown): value is Ring {
  if (!Array.isArray(value) || value.length < 3 || !value.every(point)) return false;
  const vertices = new Set(value.map(([x, y]) => JSON.stringify([x, y])));
  return vertices.size === value.length;
}

export function validateFrame(value: unknown): ValidationResult<Frame> {
  return parse(value, record => [
    ...field(record, 'unit', value => value === 'mm', 'Expected millimetres.'),
    ...field(record, 'origin', point, 'Expected a finite origin.'),
    ...field(record, 'axes', value => value === 'x-right-y-up', 'Expected x-right-y-up axes.'),
    ...field(record, 'angle', value => value === 'degrees-counterclockwise', 'Expected counterclockwise degrees.'),
  ]);
}

export function validatePolygon(value: unknown): ValidationResult<Polygon> {
  return parse(value, record => [
    ...field(record, 'outer', ring, 'Expected distinct finite points with implicit closure.'),
    ...field(record, 'holes', value => Array.isArray(value) && value.every(ring), 'Expected an array of rings.'),
  ]);
}

export function validateMultiPolygon(value: unknown): ValidationResult<MultiPolygon> {
  if (!Array.isArray(value)) return { ok: false, issues: [issue('', 'Expected an array of polygons.', value === undefined)] };
  const issues = value.flatMap((polygon, index) => prefix(String(index), validatePolygon(polygon)));
  return issues.length ? { ok: false, issues } : { ok: true, value };
}

export function validateTileSpec(value: unknown): ValidationResult<TileSpec> {
  const positive = (n: unknown) => finite(n) && n > 0;
  return parse(value, record => [
    ...field(record, 'id', id, 'Expected a tile ID.'),
    ...field(record, 'widthMm', positive, 'Expected positive width in mm.'),
    ...field(record, 'heightMm', positive, 'Expected positive height in mm.'),
  ]);
}

export function validateLayoutParameters(value: unknown): ValidationResult<LayoutParameters> {
  return parse(value, record => [
    ...field(record, 'pattern', value => value === 'straight' || value === 'staggered', 'Expected straight or staggered layout.'),
    ...(record.staggerRatio === undefined ? [] : field(record, 'staggerRatio', n => finite(n) && n > 0 && n < 1, 'Expected stagger ratio strictly between zero and one.')),
    ...field(record, 'angleDegrees', finite, 'Expected finite counterclockwise degrees.'),
    ...field(record, 'offsetMm', point, 'Expected finite millimetre offsets.'),
    ...field(record, 'jointMm', n => finite(n) && n >= 0, 'Expected a nonnegative gap in mm.'),
  ]);
}

function prefix(path: string, result: ValidationResult<unknown>): Issue[] {
  return result.ok ? [] : result.issues.map(entry => ({
    ...entry, path: entry.path ? path + '.' + entry.path : path,
  }));
}

export function validateTilingZone(value: unknown): ValidationResult<TilingZone> {
  return parse(value, record => [
    ...field(record, 'id', id, 'Expected a zone ID.'),
    ...field(record, 'tileId', id, 'Expected a tile ID.'),
    ...field(record, 'mode', item => item === 'independent' || item === 'coordinated' || item === 'continuous',
      'Expected independent, coordinated, or continuous zone mode.'),
    ...field(record, 'roomIds', item => Array.isArray(item) && item.length > 0 && item.every(id),
      'Expected one or more room IDs.'),
    ...(record.boundary !== undefined ? prefix('boundary', validatePolygon(record.boundary)) : []),
    ...(record.roomOffsetsMm !== undefined ? field(record,'roomOffsetsMm',item =>
      typeof item === 'object' && item !== null && !Array.isArray(item) && Object.entries(item).every(([key,point]) =>
        Array.isArray(record.roomIds) && record.roomIds.includes(key) && Array.isArray(point) && point.length === 2 && point.every(finite)),
      'Expected finite per-room local offsets referencing this zone.') : []),
    ...(record.connectionIds !== undefined
      ? field(record, 'connectionIds', item => Array.isArray(item) && item.every(id), 'Expected valid connection opening IDs.')
      : []),
  ]);
}

export function validateGeometryInput(value: unknown): ValidationResult<GeometryInput> {
  return parse(value, record => [
    ...prefix('tile', validateTileSpec(record.tile)),
    ...prefix('layout', validateLayoutParameters(record.layout)),
    ...prefix('domain', parse(record.domain, domain => [
      ...['planId', 'spaceRevision', 'designRevision', 'zoneId', 'policyId'].flatMap(key =>
        field(domain, key, id, 'Expected a nonempty ID or revision.')),
      ...prefix('surface', validateMultiPolygon(domain.surface)),
    ])),
  ]);
}
