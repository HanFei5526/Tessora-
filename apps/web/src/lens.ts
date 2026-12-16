import { validBinding, type Binding } from './material-catalog';
import type { Point, Polygon, Room, FloorPlan } from '@tessora/contracts';
import { catalog } from './catalog';
import { axis, holes, center, inside, level, type Details } from './building';
export type Item = {
  id: string;
  asset: string;
  x: number;
  y: number;
  angle: number;
  scale: number;
  elevation?: number;
  host?: string;
  factors?: [number, number, number];
};
export type Lens = {
  mode: '轴测' | '顶视' | '室内' | '自由';
  room: string;
  x: number;
  y: number;
  yaw: number;
  shift?: number;
  near?: number;
  height: number;
  pitch: number;
  fov: number;
  ratio: number;
  zoom: number;
  tiles: boolean;
};
export type View = {
  id: string;
  name: string;
  lens: Lens;
  image: string;
  sceneId: string;
};
export type SceneData = {
  finishes?: { active: number; plans: Record<string, Binding>[] };
  id: string;
  variantId: string;
  variantName?: string;
  variants?: { id: string; name: string; items: Item[] }[];
  items: Item[];
  views: View[];
  lens: Lens;
};
export function dimensions(i: Item) {
  const a = catalog.find((a) => a.id === i.asset)!;
  const [x, y, z] = i.factors ?? [1, 1, 1];
  return { w: a.w * i.scale * x, d: a.d * i.scale * y, h: a.h * i.scale * z };
}
export function footprint(i: Item) {
  const { w, d } = dimensions(i),
    a = (i.angle * Math.PI) / 180;
  return {
    outer: [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([u, v]): Point => [
      i.x + (w * u * Math.cos(a) - d * v * Math.sin(a)) / 2,
      i.y + (w * u * Math.sin(a) + d * v * Math.cos(a)) / 2,
    ]),
    holes: [],
  };
}
export function doorLeaves(p: FloorPlan, d: Details): Polygon[] {
  return p.walls.flatMap((w) =>
    holes(p, w, d)
      .filter((o) => !o.pane)
      .map((o) => {
        const { point } = axis(w),
          [l, r] = o.spanMm,
          sign = o.flip ? -1 : 1;
        const x = o.reverse ? r - o.frame - 36 : l + o.frame,
          y = (sign * w.thickness) / 2,
          v = y + sign * (r - l - 2 * o.frame);
        return {
          outer: [point(x, y), point(x + 36, y), point(x + 36, v), point(x, v)],
          holes: [],
        };
      }),
  );
}
export function clearOf(q: Point, p: Polygon, gap: number) {
  return [p.outer, ...p.holes].every((ring) =>
    ring.every(([x, y], i) => {
      const [u, v] = ring[(i + 1) % ring.length],
        dx = u - x,
        dy = v - y;
      const t = Math.max(0, Math.min(1, ((q[0] - x) * dx + (q[1] - y) * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(q[0] - x - t * dx, q[1] - y - t * dy) >= gap;
    }),
  );
}
export function cameraBlocks(p: FloorPlan, items: Item[], d: Details) {
  return [
    ...p.elements.filter((e) => e.id !== 'studio-focus').map((e) => e.footprint),
    ...items.map(footprint),
    ...doorLeaves(p, d),
  ];
}
export function valid(l: Lens, p: FloorPlan, items: Item[], d: Details, blocks?: Polygon[]) {
  const r = p.rooms.find((r) => r.id === l.room);
  if (!r) return false;
  if (l.mode !== '室内') return true;
  const q: Point = [l.x, l.y];
  return (
    l.height > 40 &&
    l.height < level(r, d).height - 40 &&
    inside(q, r.boundary) &&
    clearOf(q, r.boundary, 120) &&
    (blocks ?? cameraBlocks(p, items, d)).every((b) => !inside(q, b) && clearOf(q, b, 120))
  );
}
export function overview(r: Room): Lens {
  const [x, y] = center(r);
  return {
    mode: '轴测',
    room: r.id,
    x,
    y,
    yaw: 2.2,
    height: 1500,
    pitch: 0.68,
    fov: 52,
    ratio: 0,
    zoom: 1,
    tiles: true,
  };
}
export function horizontal(fov: number, ratio: number) {
  return 2 * Math.atan(Math.tan((fov * Math.PI) / 360) * ratio);
}
export function validScene(s: SceneData) {
  const f = s?.finishes;
  if (
    f !== undefined &&
    (!f ||
      !Array.isArray(f.plans) ||
      !Number.isInteger(f.active) ||
      !f.plans[f.active] ||
      !f.plans.every(
        (p) => p && typeof p === 'object' && !Array.isArray(p) && Object.values(p).every(validBinding),
      ))
  )
    return false;
  const num = (v: number) => Number.isFinite(v) && Math.abs(v) < 1e8;
  const lens = (l: Lens) =>
    l &&
    typeof l.room === 'string' &&
    ['轴测', '顶视', '室内', '自由'].includes(l.mode) &&
    [l.x, l.y, l.pitch, l.height, l.yaw, l.ratio, l.zoom, l.fov].every(num) &&
    (l.shift === undefined || (num(l.shift) && Math.abs(l.shift) <= 0.35)) &&
    (l.near === undefined || (num(l.near) && l.near >= 2 && l.near <= 100)) &&
    l.zoom > 0 &&
    (l.ratio === 0 || (l.ratio >= 0.4 && l.ratio <= 4)) &&
    typeof l.tiles === 'boolean' &&
    l.height > 0 &&
    l.fov >= 20 &&
    l.fov <= 90;
  const check = (items: Item[]) =>
    Array.isArray(items) &&
    items.every(
      (i) =>
        i &&
        typeof i.id === 'string' &&
        catalog.some((a) => a.id === i.asset) &&
        [i.x, i.y, i.scale, i.angle].every(num) &&
        i.scale > 0 &&
        (i.elevation === undefined || Number.isFinite(i.elevation)) &&
        (i.factors === undefined ||
          (Array.isArray(i.factors) &&
            i.factors.length === 3 &&
            i.factors.every((n: number) => num(n) && n > 0))),
    ) &&
    new Set(items.map((i) => i.id)).size === items.length;
  return (
    s &&
    typeof s.id === 'string' &&
    lens(s.lens) &&
    typeof s.variantId === 'string' &&
    (s.variantName === undefined || typeof s.variantName === 'string') &&
    check(s.items) &&
    (s.variants === undefined ||
      (Array.isArray(s.variants) &&
        s.variants.every(
          (v) => v && typeof v.name === 'string' && typeof v.id === 'string' && check(v.items),
        ))) &&
    Array.isArray(s.views) &&
    s.views.every(
      (v) =>
        v &&
        typeof v.name === 'string' &&
        v.sceneId === s.id &&
        typeof v.id === 'string' &&
        typeof v.image === 'string' &&
        v.image.startsWith('data:image/jpeg;') &&
        lens(v.lens),
    )
  );
}
