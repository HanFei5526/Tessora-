import { realLayerConfig } from './knowledge-runtime.mjs';
import type { FloorPlan, FloorPlanProposal, Room, WingBox } from '@tessora/contracts';
import { sweep } from './compiler';
import { clearRectangles } from './audit';

type Details = FloorPlanProposal['details'];
export type BathLayout = { shower?: WingBox; basin: WingBox; toilet: WingBox };
export function overlaps(a: WingBox, b: WingBox, gap = 0) {
  return a[0] < b[2] + gap && b[0] < a[2] + gap && a[1] < b[3] + gap && b[1] < a[3] + gap;
}

// Conservatively reserve the entire swing bounding rectangle and room-side threshold.
function exclusions(plan: FloorPlan, details: Details, room: Room) {
  const blocks: WingBox[] = [];
  for (const o of plan.openings) {
    if (!room.wallBoundary?.wallIds.includes(o.wallId)) continue;
    const wall = plan.walls.find((w) => w.id === o.wallId)!;
    const [[x, y], [u]] = wall.axis,
      [l, r] = o.spanMm;
    blocks.push(x === u ? [x - 180, y + l, x + 180, y + r] : [x + l, y - 180, x + r, y + 180]);
    if (o.id.startsWith('portal-')) continue;
    const d = details[o.id];
    const s = sweep(wall, (l + r) / 2, (r - l) / 2, !!d?.flip, !!d?.reverse);
    blocks.push([s.left, s.bottom, s.right, s.top]);
  }
  return blocks;
}

export function planBath(plan: FloorPlan, details: Details, room: Room): BathLayout | undefined {
  const box = clearRectangles(room.boundary).sort((a, b) => b.w * b.h - a.w * a.h)[0];
  if (!box) return;
  const { x, y, w, h } = box,
    u = x + w,
    v = y + h;
  const blocks = exclusions(plan, details, room);
  const free = (b: WingBox) => !blocks.some((a) => overlaps(a, b, 15));
  // Try all four wet ends, then a corner shower, before offering WC + basin only.
  const showers: (WingBox | undefined)[] = [
    [x, v - 850, u, v],
    [x, y, u, y + 850],
    [x, y, x + 850, v],
    [u - 850, y, u, v],
    [x, y, x + 850, y + 850],
    [u - 850, y, u, y + 850],
    [x, v - 850, x + 850, v],
    [u - 850, v - 850, u, v],
    undefined,
  ];
  function alongWalls(depth: number, width: number) {
    const result: WingBox[] = [];
    for (const offset of [30, 490, 890, 1200]) {
      for (const a of [x + offset, u - offset - width]) {
        if (a >= x && a + width <= u && depth <= h)
          result.push([a, y, a + width, y + depth], [a, v - depth, a + width, v]);
      }
      for (const b of [y + offset, v - offset - width]) {
        if (b >= y && b + width <= v && depth <= w)
          result.push([x, b, x + depth, b + width], [u - depth, b, u, b + width]);
      }
    }
    return result.filter(free);
  }
  const toilets = alongWalls(680, 420);
  for (const [depth, width] of [
    [480, 780],
    [420, 600],
  ]) {
    const basins = alongWalls(depth, width);
    for (const shower of showers.slice(0, width === 780 ? -1 : undefined)) {
      if (shower && (w < 850 || h < 850 || !free(shower))) continue;
      for (const toilet of toilets) {
        if (shower && overlaps(shower, toilet)) continue;
        const basin = basins.find((b) => !(shower && overlaps(shower, b)) && !overlaps(b, toilet, 60));
        if (basin) return { shower, basin, toilet };
      }
    }
  }
}

// Place against a real wall, never a fictitious edge of the largest inscribed rectangle.
export function planCounter(plan: FloorPlan, details: Details): WingBox | undefined {
  const room =
    plan.rooms.find((r) => r.id === 'K') ??
    plan.rooms.find((r) => r.name === '客餐厨厅' || r.name === '开放餐厨');
  if (!room) return;
  const blocks = exclusions(plan, details, room);
  const rects = clearRectangles(room.boundary);
  const candidates: WingBox[] = [];
  for (const w of plan.walls) {
    if (!room.wallBoundary?.wallIds.includes(w.id)) continue;
    if (plan.windows?.some((o) => o.wallId === w.id && o.sillMm < 850)) continue;
    const [[x, y], [u, v]] = w.axis;
    const vert = x === u,
      length = vert ? v - y : u - x;
    const start = vert ? y : x,
      pos = vert ? x : y;
    for (const sign of [-1, 1]) {
      const face = pos + (sign * w.thickness) / 2;
      const depth = realLayerConfig.modes.standard.kitchen.counterDepthMm;
      const lo = Math.min(face, face + depth * sign),
        hi = lo + depth;
      for (const rect of rects) {
        const a = Math.max(start, vert ? rect.y : rect.x),
          b = Math.min(start + length, vert ? rect.y + rect.h : rect.x + rect.w);
        let intervals = [[a, b]];
        for (const block of blocks) {
          const [l, s, r, t] = vert ? block : [block[1], block[0], block[3], block[2]];
          if (l >= hi + 20 || r <= lo - 20) continue;
          intervals = intervals
            .flatMap(([start, end]) => [
              [start, Math.min(end, s - 20)],
              [Math.max(start, t + 20), end],
            ])
            .filter(([start, end]) => end - start >= 2000);
        }
        for (const [offset, end] of intervals) {
          const run = Math.min(3200, end - offset);
          if (run < 2000) continue;
          const box: WingBox = vert ? [lo, offset, hi, offset + run] : [offset, lo, offset + run, hi];
          if (box[0] < rect.x || box[1] < rect.y || box[2] > rect.x + rect.w || box[3] > rect.y + rect.h) continue;
          if (!blocks.some((r) => overlaps(r, box, 20))) candidates.push(box);
        }
      }
    }
  }
  const score = (b: WingBox) => Math.max(b[2] - b[0], b[3] - b[1]) + (room.id === 'L' ? b[3] * 0.2 : 0);
  return candidates.sort((a, b) => score(b) - score(a))[0];
}
