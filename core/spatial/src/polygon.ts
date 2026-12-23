import { validatePolygon } from '@tessora/contracts';
import type { Issue, Point, Polygon, Ring } from '@tessora/contracts';

export function orient(a: Point, b: Point, c: Point): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

export function onSegment(a: Point, b: Point, p: Point, eps = 0): boolean {
  const cross = Math.abs(orient(a, b, p));
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (eps === 0 ? cross !== 0 : cross > eps * Math.max(len, 1)) return false;
  return p[0] >= Math.min(a[0], b[0]) - eps && p[0] <= Math.max(a[0], b[0]) + eps
    && p[1] >= Math.min(a[1], b[1]) - eps && p[1] <= Math.max(a[1], b[1]) + eps;
}

export function segmentsIntersect(a: Point, b: Point, c: Point, d: Point): boolean {
  const abc = orient(a, b, c);
  const abd = orient(a, b, d);
  const cda = orient(c, d, a);
  const cdb = orient(c, d, b);
  const opposite = (x: number, y: number) => (x > 0 && y < 0) || (x < 0 && y > 0);
  return (opposite(abc, abd) && opposite(cda, cdb))
    || onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b);
}

export function pointInRing(point: Point, ring: Ring): boolean {
  let inside = false;
  for (const [i, a] of ring.entries()) {
    const b = ring[(i + 1) % ring.length];
    if (onSegment(a, b, point)) return false;
    if ((a[1] > point[1]) === (b[1] > point[1])) continue;
    const x = a[0] + (point[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1]);
    if (x > point[0]) inside = !inside;
  }
  return inside;
}

function pointOnRing(point: Point, ring: Ring): boolean {
  return ring.some((a, i) => onSegment(a, ring[(i + 1) % ring.length], point));
}

export function pointInPolygon(point: Point, polygon: Polygon): boolean {
  if (!pointInRing(point, polygon.outer)) return false;
  return !polygon.holes.some(hole => pointInRing(point, hole) || pointOnRing(point, hole));
}

export function ringSignedArea(ring: Ring): number {
  if (ring.length < 3) return 0;
  const [ox, oy] = ring[0];
  return ring.reduce((sum, [x, y], i) => {
    const [nextX, nextY] = ring[(i + 1) % ring.length];
    return sum + (x - ox) * (nextY - oy) - (y - oy) * (nextX - ox);
  }, 0) / 2;
}

export function polygonArea(polygon: Polygon): number {
  return Math.abs(ringSignedArea(polygon.outer))
    - polygon.holes.reduce((sum, hole) => sum + Math.abs(ringSignedArea(hole)), 0);
}

export function ensureCCW(ring: Ring): Ring {
  return ringSignedArea(ring) < 0 ? [...ring].reverse() : ring;
}

export function ringCentroid(ring: Ring): Point {
  const area = ringSignedArea(ring);
  if (Math.abs(area) < 1e-9 || ring.length === 0) {
    const sum = ring.reduce(([sx, sy], [x, y]) => [sx + x, sy + y] as const, [0, 0] as const);
    return ring.length ? [sum[0] / ring.length, sum[1] / ring.length] : [0, 0];
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[(i + 1) % ring.length];
    const cross = x0 * y1 - x1 * y0;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  return [cx / (6 * area), cy / (6 * area)];
}

export function simpleRing(ring: Ring): boolean {
  const origin = ring[0];
  let doubleArea = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const next = ring[(i + 2) % ring.length];
    if (onSegment(a, b, next) || onSegment(b, next, a)) return false;
    doubleArea += orient(origin, a, b);
    for (let j = i + 2; j < ring.length; j++) {
      if (i === 0 && j === ring.length - 1) continue;
      if (segmentsIntersect(a, b, ring[j], ring[(j + 1) % ring.length])) return false;
    }
  }
  return Number.isFinite(doubleArea) && doubleArea !== 0;
}

export function ringCollision(a: Ring, b: Ring): boolean {
  return a.some((point, i) => b.some((other, j) =>
    segmentsIntersect(point, a[(i + 1) % a.length], other, b[(j + 1) % b.length])));
}

function segmentsProperlyCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const abc = orient(a, b, c);
  const abd = orient(a, b, d);
  const cda = orient(c, d, a);
  const cdb = orient(c, d, b);
  return ((abc > 0 && abd < 0) || (abc < 0 && abd > 0))
    && ((cda > 0 && cdb < 0) || (cda < 0 && cdb > 0));
}

function interiorSamplePoint(poly: Polygon): Point | null {
  const c = ringCentroid(poly.outer);
  if (pointInPolygon(c, poly)) return c;
  // Fallback for concave/holed polygons: test midpoints of interior chords between vertices.
  const pts = poly.outer;
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 2; j < pts.length; j++) {
      const mid: Point = [(pts[i][0] + pts[j][0]) / 2, (pts[i][1] + pts[j][1]) / 2];
      if (pointInPolygon(mid, poly)) return mid;
    }
  }
  return null;
}

/**
 * Returns true iff two valid polygons share positive-area interior overlap
 * (kissing along a shared clipped boundary edge or touching at a vertex is NOT an overlap).
 */
export function polygonsOverlap(a: Polygon, b: Polygon): boolean {
  const ringsA = [a.outer, ...a.holes];
  const ringsB = [b.outer, ...b.holes];
  for (const ra of ringsA) {
    for (let i = 0; i < ra.length; i++) {
      const a0 = ra[i];
      const a1 = ra[(i + 1) % ra.length];
      if (pointInPolygon(a0, b)) return true;
      const midA: Point = [(a0[0] + a1[0]) / 2, (a0[1] + a1[1]) / 2];
      if (pointInPolygon(midA, b)) return true;
      for (const rb of ringsB) {
        for (let j = 0; j < rb.length; j++) {
          if (segmentsProperlyCross(a0, a1, rb[j], rb[(j + 1) % rb.length])) return true;
        }
      }
    }
  }
  for (const rb of ringsB) {
    for (let j = 0; j < rb.length; j++) {
      const b0 = rb[j];
      const b1 = rb[(j + 1) % rb.length];
      if (pointInPolygon(b0, a)) return true;
      const midB: Point = [(b0[0] + b1[0]) / 2, (b0[1] + b1[1]) / 2];
      if (pointInPolygon(midB, a)) return true;
    }
  }
  const sampleA = interiorSamplePoint(a);
  if (sampleA && pointInPolygon(sampleA, b)) return true;
  const sampleB = interiorSamplePoint(b);
  if (sampleB && pointInPolygon(sampleB, a)) return true;
  return false;
}

export function validateNetPolygon(value: unknown, path: string): Issue[] {
  const shape = validatePolygon(value);
  if (!shape.ok) return shape.issues.map(issue => ({ ...issue, path: path + (issue.path ? '.' + issue.path : '') }));
  const { outer, holes } = shape.value;
  const issue = (p: string, message: string): Issue => ({ code: 'topology', path: p, message });
  if (!simpleRing(outer)) return [issue(path + '.outer', 'Expected a simple, nonzero-area outer ring.')];

  return holes.flatMap((hole, i) => {
    const location = path + '.holes.' + i;
    if (!simpleRing(hole) || !pointInRing(hole[0], outer) || ringCollision(hole, outer)) {
      return [issue(location, 'Expected a simple hole strictly inside the outer ring.')];
    }
    return holes.slice(0, i).some(other => ringCollision(hole, other)
      || pointInRing(hole[0], other) || pointInRing(other[0], hole))
      ? [issue(location, 'Holes must be disjoint and may not touch.')] : [];
  });
}
