import type { Point, Ring, Polygon, FloorPlan, Room } from '@tessora/contracts';
import { inside, level, axis, holes, type Details } from './building';
import {
  doorLeaves,
  cameraBlocks,
  footprint,
  dimensions,
  overview,
  valid,
  horizontal,
  type Item,
  type Lens,
} from './lens';

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const move = (a: Point, b: Point, t: number): Point => [a[0] + b[0] * t, a[1] + b[1] * t];
const cross = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0];
const unit = (a: number): Point => [Math.cos(a), Math.sin(a)];
function segments(ring: Ring) {
  return ring
    .map((a, i) => {
      const v = sub(ring[(i + 1) % ring.length], a),
        length = Math.hypot(...v);
      return { a, v, length, angle: Math.atan2(v[1], v[0]) };
    })
    .filter((e) => e.length > 0.001);
}
const edges = (p: Polygon) => [p.outer, ...p.holes].flatMap(segments);
type Edge = ReturnType<typeof segments>[number];
function hit(q: Point, dir: Point, list: Edge[]) {
  let depth = Infinity,
    wall: Edge | undefined;
  for (const e of list) {
    const det = cross(dir, e.v);
    if (Math.abs(det) < 1e-7) continue;
    const u = sub(e.a, q),
      t = cross(u, e.v) / det,
      s = cross(u, dir) / det;
    if (t > 1e-4 && s >= -1e-6 && s <= 1.000001 && t < depth) {
      depth = t;
      wall = e;
    }
  }
  return { depth, wall };
}
export function verticalFov(horizontalDegrees: number, aspect: number) {
  return (Math.atan(Math.tan((horizontalDegrees * Math.PI) / 360) / aspect) * 360) / Math.PI;
}
export function sightline(r: Room, l: Lens, aspect: number) {
  const dir = unit(l.yaw),
    origin: Point = [l.x, l.y],
    walls = edges(r.boundary);
  const forward = hit(origin, dir, walls),
    back = hit(origin, unit(l.yaw + Math.PI), walls);
  const half = horizontal(l.fov, aspect) / 2;
  const rays = Array.from({ length: 41 }, (_, i) => {
    const ray = unit(l.yaw + Math.atan((i / 20 - 1) * Math.tan(half)));
    const depth = hit(origin, ray, walls).depth;
    return move(origin, ray, Number.isFinite(depth) ? depth : 0);
  });
  return { depth: forward.depth, back: back.depth, rays };
}
export type Composition = {
  lens: Lens;
  score: number;
  front: number;
  sides: number;
  visible: number;
  blocked: number;
  depth: number;
  axis: number;
  wallWidth: number;
  wallHeight: number;
  rearGap: number;
};
export type Recommendations = Map<string, Composition[]>;
export function compose(p: FloorPlan, r: Room, items: Item[], d: Details): Composition[] {
  const walls = edges(r.boundary),
    height = level(r, d).height;
  const furniture = items.filter((i) => inside([i.x, i.y], r.boundary));
  const blocks = cameraBlocks(p, items, d);
  const obstacles = [
    ...doorLeaves(p, d).map((poly) => ({ edges: edges(poly), h: height })),
    ...p.elements
      .filter((e) => e.id !== 'studio-focus')
      .map((e) => ({ edges: edges(e.footprint), h: d[e.id]?.height ?? height })),
    ...furniture.map((i) => ({ edges: edges(footprint(i)), h: dimensions(i).h })),
  ];
  const openings = p.walls
    .filter((w) => r.wallBoundary?.wallIds.includes(w.id))
    .flatMap((w) =>
      holes(p, w, d).map((o) => ({ pane: o.pane, q: axis(w).point((o.spanMm[0] + o.spanMm[1]) / 2, 0) })),
    );
  const choices: Composition[] = [];
  const ratio = 16 / 9;
  function evaluate(q: Point, yaw: number, offset: number) {
    const view = unit(yaw),
      main = hit(q, view, walls),
      depth = main.depth,
      frontWall = main.wall;
    if (
      !frontWall ||
      depth < 360 ||
      obstacles.some((o) => o.h > height * 0.47 && hit(q, view, o.edges).depth < depth * 0.55)
    )
      return;
    const eye = clamp(height * 0.47, Math.min(980, height * 0.48), 1500);
    // Fit the opposite elevation into the central part of the image, leaving visible returns.
    const need =
      (360 / Math.PI) *
      Math.atan(Math.max((height * ratio) / (2 * 0.62), frontWall.length / (2 * 0.53)) / depth);
    const fov = verticalFov(clamp(need, 75, 88), ratio);
    const lens: Lens = {
      ...overview(r),
      x: q[0],
      y: q[1],
      mode: '室内',
      height: Math.round(eye),
      yaw,
      pitch: 0,
      ratio,
      fov,
      shift: 0,
    };
    if (!valid(lens, p, items, d, blocks)) return;
    const half = horizontal(fov, ratio) / 2,
      tan = Math.tan(half);
    let left = 0,
      right = 0,
      blocked = 0,
      front = 0,
      visible = 0;
    const seen = new Set<Edge>();
    for (let i = -10; i <= 10; i++) {
      const ray = unit(yaw + Math.atan((i * tan) / 10)),
        h = hit(q, ray, walls);
      if (!h.wall) return;
      const near = obstacles.some(
        (o) => o.h > eye * 0.92 && hit(q, ray, o.edges).depth < Math.min(1700, h.depth * 0.68),
      );
      if (near) {
        blocked++;
        continue;
      }
      seen.add(h.wall);
      if (h.wall === frontWall) front++;
      else if (i < 0) left++;
      else right++;
    }
    if (blocked > 4 || front === 0) return;
    for (const obj of furniture) {
      const v = sub([obj.x, obj.y], q),
        len = Math.hypot(...v);
      if (len < 1 || dot(view, v) < len * Math.cos(half * 0.98)) continue;
      const dir: Point = [v[0] / len, v[1] / len];
      if (hit(q, dir, walls).depth < len - 1) continue;
      if (obstacles.some((o) => o.h > eye && hit(q, dir, o.edges).depth < len * 0.65)) continue;
      visible++;
    }
    const alignment = Math.abs(cross(view, frontWall.v)) / frontWall.length;
    const frameHeight = 2 * depth * Math.tan((fov * Math.PI) / 360);
    const wallWidth = frontWall.length / (frameHeight * ratio),
      wallHeight = height / frameHeight;
    const fit = 1 - Math.min(1, Math.abs(wallHeight - 0.62) + Math.abs(wallWidth - 0.53));
    const rearGap = hit(q, unit(yaw + Math.PI), walls).depth;
    const sides = Math.min(left, right) / 10;
    const coverage = Math.min(1, ((front / 21) * 2 * depth * tan) / frontWall.length);
    if (!Number.isFinite(coverage)) return;
    const gap = Math.min(
      ...walls.map((e) =>
        Math.hypot(...sub(q, move(e.a, e.v, clamp(dot(sub(q, e.a), e.v) / e.length ** 2, 0, 1)))),
      ),
    );
    // Relative preferences for comparison within this room, not aesthetic standards.
    let subject = 0;
    for (const i of furniture) {
      if (!['bed', 'sofa', 'table', 'desk'].includes(i.asset)) continue;
      const v = sub([i.x, i.y], q),
        dist = Math.hypot(...v),
        cos = dot(view, v) / dist;
      const facing = Math.cos(yaw - ((i.angle * Math.PI) / 180 + Math.PI / 2));
      const weight = i.asset === 'bed' ? 2.2 : 1.3;
      subject += weight * (cos > 0.85 ? cos * (0.5 + 0.5 * Math.min(1, dist / 2100)) : 0);
      if (i.asset === 'bed' || i.asset === 'sofa') subject += weight * facing * 0.55;
    }
    const score =
      subject +
      alignment * 3 +
      coverage +
      fit * 1.6 +
      sides * 2.5 -
      Math.min(1, Math.abs(rearGap - 150) / 1200) -
      Math.max(0, wallHeight - 0.8) * 1.1 +
      seen.size * 0.08 +
      (visible / Math.max(1, furniture.length)) * 1.8 +
      Math.min(depth / 4500, 1) +
      Math.min(gap / 150, 1) * 0.15 -
      Math.abs(left - right) * 0.045 -
      blocked * 0.23 -
      offset * 0.9 -
      Math.max(0, fov - 53) * 0.05 +
      openings.reduce((n, o) => {
        const v = sub(o.q, q);
        return (
          n +
          (o.pane && dot(view, v) > Math.hypot(...v) * Math.cos(half)
            ? 0.1
            : !o.pane && Math.hypot(...v) < 750
              ? -0.5
              : 0)
        );
      }, 0);
    choices.push({
      lens,
      score,
      front: coverage,
      sides,
      visible,
      blocked,
      depth,
      wallWidth,
      wallHeight,
      rearGap,
      axis: alignment,
    });
  }
  for (const e of walls) {
    const mid = move(e.a, e.v, 0.5);
    let yaw = e.angle + Math.PI / 2;
    if (!inside(move(mid, unit(yaw), 1), r.boundary)) yaw += Math.PI;
    const normal = unit(yaw);
    for (const u of [0.5, 0.37, 0.63, 0.23, 0.77, 0.12, 0.88]) {
      const origin = move(e.a, e.v, u);
      const far = hit(move(origin, normal, 1), normal, walls).depth;
      if (!Number.isFinite(far)) continue;
      for (const distance of new Set([150, Math.min(300, far * 0.22), far * 0.19, far * 0.25, far * 0.45])) {
        if (distance >= far - 120) continue;
        const q = move(origin, normal, distance);
        if (!inside(q, r.boundary)) continue;
        evaluate(q, yaw, Math.abs(u - 0.5));
        const opposite = hit(q, normal, walls).wall;
        if (opposite) {
          const a = opposite.angle + Math.PI / 2;
          const alt = Math.cos(a - yaw) > 0 ? a : a + Math.PI;
          if (Math.abs(Math.sin(alt - yaw)) > 0.02) evaluate(q, alt, Math.abs(u - 0.5) + 0.1);
        }
      }
    }
  }
  const best: Composition[] = [];
  for (const c of choices.sort((a, b) => b.score - a.score)) {
    if (best.every((v) => Math.cos(v.lens.yaw - c.lens.yaw) < 0.78)) best.push(c);
    if (best.length >= 3) break;
  }
  return best;
}
export function recommend(p: FloorPlan, items: Item[], d: Details): Recommendations {
  return new Map(p.rooms.map((r) => [r.id, compose(p, r, items, d)]));
}
