import { validatePolygon } from '@tessora/contracts';
import type { Issue, Point, Ring } from '@tessora/contracts';

function orient(a: Point, b: Point, c: Point) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSegment(a: Point, b: Point, p: Point) {
  return orient(a, b, p) === 0 && p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0])
    && p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1]);
}

function intersect(a: Point, b: Point, c: Point, d: Point) {
  const abc = orient(a, b, c);
  const abd = orient(a, b, d);
  const cda = orient(c, d, a);
  const cdb = orient(c, d, b);
  const opposite = (x: number, y: number) => (x > 0 && y < 0) || (x < 0 && y > 0);
  return (opposite(abc, abd) && opposite(cda, cdb))
    || onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b);
}

function strictInterior(point: Point, ring: Ring) {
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

function simpleRing(ring: Ring) {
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
      if (intersect(a, b, ring[j], ring[(j + 1) % ring.length])) return false;
    }
  }
  return Number.isFinite(doubleArea) && doubleArea !== 0;
}

function ringCollision(a: Ring, b: Ring) {
  return a.some((point, i) => b.some((other, j) =>
    intersect(point, a[(i + 1) % a.length], other, b[(j + 1) % b.length])));
}

export function validateNetPolygon(value: unknown, path: string): Issue[] {
  const shape = validatePolygon(value);
  if (!shape.ok) return shape.issues.map(issue => ({ ...issue, path: path + (issue.path ? '.' + issue.path : '') }));
  const { outer, holes } = shape.value;
  const issue = (p: string, message: string): Issue => ({ code: 'topology', path: p, message });
  if (!simpleRing(outer)) return [issue(path + '.outer', 'Expected a simple, nonzero-area outer ring.')];

  return holes.flatMap((hole, i) => {
    const location = path + '.holes.' + i;
    if (!simpleRing(hole) || !strictInterior(hole[0], outer) || ringCollision(hole, outer)) {
      return [issue(location, 'Expected a simple hole strictly inside the outer ring.')];
    }
    return holes.slice(0, i).some(other => ringCollision(hole, other)
      || strictInterior(hole[0], other) || strictInterior(other[0], hole))
      ? [issue(location, 'Holes must be disjoint and may not touch.')] : [];
  });
}
