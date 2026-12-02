import type { Id, Opening, Point, Wall } from '@tessora/contracts';
import { orient, ringSignedArea } from './polygon';

const SNAP_EPS = 1e-2;
const ROUND_FACTOR = 10000;

export function roundCoord(value: number): number {
  const rounded = Math.round(value * ROUND_FACTOR) / ROUND_FACTOR;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function roundPoint([x, y]: Point): Point {
  return [roundCoord(x), roundCoord(y)];
}

export function pointsClose(a: Point, b: Point, eps = SNAP_EPS): boolean {
  return Math.hypot(a[0] - b[0], a[1] - b[1]) <= eps;
}

function pointKey(p: Point): string {
  return `${Math.round(p[0] * 100)}:${Math.round(p[1] * 100)}`;
}

function segmentIntersectionParams(a: Point, b: Point, c: Point, d: Point): { t: number; u: number; point: Point } | null {
  const r: Point = [b[0] - a[0], b[1] - a[1]];
  const s: Point = [d[0] - c[0], d[1] - c[1]];
  const denom = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(denom) <= 1e-9) return null;
  const qmp: Point = [c[0] - a[0], c[1] - a[1]];
  const t = (qmp[0] * s[1] - qmp[1] * s[0]) / denom;
  const u = (qmp[0] * r[1] - qmp[1] * r[0]) / denom;
  if (t < -1e-6 || t > 1 + 1e-6 || u < -1e-6 || u > 1 + 1e-6) return null;
  const tc = Math.max(0, Math.min(1, t));
  const uc = Math.max(0, Math.min(1, u));
  return { t: tc, u: uc, point: roundPoint([a[0] + tc * r[0], a[1] + tc * r[1]]) };
}

function projectParam(a: Point, b: Point, p: Point): number | null {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) return null;
  const len = Math.sqrt(lenSq);
  const dist = Math.abs(orient(a, b, p)) / len;
  if (dist > SNAP_EPS) return null;
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq;
  return t >= -1e-5 && t <= 1 + 1e-5 ? Math.max(0, Math.min(1, t)) : null;
}

/**
 * Join sketch endpoints that already touch another wall's visible footprint.
 * Coordinates are normalized before exact intersection and face extraction.
 */
function connectSketchWalls(walls: readonly Wall[]): readonly Wall[] {
  const connected: Wall[] = walls.map(wall => ({...wall, axis: [...wall.axis] as [Point, Point]}));
  for (let i = 0; i < connected.length; i++) {
    for (const endpoint of [0, 1] as const) {
      const point = connected[i].axis[endpoint];
      let nearest = point;
      let nearestDistance = Infinity;
      let cornerDistance = Infinity;
      let corner: Point | undefined;
      for (let j = 0; j < connected.length; j++) {
        if (i === j) continue;
        const target = connected[j];
        const [a, b] = target.axis;
        const cornerTolerance = Math.min(100, target.thickness / 2 + 2);
        for (const endpointPoint of [a, b]) {
          const distance = Math.hypot(point[0]-endpointPoint[0], point[1]-endpointPoint[1]);
          if (Math.abs(point[0]-endpointPoint[0]) <= cornerTolerance
            && Math.abs(point[1]-endpointPoint[1]) <= cornerTolerance && distance < cornerDistance) {
            corner = endpointPoint;
            cornerDistance = distance;
          }
        }
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const lengthSquared = dx * dx + dy * dy;
        if (lengthSquared <= SNAP_EPS * SNAP_EPS) continue;
        const t = Math.max(0, Math.min(1, ((point[0]-a[0])*dx + (point[1]-a[1])*dy) / lengthSquared));
        const projected: Point = roundPoint([a[0] + t*dx, a[1] + t*dy]);
        const distance = Math.hypot(point[0]-projected[0], point[1]-projected[1]);
        const tolerance = Math.min(100, target.thickness / 2 + 2);
        if (distance <= tolerance && distance < nearestDistance) {
          nearest = projected;
          nearestDistance = distance;
        }
      }
      const axis: [Point, Point] = [...connected[i].axis];
      axis[endpoint] = corner ?? nearest;
      if (Math.hypot(axis[0][0]-axis[1][0], axis[0][1]-axis[1][1]) > SNAP_EPS) {
        connected[i] = {...connected[i], axis};
      }
    }
  }
  return connected;
}

