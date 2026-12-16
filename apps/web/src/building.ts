import type { FloorPlan, Point, Polygon, Room, Wall } from '@tessora/contracts';
import { createStudioAdapter, studioPolicy, type GeometryAdapter } from '@tessora/geometry-adapter';
import { useEffect, useState } from 'react';

let engine: ReturnType<typeof createStudioAdapter> | undefined;
export function useGeometry() {
  const [geo, set] = useState<GeometryAdapter>();
  useEffect(() => {
    (engine ??= createStudioAdapter(async (url) => (await fetch(url)).arrayBuffer()))
      .then(set)
      .catch(console.error);
  }, []);
  return geo;
}
export type Detail = {
  height?: number;
  base?: number;
  flip?: boolean;
  reverse?: boolean;
  frame?: number;
  casement?: boolean;
};
export type Details = Record<string, Detail>;
export const level = (r: Room, d: Details) => ({ base: d[r.id]?.base ?? 0, height: d[r.id]?.height ?? 2800 });
export function axis(w: Wall) {
  const [[x, y], [u, v]] = w.axis,
    a = Math.atan2(v - y, u - x),
    c = Math.cos(a),
    s = Math.sin(a);
  return {
    a,
    x,
    y,
    length: Math.hypot(u - x, v - y),
    point: (t: number, n: number): Point => [x + c * t - s * n, y + s * t + c * n],
  };
}
export function holes(p: FloorPlan, w: Wall, d: Details) {
  return [...p.openings, ...(p.windows ?? [])]
    .filter((o) => o.wallId === w.id)
    .map((o) => {
      const pane = p.windows?.find((v) => v.id === o.id),
        prop = d[o.id],
        base = p.rooms.find((r) => r.wallBoundary?.wallIds.includes(w.id));
      const bottom = (base ? level(base, d).base : 0) + (pane?.sillMm ?? 0);
      return {
        ...o,
        pane,
        bottom,
        top: bottom + (pane?.heightMm ?? prop?.height ?? 2100),
        casement: prop?.casement,
        frame: prop?.frame ?? 45,
        flip: prop?.flip,
        reverse: prop?.reverse,
      };
    })
    .sort((a, b) => a.spanMm[0] - b.spanMm[0]);
}
export function section(p: FloorPlan, geo: GeometryAdapter, d: Details, z?: number) {
  const subject: Polygon[] = [];
  for (const w of p.walls) {
    const { point, length } = axis(w),
      h = w.thickness / 2;
    const rooms = p.rooms.filter((r) => r.wallBoundary?.wallIds.includes(w.id)).map((r) => level(r, d));
    if (!rooms.length) rooms.push({ base: 0, height: 2800 });
    const bottom = Math.min(...rooms.map((r) => r.base)),
      top = Math.max(...rooms.map((r) => r.base + r.height));
    if (z !== undefined && (z < bottom || z >= top)) continue;
    // Fill the exterior wedge only. Butt ends already cover interior intersections.
    for (const at of w.axis) {
      const neighbours = p.walls.filter(
        (v) => v !== w && v.axis.some((b) => Math.hypot(at[0] - b[0], at[1] - b[1]) < 0.01),
      );
      if (neighbours.length !== 1 || neighbours[0].id < w.id) continue;
      const direction = (wall: Wall) =>
        axis(wall).a + (Math.hypot(wall.axis[0][0] - at[0], wall.axis[0][1] - at[1]) < 0.01 ? 0 : Math.PI);
      const a = direction(w),
        b = direction(neighbours[0]),
        sin = Math.sin(b - a);
      if (Math.abs(sin) < 1e-7) continue;
      const side = Math.sign(sin),
        k = neighbours[0].thickness / 2;
      const v: Point = [at[0] + side * h * Math.sin(a), at[1] - side * h * Math.cos(a)];
      const u: Point = [at[0] - side * k * Math.sin(b), at[1] + side * k * Math.cos(b)];
      const t = ((u[0] - v[0]) * Math.sin(b) - (u[1] - v[1]) * Math.cos(b)) / sin;
      const corner: Point = [v[0] + t * Math.cos(a), v[1] + t * Math.sin(a)];
      const ring = Math.abs(t) > 5 * Math.max(h, k) ? [at, u, v] : [at, u, corner, v];
      subject.push({ outer: side > 0 ? ring : ring.reverse(), holes: [] });
    }
    let t = 0;
    function add(end: number) {
      if (end > t)
        subject.push({ outer: [point(t, -h), point(end, -h), point(end, h), point(t, h)], holes: [] });
    }
    for (const o of holes(p, w, d)) {
      const [l, r] = o.spanMm;
      if (
        l < t ||
        r > length + 0.0001 ||
        o.top - o.bottom <= 2 * o.frame ||
        r - l <= 2 * o.frame ||
        o.top > top ||
        o.bottom < bottom
      )
        throw Error('请检查门窗尺寸、重叠及层高 · ' + o.id);
      if (z === undefined || (z >= o.bottom && z < o.top)) {
        add(l);
        t = r;
      }
    }
    add(length);
  }
  if (!subject.length) return [];
  const result = geo.boolean({ policyId: studioPolicy, operation: 'union', subject, clip: [] });
  if (!result.ok) throw Error('墙体交接计算失败');
  return result.value;
}
export function inside([x, y]: Point, p: Polygon) {
  const test = (ring: Polygon['outer']) =>
    ring.reduce((hit, [a, b], i) => {
      const [u, v] = ring[(i + 1) % ring.length];
      return b > y !== v > y && x < ((u - a) * (y - b)) / (v - b) + a ? !hit : hit;
    }, false);
  return test(p.outer) && !p.holes.some(test);
}
export function bounds(points: readonly Point[]) {
  const xs = points.map((v) => v[0]),
    ys = points.map((v) => v[1]),
    x = Math.min(...xs),
    y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
export function center(r: Room): Point {
  const { x, y, w, h } = bounds(r.boundary.outer);
  for (const i of [0.5, 0.3, 0.7, 0.15, 0.85])
    for (const j of [0.5, 0.3, 0.7, 0.15, 0.85]) {
      const q: Point = [x + w * i, y + h * j];
      if (inside(q, r.boundary)) return q;
    }
  return r.boundary.outer[0];
}
