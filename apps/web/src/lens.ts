import type { Point, Room, FloorPlan } from '@tessora/contracts';
import { catalog } from './catalog';
import { axis, holes, bounds, center, inside, level, type Details } from './building';
export type Item = { id: string; asset: string; x: number; y: number; angle: number; scale: number };
export type Lens = {
  mode: '轴测' | '顶视' | '室内' | '自由';
  room: string;
  x: number;
  y: number;
  yaw: number;
  height: number;
  pitch: number;
  fov: number;
  ratio: number;
  zoom: number;
  tiles: boolean;
};
export type View = { id: string; name: string; lens: Lens; image: string; sceneId: string };
export type SceneData = {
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
  return { w: a.w * i.scale, h: a.h * i.scale, d: a.d * i.scale };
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
export function valid(l: Lens, p: FloorPlan, items: Item[], d: Details) {
  const r = p.rooms.find((r) => r.id === l.room);
  if (!r) return false;
  if (l.mode !== '室内') return true;
  return (
    l.height < level(r, d).height - 40 &&
    [0, 1, 2, 3, 4, 5, 6, 7].every((i) => {
      const q: Point = [l.x + 120 * Math.cos((i * Math.PI) / 4), l.y + 120 * Math.sin((i * Math.PI) / 4)];
      return (
        inside(q, r.boundary) &&
        !items.some((t) => inside(q, footprint(t))) &&
        !p.elements.some((e) => e.id !== 'studio-focus' && inside(q, e.footprint))
      );
    })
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
export function candidates(p: FloorPlan, r: Room, items: Item[], d: Details, target?: Item) {
  const [cx, cy] = target ? [target.x, target.y] : center(r),
    box = bounds(r.boundary.outer);
  const result: Lens[] = [];
  for (const i of [0.1, 0.5, 0.9, 0.25, 0.75])
    for (const j of [0.1, 0.5, 0.9, 0.25, 0.75]) {
      const x = box.x + i * box.w,
        y = box.y + j * box.h;
      const lens: Lens = {
        ...overview(r),
        mode: '室内',
        pitch: 0,
        height: 1280,
        ratio: 16 / 9,
        x,
        y,
        yaw: Math.atan2(cy - y, cx - x),
      };
      if (!valid(lens, p, items, d) || Math.hypot(cx - x, cy - y) < 500) continue;
      if (
        Array.from({ length: 19 }, (_, k): Point => [x + ((cx - x) * k) / 19, y + ((cy - y) * k) / 19]).some(
          (q) =>
            !inside(q, r.boundary) ||
            items.some((t) => t !== target && dimensions(t).h > 1300 && inside(q, footprint(t))) ||
            p.elements.some((e) => e.id !== 'studio-focus' && inside(q, e.footprint)),
        )
      )
        continue;
      result.push(lens);
    }
  const apertures = p.walls
    .filter((w) => r.wallBoundary?.wallIds.includes(w.id))
    .flatMap((w) =>
      holes(p, w, d).map((o) => ({ pane: !!o.pane, q: axis(w).point((o.spanMm[0] + o.spanMm[1]) / 2, 0) })),
    );
  // Ranking heuristics only. Prefer clear foregrounds and useful subject coverage.
  function score(l: Lens) {
    const distance = Math.hypot(l.x - cx, l.y - cy);
    const half = horizontal(l.fov, l.ratio) / 2;
    let rank = distance / 1000;
    if (target) {
      const { w, d } = dimensions(target);
      const coverage = Math.hypot(w, d) / (2 * distance * Math.tan(half));
      rank -= Math.abs(coverage - 0.6) * 4;
    }
    for (const { pane, q } of apertures) {
      const dx = q[0] - l.x,
        dy = q[1] - l.y;
      if (!pane && Math.hypot(dx, dy) < 1050) rank -= 1.3;
      if (pane && Math.cos(Math.atan2(dy, dx) - l.yaw) > Math.cos(half)) rank += 0.2;
    }
    for (const i of items) {
      if (!inside([i.x, i.y], r.boundary)) continue;
      const dot = Math.cos(Math.atan2(i.y - l.y, i.x - l.x) - l.yaw);
      if (dot > Math.cos(half)) rank += 0.3;
      if (dot > 0.7 && Math.hypot(i.x - l.x, i.y - l.y) < 850) rank -= 1;
    }
    return rank;
  }
  const best: Lens[] = [];
  for (const l of result.sort((a, b) => score(b) - score(a))) {
    if (best.every((v) => Math.cos(v.yaw - l.yaw) < 0.55)) best.push(l);
  }
  return best.slice(0, 4);
}
export function validScene(s: SceneData) {
  const num = (v: number) => Number.isFinite(v) && Math.abs(v) < 1e8;
  const lens = (l: Lens) =>
    l &&
    typeof l.room === 'string' &&
    ['轴测', '顶视', '室内', '自由'].includes(l.mode) &&
    [l.x, l.y, l.pitch, l.height, l.yaw, l.ratio, l.zoom, l.fov].every(num) &&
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
        i.scale > 0,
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