export interface PlanarizedResult {
  readonly walls: readonly Wall[];
  readonly openings: readonly Opening[];
}

/** Splits intersecting or T-junction wall segments and preserves valid openings on split sub-walls. */
export function planarizeWalls(
  inputWalls: readonly Wall[],
  inputOpenings: readonly Opening[],
  makeId: () => string,
): PlanarizedResult {
  const validWalls = connectSketchWalls(inputWalls).filter(wall =>
    Math.hypot(wall.axis[1][0] - wall.axis[0][0], wall.axis[1][1] - wall.axis[0][1]) > SNAP_EPS);

  const splitParams = validWalls.map(() => [0, 1]);
  for (let i = 0; i < validWalls.length; i++) {
    const [a, b] = validWalls[i].axis;
    for (let j = i + 1; j < validWalls.length; j++) {
      const [c, d] = validWalls[j].axis;
      const cross = segmentIntersectionParams(a, b, c, d);
      if (cross) {
        splitParams[i].push(cross.t);
        splitParams[j].push(cross.u);
        continue;
      }
      // Collinear overlap / T-junction endpoint checks.
      for (const pt of [c, d]) {
        const t = projectParam(a, b, pt);
        if (t !== null) splitParams[i].push(t);
      }
      for (const pt of [a, b]) {
        const u = projectParam(c, d, pt);
        if (u !== null) splitParams[j].push(u);
      }
    }
  }

  const pieces: { wall: Wall; sourceId: Id; rangeMm: readonly [number, number] }[] = [];
  for (let i = 0; i < validWalls.length; i++) {
    const wall = validWalls[i];
    const [a, b] = wall.axis;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const sorted = [...splitParams[i]].sort((x, y) => x - y);
    const unique: number[] = [];
    for (const t of sorted) {
      if (unique.length === 0 || (t - unique[unique.length - 1]) * len > SNAP_EPS) {
        unique.push(t);
      }
    }
    if (unique.length < 2) continue;
    unique[0] = 0;
    unique[unique.length - 1] = 1;
    const single = unique.length === 2;
    for (let k = 0; k < unique.length - 1; k++) {
      const t0 = unique[k];
      const t1 = unique[k + 1];
      const start = roundPoint([a[0] + t0 * (b[0] - a[0]), a[1] + t0 * (b[1] - a[1])]);
      const end = roundPoint([a[0] + t1 * (b[0] - a[0]), a[1] + t1 * (b[1] - a[1])]);
      if (Math.hypot(end[0] - start[0], end[1] - start[1]) <= SNAP_EPS) continue;
      pieces.push({
        wall: { id: single ? wall.id : makeId(), axis: [start, end], thickness: wall.thickness },
        sourceId: wall.id,
        rangeMm: [t0 * len, t1 * len],
      });
    }
  }

  // Deduplicate identical segments (keep first, preferring existing non-generated segments).
  const merged: typeof pieces = [];
  const aliasMap = new Map<Id, Id>();
  for (const piece of pieces) {
    const [p0, p1] = piece.wall.axis;
    const existing = merged.find(item => {
      const [q0, q1] = item.wall.axis;
      return (pointsClose(p0, q0) && pointsClose(p1, q1)) || (pointsClose(p0, q1) && pointsClose(p1, q0));
    });
    if (existing) {
      aliasMap.set(piece.wall.id, existing.wall.id);
    } else {
      merged.push(piece);
    }
  }

  const nextOpenings: Opening[] = [];
  for (const opening of inputOpenings) {
    const candidates = merged.filter(piece => piece.sourceId === opening.wallId);
    const [s, e] = opening.spanMm;
    const host = candidates.find(piece => s >= piece.rangeMm[0] - SNAP_EPS && e <= piece.rangeMm[1] + SNAP_EPS);
    if (host) {
      const len = Math.hypot(
        host.wall.axis[1][0] - host.wall.axis[0][0],
        host.wall.axis[1][1] - host.wall.axis[0][1],
      );
      const localStart = Math.max(0, roundCoord(s - host.rangeMm[0]));
      const localEnd = Math.min(len, roundCoord(e - host.rangeMm[0]));
      if (localEnd > localStart + SNAP_EPS) {
        nextOpenings.push({ ...opening, wallId: host.wall.id, spanMm: [localStart, localEnd] });
      }
    }
  }

  return { walls: merged.map(item => item.wall), openings: nextOpenings };
}

export interface ExtractedWallLoop {
  readonly wallIds: readonly Id[];
  readonly axisPolygon: readonly Point[];
}

/** Extracts minimal bounded counterclockwise closed wall cycles from a planarized wall network. */
export function extractWallLoops(walls: readonly Wall[]): readonly ExtractedWallLoop[] {
  interface HalfEdge {
    readonly id: number;
    readonly fromKey: string;
    readonly toKey: string;
    readonly from: Point;
    readonly to: Point;
    readonly wallId: Id;
    readonly angle: number;
    readonly twin: number;
  }

  const vertices = new Map<string, Point>();
  const outgoing = new Map<string, number[]>();
  const edges: HalfEdge[] = [];

  for (const wall of walls) {
    const [a, b] = [roundPoint(wall.axis[0]), roundPoint(wall.axis[1])];
    if (pointsClose(a, b)) continue;
    const ka = pointKey(a);
    const kb = pointKey(b);
    if (ka === kb) continue;
    if (!vertices.has(ka)) vertices.set(ka, a);
    if (!vertices.has(kb)) vertices.set(kb, b);
    const pa = vertices.get(ka)!;
    const pb = vertices.get(kb)!;

    const fwdId = edges.length;
    const revId = fwdId + 1;
    edges.push(
      { id: fwdId, fromKey: ka, toKey: kb, from: pa, to: pb, wallId: wall.id, angle: Math.atan2(pb[1] - pa[1], pb[0] - pa[0]), twin: revId },
      { id: revId, fromKey: kb, toKey: ka, from: pb, to: pa, wallId: wall.id, angle: Math.atan2(pa[1] - pb[1], pa[0] - pb[0]), twin: fwdId },
    );
    outgoing.set(ka, [...(outgoing.get(ka) ?? []), fwdId]);
    outgoing.set(kb, [...(outgoing.get(kb) ?? []), revId]);
  }

  for (const list of outgoing.values()) {
    list.sort((i, j) => edges[i].angle - edges[j].angle);
  }

  const visited = new Uint8Array(edges.length);
  const loops: ExtractedWallLoop[] = [];
  const seenKeys = new Set<string>();

  for (let startId = 0; startId < edges.length; startId++) {
    if (visited[startId]) continue;
    const cycle: HalfEdge[] = [];
    let current = startId;
    let valid = true;

    while (!visited[current]) {
      visited[current] = 1;
      const edge = edges[current];
      cycle.push(edge);
      const list = outgoing.get(edge.toKey);
      if (!list || list.length === 0) { valid = false; break; }
      const backIndex = list.indexOf(edge.twin);
      if (backIndex === -1) { valid = false; break; }
      // Sharpest turn left -> previous entry in CCW-sorted outgoing edges.
      const nextId = list[(backIndex - 1 + list.length) % list.length];
      current = nextId;
      if (cycle.length > edges.length + 1) { valid = false; break; }
    }

    if (!valid || current !== startId || cycle.length < 3) continue;
    // A bridge is visited in both directions within the same face. It does not
    // bound that face, so retain the room cycle without its unfinished branches.
    const traversals = new Map<Id, number>();
    for (const edge of cycle) traversals.set(edge.wallId, (traversals.get(edge.wallId) ?? 0) + 1);
    const boundary = cycle.filter(edge => traversals.get(edge.wallId) === 1);
    if (boundary.length < 3) continue;
    const uniqueWalls = new Set(boundary.map(edge => edge.wallId));
    const axisPolygon = boundary.map(edge => edge.from);
    const area = ringSignedArea(axisPolygon);
    if (area <= 1) continue; // Filter outer unbounded face (area < 0) and degenerate faces.

    const canonical = [...uniqueWalls].sort().join('|');
    if (seenKeys.has(canonical)) continue;
    seenKeys.add(canonical);
    loops.push({ wallIds: boundary.map(edge => edge.wallId), axisPolygon });
  }

  return loops;
}
