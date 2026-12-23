import type { WingBox, FloorPlan, FloorPlanProposal, Point, Polygon, Room } from '@tessora/contracts';
import { clearRectangles, planCounter, traceHousehold } from '@tessora/floorplan-gen';
import { axis, inside, type Details } from './building';
import { separation, swings } from './layout-check';
import { clearOf, dimensions, footprint, overview, type Item, type SceneData } from './lens';

type Rect = { x: number; y: number; w: number; h: number };

function roomWallsWithWindow(plan: FloorPlan, room: Room) {
  const winWalls = new Set((plan.windows ?? []).map((w) => w.wallId));
  const sides = { south: false, north: false, west: false, east: false };
  const xs = room.boundary.outer.map(([x]) => x);
  const ys = room.boundary.outer.map(([, y]) => y);
  const minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minY = Math.min(...ys),
    maxY = Math.max(...ys);
  for (const wid of room.wallBoundary?.wallIds ?? []) {
    if (!winWalls.has(wid)) continue;
    const w = plan.walls.find((v) => v.id === wid);
    if (!w) continue;
    const [[x0, y0], [x1, y1]] = w.axis;
    if (y0 === y1) {
      if (Math.abs(y0 - minY) < 160) sides.south = true;
      if (Math.abs(y0 - maxY) < 160) sides.north = true;
    } else if (x0 === x1) {
      if (Math.abs(x0 - minX) < 160) sides.west = true;
      if (Math.abs(x0 - maxX) < 160) sides.east = true;
    }
  }
  return sides;
}

function bestRect(room: Room, preferWide = false): Rect | undefined {
  const rects = clearRectangles(room.boundary);
  if (preferWide) {
    const bays = rects.filter((r) => Math.min(r.w, r.h) >= 3000);
    if (bays.length) return bays.sort((a, b) => b.w * b.h - a.w * a.h)[0];
  }
  return rects.sort((a, b) => b.w * b.h - a.w * a.h)[0];
}

function portalZones(plan: FloorPlan): Point[][] {
  const zones: Point[][] = [];
  for (const o of plan.openings) {
    if (!o.id.startsWith('portal-')) continue;
    const w = plan.walls.find((v) => v.id === o.wallId);
    if (!w) continue;
    const { point } = axis(w);
    const [l, r] = o.spanMm;
    const pad = ['portal-LM', 'portal-ML', 'portal-MH', 'portal-HM', 'portal-HL', 'portal-LH', 'portal-MST', 'portal-MP2'].includes(o.id) ? 500 : 900;
    zones.push([point(l - 60, -pad), point(r + 60, -pad), point(r + 60, pad), point(l - 60, pad)]);
  }
  return zones;
}

export function furnishFloorPlan(
  plan: FloorPlan,
  details: Details,
  roles?: Readonly<Record<string, string>>,
  shift=0,
  lateral=0,
  edge?: { end: number; offset: number },
): Item[] {
  const doorSwings = [...swings(plan, details), ...portalZones(plan)];
  const run = planCounter(plan, details);
  if (run && plan.rooms.some((r) => r.name === '客餐厨厅' || r.name === '开放餐厨')) {
    const [x,y,u,v]=run;
    doorSwings.push([[x,y],[u,y],[u,v],[x,v]]);
  }
  const items: Item[] = [];
  const rings: Point[][] = [];
  let seq = 1;

  function fits(item: Item, room: Polygon, wallGap = 35, swingGap = 45, itemGap = 25) {
    const fp = footprint(item);
    for (const pt of fp.outer) {
      if (!inside(pt, room)) return false;
      if (wallGap > 0 && !clearOf(pt, room, wallGap)) return false;
    }
    const mid: Point = [item.x, item.y];
    if (!inside(mid, room)) return false;
    for (const s of doorSwings) if (separation(fp.outer, s) < swingGap) return false;
    for (const r of rings) if (separation(fp.outer, r) < itemGap) return false;
    return true;
  }

  function tryPlace(
    asset: string,
    x: number,
    y: number,
    angle: number,
    room: Polygon,
    opts?: { wallGap?: number; swingGap?: number; itemGap?: number; scale?: number },
  ): Item | undefined {
    const item: Item = {
      id: `ai-${asset}-${seq}`,
      asset,
      x: Math.round(x),
      y: Math.round(y),
      angle,
      scale: opts?.scale ?? 1,
    };
    if (!fits(item, room, opts?.wallGap ?? 35, opts?.swingGap ?? 45, opts?.itemGap ?? 25)) return undefined;
    seq++;
    items.push(item);
    rings.push(footprint(item).outer);
    return item;
  }

  function tryAny(
    candidates: readonly { asset: string; x: number; y: number; angle: number }[],
    room: Polygon,
    opts?: { wallGap?: number; swingGap?: number; itemGap?: number },
  ) {
    for (const c of candidates) {
      const placed = tryPlace(c.asset, c.x, c.y, c.angle, room, opts);
      if (placed) return placed;
    }
    return undefined;
  }

  const roleOf = (room: Room) => {
    if (roles?.[room.id]) return roles[room.id];
    const n = room.name ?? '';
    if (n.includes('客') && n.includes('厅')) return 'living';
    if (n === '餐厅' || n === '开放餐厨') return 'dining';
    if (n.includes('阅览') || n.includes('环廊') || n.includes('走廊') || n.includes('玄关')) return 'hall';
    if (n.includes('主卧') || n.includes('次卧') || n.includes('卧室') || n.includes('长辈')) return 'bedroom';
    if (n.includes('书房') || n.includes('工作') || n.includes('阅读')) return 'study';
    if (n.includes('衣帽') || n.includes('中岛') || n.includes('岛核')) return 'utility';
    if (n.includes('楼梯')) return 'stair';
    if (n.includes('厨')) return 'kitchen';
    if (n.includes('卫')) return 'bathroom';
    return 'other';
  };
  const hasDedicatedDining = plan.rooms.some((r) => roleOf(r) === 'dining');

  for (const room of plan.rooms) {
    const role = roleOf(room);
    const rect = bestRect(room, role === 'living' || role === 'dining');
    if (!rect) continue;
    const { x, y, w, h } = rect;
    const cx = x + w / 2 + (role === 'living' || role === 'dining' ? lateral : 0);
    const cy = y + h / 2;
    const win = roomWallsWithWindow(plan, room);

    if (role === 'living' && hasDedicatedDining) {
      // Dedicated spacious Living / AV Lounge (Dining lives in its own room M on the ring!):
      const sofaDim = dimensions({ id: '', asset: 'sofa_line', x: 0, y: 0, angle: 0, scale: 1 });
      const tvDim = dimensions({ id: '', asset: 'tvunit_line', x: 0, y: 0, angle: 0, scale: 1 });
      const cofDim = dimensions({ id: '', asset: 'coffee_line', x: 0, y: 0, angle: 0, scale: 1 });
      const sofaWest = {
        sofa: { asset: 'sofa_line', x: x + sofaDim.d / 2 + 110, y: cy, angle: 90 },
        coffee: { asset: 'coffee_line', x: x + sofaDim.d + 520 + cofDim.d / 2, y: cy, angle: 90 },
        tv: { asset: 'tvunit_line', x: x + w - tvDim.d / 2 - 90, y: cy, angle: -90 },
        lamp: { asset: 'lamp_line', x: x + sofaDim.d / 2 + 120, y: cy - sofaDim.w / 2 - 340, angle: 0 },
      };
      const sofaEast = {
        sofa: { asset: 'sofa_line', x: x + w - sofaDim.d / 2 - 110, y: cy, angle: -90 },
        coffee: { asset: 'coffee_line', x: x + w - sofaDim.d - 520 - cofDim.d / 2, y: cy, angle: -90 },
        tv: { asset: 'tvunit_line', x: x + tvDim.d / 2 + 90, y: cy, angle: 90 },
        lamp: { asset: 'lamp_line', x: x + w - sofaDim.d / 2 - 120, y: cy - sofaDim.w / 2 - 340, angle: 0 },
      };
      const primary = win.east ? sofaWest : sofaEast;
      const alt = win.east ? sofaEast : sofaWest;
      const sofa =
        tryPlace(primary.sofa.asset, primary.sofa.x, primary.sofa.y, primary.sofa.angle, room.boundary) ??
        tryPlace(primary.sofa.asset, primary.sofa.x, primary.sofa.y - 280, primary.sofa.angle, room.boundary) ??
        tryPlace(alt.sofa.asset, alt.sofa.x, alt.sofa.y, alt.sofa.angle, room.boundary) ??
        tryPlace('sofa_duo_line', primary.sofa.x, primary.sofa.y, primary.sofa.angle, room.boundary);
      const active = sofa && Math.abs(sofa.x - primary.sofa.x) < 120 ? primary : alt;
      if (sofa) {
        tryPlace(active.coffee.asset, active.coffee.x, sofa.y, active.coffee.angle, room.boundary);
        tryAny(
          [
            { asset: active.tv.asset, x: active.tv.x, y: sofa.y, angle: active.tv.angle },
            { asset: active.tv.asset, x: active.tv.x, y: sofa.y - 380, angle: active.tv.angle },
            { asset: active.tv.asset, x: active.tv.x, y: sofa.y + 380, angle: active.tv.angle },
          ],
          room.boundary,
        );
        tryPlace(active.lamp.asset, active.lamp.x, sofa.y - sofaDim.w / 2 - 340, active.lamp.angle, room.boundary);
        tryAny(
          [
            { asset: 'club_line', x: active.coffee.x, y: sofa.y + sofaDim.w / 2 + 460, angle: 0 },
            { asset: 'club_line', x: active.coffee.x, y: sofa.y - sofaDim.w / 2 - 460, angle: 180 },
          ],
          room.boundary,
        );
      }
      continue;
    }

    if (role === 'dining') {
      const tblDim = dimensions({ id: '', asset: 'table_line', x: 0, y: 0, angle: 0, scale: 1 });
      const chrDim = dimensions({ id: '', asset: 'chair_line', x: 0, y: 0, angle: 0, scale: 1 });
      const dinX = x + w / 2 + lateral;
      const dinY = y + h / 2 + shift;
      const candidates = [
        { asset: 'table_line', x: dinX, y: dinY, angle: 0 },
        { asset: 'table_line', x: dinX, y: dinY - 300, angle: 0 },
        { asset: 'table_line', x: dinX, y: dinY - 520, angle: 0 },
        { asset: 'table_line', x: dinX + 260, y: dinY - 360, angle: 0 },
        { asset: 'table_line', x: dinX - 260, y: dinY - 360, angle: 0 },
        { asset: 'table_line', x: dinX, y: dinY, angle: 90 },
        { asset: 'table_line', x: dinX, y: dinY - 320, angle: 90 },
        { asset: 'table_line', x: dinX + 300, y: dinY - 240, angle: 90 },
        { asset: 'table_line', x: dinX - 300, y: dinY - 240, angle: 90 },
        { asset: 'table_round_line', x: dinX, y: dinY - 300, angle: 0 },
        { asset: 'table_round_line', x: dinX + 260, y: dinY - 320, angle: 0 },
        { asset: 'table_round_line', x: dinX - 260, y: dinY - 320, angle: 0 },
        { asset: 'table_round_line', x: dinX, y: dinY - 520, angle: 0 },
        { asset: 'table_round_line', x: dinX, y: dinY, angle: 0 },
      ];
      const baseLen = items.length;
      let bestDining: { items: Item[]; rings: Point[][]; chairs: number } | undefined;
      for (const cand of candidates) {
        items.length = rings.length = baseLen;
        const tbl = tryPlace(cand.asset, cand.x, cand.y, cand.angle, room.boundary);
        if (!tbl) continue;
        let chairs = 0;
        if (tbl.asset === 'table_line' && tbl.angle === 0) {
          const dx = tblDim.w * 0.27;
          const dy = tblDim.d / 2 + chrDim.d / 2 + 70;
          if (tryPlace('chair_line', tbl.x - dx, tbl.y + dy, 0, room.boundary, { itemGap: 20 })) chairs++;
          if (tryPlace('chair_line', tbl.x + dx, tbl.y + dy, 0, room.boundary, { itemGap: 20 })) chairs++;
          if (tryPlace('chair_line', tbl.x - dx, tbl.y - dy, 180, room.boundary, { itemGap: 20 })) chairs++;
          if (tryPlace('chair_line', tbl.x + dx, tbl.y - dy, 180, room.boundary, { itemGap: 20 })) chairs++;
        } else if (tbl.asset === 'table_line') {
          const dy = tblDim.w * 0.27;
          const dx = tblDim.d / 2 + chrDim.d / 2 + 70;
          if (tryPlace('chair_line', tbl.x - dx, tbl.y - dy, 90, room.boundary, { itemGap: 20 })) chairs++;
          if (tryPlace('chair_line', tbl.x - dx, tbl.y + dy, 90, room.boundary, { itemGap: 20 })) chairs++;
          if (tryPlace('chair_line', tbl.x + dx, tbl.y - dy, -90, room.boundary, { itemGap: 20 })) chairs++;
          if (tryPlace('chair_line', tbl.x + dx, tbl.y + dy, -90, room.boundary, { itemGap: 20 })) chairs++;
        } else {
          const r = 600 + chrDim.d / 2 + 60;
          if (tryPlace('chair_line', tbl.x, tbl.y + r, 0, room.boundary, { itemGap: 20 })) chairs++;
          if (tryPlace('chair_line', tbl.x, tbl.y - r, 180, room.boundary, { itemGap: 20 })) chairs++;
          if (tryPlace('chair_line', tbl.x - r, tbl.y, 90, room.boundary, { itemGap: 20 })) chairs++;
          if (tryPlace('chair_line', tbl.x + r, tbl.y, -90, room.boundary, { itemGap: 20 })) chairs++;
        }
        if (!bestDining || chairs > bestDining.chairs) {
          bestDining = { items: items.slice(baseLen), rings: rings.slice(baseLen), chairs };
        }
        if (chairs >= 4) break;
      }
      items.length = rings.length = baseLen;
      if (bestDining) {
        items.push(...bestDining.items);
        rings.push(...bestDining.rings);
        tryAny(
          [
            { asset: 'cabinet_line', x: x + w - 260, y: cy, angle: -90 },
            { asset: 'console_line', x: x + 230, y: cy, angle: 90 },
            { asset: 'console_line', x: cx, y: y + 230, angle: 180 },
          ],
          room.boundary,
        );
      }
      continue;
    }

    if (role === 'hall' && (hasDedicatedDining || (room.name ?? '').includes('阅览'))) {
      // Furnish the active Study/Reading Gallery leg of the 360° ring along the solid East face of the central core,
      // keeping >= 1000mm clear walkway along the bedroom side!
      const dDim = dimensions({ id: '', asset: 'desk_line', x: 0, y: 0, angle: 0, scale: 1 });
      const sDim = dimensions({ id: '', asset: 'shelf_low_line', x: 0, y: 0, angle: 0, scale: 1 });
      const galleries = clearRectangles(room.boundary)
        .filter((r) => r.h >= 2400 && r.w >= 1650)
        .sort((a, b) => b.h * b.w - a.h * a.w);
      const gal = galleries[0];
      if (gal) {
        const gMidY = gal.y + gal.h * 0.48;
        const placed =
          (gal.w >= 1750
            ? tryAny(
                [
                  { asset: 'desk_line', x: gal.x + dDim.d / 2 + 45, y: gMidY, angle: 90 },
                  { asset: 'desk_line', x: gal.x + dDim.d / 2 + 45, y: gMidY - 350, angle: 90 },
                  { asset: 'desk_line', x: gal.x + dDim.d / 2 + 45, y: gMidY + 350, angle: 90 },
                ],
                room.boundary,
                { wallGap: 25, swingGap: 45 },
              )
            : undefined) ??
          tryAny(
            [
              { asset: 'shelf_low_line', x: gal.x + sDim.d / 2 + 45, y: gMidY, angle: 90 },
              { asset: 'console_line', x: gal.x + 225, y: gMidY, angle: 90 },
            ],
            room.boundary,
            { wallGap: 25, swingGap: 45 },
          );
        if (placed) {
          tryAny(
            [
              { asset: 'shelf_line', x: gal.x + sDim.d / 2 + 45, y: placed.y + 1300, angle: 90 },
              { asset: 'shelf_line', x: gal.x + sDim.d / 2 + 45, y: placed.y - 1300, angle: 90 },
            ],
            room.boundary,
            { wallGap: 25, swingGap: 45 },
          );
        }
      }
      continue;
    }

    if (role === 'living') {
      // Split living-dining pavilion into Living (South) + Dining (North) cleanly!
      const deepNS = h >= w * 1.15;
      const sofaDim = dimensions({ id: '', asset: 'sofa_line', x: 0, y: 0, angle: 0, scale: 1 });
      const tvDim = dimensions({ id: '', asset: 'tvunit_line', x: 0, y: 0, angle: 0, scale: 1 });
      const cofDim = dimensions({ id: '', asset: 'coffee_line', x: 0, y: 0, angle: 0, scale: 1 });
      const tblDim = dimensions({ id: '', asset: 'table_line', x: 0, y: 0, angle: 0, scale: 1 });
      const chrDim = dimensions({ id: '', asset: 'chair_line', x: 0, y: 0, angle: 0, scale: 1 });
      const conDim = dimensions({ id: '', asset: 'console_line', x: 0, y: 0, angle: 0, scale: 1 });

      if (edge) {
        // Keep the middle free for the entrance and the bedroom branch.
        const { end, offset } = edge;
        const px = x + w / 2,
          py = y + h / 2;
        const side = deepNS ? h : w;
        const tx = deepNS ? px + offset : px + end * (side / 2 - 1250);
        const ty = deepNS ? py + end * (side / 2 - 1250) : py + offset;
        const table = tryPlace('table_round_line', tx, ty, 0, room.boundary);
        if (table) {
          const r = dimensions(table).w / 2 + chrDim.d / 2 + 80;
          for (const [dx, dy, angle] of [
            [0, r, 0],
            [0, -r, 180],
            [-r, 0, 90],
            [r, 0, -90],
          ])
            tryPlace('chair_line', tx + dx, ty + dy, angle, room.boundary);
        }
        const along = end * (side / 2 - 600);
        const face = deepNS ? (end > 0 ? 180 : 0) : end > 0 ? 90 : -90;
        for (const off of [0, -500, 500, -850, 850]) {
          const sx = deepNS ? px + off : px - along,
            sy = deepNS ? py - along : py + off;
          if (
            tryPlace('sofa_line', sx, sy, face, room.boundary) ||
            tryPlace('sofa_duo_line', sx, sy, face, room.boundary)
          )
            break;
        }
        if (!items.some((i) => i.asset.startsWith('sofa_'))) {
          for (const dir of [-1, 1]) {
            const sx = deepNS ? px + dir * (w / 2 - 600) : px - end * (w / 2 - 1550);
            const sy = deepNS ? py - end * (h / 2 - 1550) : py + dir * (h / 2 - 600);
            if (tryPlace('sofa_duo_line', sx, sy, deepNS ? -dir * 90 : dir > 0 ? 0 : 180, room.boundary)) break;
          }
        }
        continue;
      }
      if (deepNS) {
        // Deep N-S rectangular hall (e.g. 4.3m × 10m, or 4.0m × 5.2m in 6×15m narrow-deep): South = Living, North = Dining + Entry Console
        const compactDeep = h < 6200;
        const livY = compactDeep ? y + Math.max(h * 0.34, 1750) : y + Math.min(h * 0.27, 2550);
        // Prefer sofa against West interior wall facing East TV/window, or East wall if West is open.
        const sofaWest = {
          sofa: { asset: 'sofa_line', x: x + sofaDim.d / 2 + 110, y: livY, angle: 90 },
          coffee: { asset: 'coffee_line', x: x + sofaDim.d + 500 + cofDim.d / 2, y: livY, angle: 90 },
          tv: { asset: 'tvunit_line', x: x + w - tvDim.d / 2 - 90, y: livY, angle: -90 },
          lamp: { asset: 'lamp_line', x: x + sofaDim.d / 2 + 120, y: livY - sofaDim.w / 2 - 340, angle: 0 },
        };
        const sofaEast = {
          sofa: { asset: 'sofa_line', x: x + w - sofaDim.d / 2 - 110, y: livY, angle: -90 },
          coffee: { asset: 'coffee_line', x: x + w - sofaDim.d - 500 - cofDim.d / 2, y: livY, angle: -90 },
          tv: { asset: 'tvunit_line', x: x + tvDim.d / 2 + 90, y: livY, angle: 90 },
          lamp: { asset: 'lamp_line', x: x + w - sofaDim.d / 2 - 120, y: livY - sofaDim.w / 2 - 340, angle: 0 },
        };
        const livingChoice = win.east ? sofaWest : sofaEast;
        const altChoice = win.east ? sofaEast : sofaWest;
        const sofa =
          tryPlace(livingChoice.sofa.asset, livingChoice.sofa.x, livingChoice.sofa.y, livingChoice.sofa.angle, room.boundary) ??
          tryPlace(altChoice.sofa.asset, altChoice.sofa.x, altChoice.sofa.y, altChoice.sofa.angle, room.boundary) ??
          tryPlace('sofa_duo_line', livingChoice.sofa.x, livingChoice.sofa.y, livingChoice.sofa.angle, room.boundary) ??
          tryPlace('sofa_duo_line', livingChoice.sofa.x, livY + 380, livingChoice.sofa.angle, room.boundary);
        const active = sofa && Math.abs(sofa.x - livingChoice.sofa.x) < 100 ? livingChoice : altChoice;
        if (sofa) {
          tryPlace(active.coffee.asset, active.coffee.x, sofa.y, active.coffee.angle, room.boundary);
          tryAny(
            [
              { asset: active.tv.asset, x: active.tv.x, y: sofa.y, angle: active.tv.angle },
              { asset: active.tv.asset, x: active.tv.x, y: sofa.y + 420, angle: active.tv.angle },
              { asset: active.tv.asset, x: active.tv.x, y: sofa.y + 720, angle: active.tv.angle },
            ],
            room.boundary,
          );
          tryPlace(active.lamp.asset, active.lamp.x, active.lamp.y, active.lamp.angle, room.boundary);
          if (!compactDeep) tryPlace('club_line', active.coffee.x, sofa.y + sofaDim.w / 2 + 450, 0, room.boundary);
        }

        // Dining zone in North half of pavilion (clear of front entry door swing at North wall!)
        const dinY = shift + (compactDeep ? y + Math.min(h - 1750, Math.max(h * 0.7, livY + 1550)) : y + Math.max(h * 0.72, h - 2550));
        const tbl = tryAny(
          [
            { asset: 'table_line', x: cx, y: dinY, angle: 0 },
            { asset: 'table_line', x: cx, y: dinY - 260, angle: 0 },
            { asset: 'table_line', x: cx, y: dinY, angle: 90 },
            { asset: 'table_round_line', x: cx, y: dinY, angle: 0 },
            { asset: 'table_round_line', x: cx, y: dinY - 260, angle: 0 },
          ],
          room.boundary,
        );
        if (tbl) {
          if (tbl.asset === 'table_line' && tbl.angle === 0) {
            const dx = tblDim.w * 0.27;
            const dy = tblDim.d / 2 + chrDim.d / 2 + 70;
            tryPlace('chair_line', tbl.x - dx, tbl.y + dy, 0, room.boundary, { itemGap: 20 });
            tryPlace('chair_line', tbl.x + dx, tbl.y + dy, 0, room.boundary, { itemGap: 20 });
            tryPlace('chair_line', tbl.x - dx, tbl.y - dy, 180, room.boundary, { itemGap: 20 });
            tryPlace('chair_line', tbl.x + dx, tbl.y - dy, 180, room.boundary, { itemGap: 20 });
          } else if (tbl.asset === 'table_line') {
            const dy = tblDim.w * 0.27;
            const dx = tblDim.d / 2 + chrDim.d / 2 + 70;
            tryPlace('chair_line', tbl.x - dx, tbl.y - dy, 90, room.boundary, { itemGap: 20 });
            tryPlace('chair_line', tbl.x - dx, tbl.y + dy, 90, room.boundary, { itemGap: 20 });
            tryPlace('chair_line', tbl.x + dx, tbl.y - dy, -90, room.boundary, { itemGap: 20 });
            tryPlace('chair_line', tbl.x + dx, tbl.y + dy, -90, room.boundary, { itemGap: 20 });
          } else {
            const r = 600 + chrDim.d / 2 + 60;
            tryPlace('chair_line', tbl.x, tbl.y + r, 0, room.boundary, { itemGap: 20 });
            tryPlace('chair_line', tbl.x, tbl.y - r, 180, room.boundary, { itemGap: 20 });
            tryPlace('chair_line', tbl.x - r, tbl.y, 90, room.boundary, { itemGap: 20 });
            tryPlace('chair_line', tbl.x + r, tbl.y, -90, room.boundary, { itemGap: 20 });
          }
          // Entry console near north wall clear of front door
          tryAny(
            [
              { asset: 'console_line', x: x + w - conDim.d / 2 - 90, y: y + h - 1150, angle: -90 },
              { asset: 'console_line', x: x + conDim.d / 2 + 90, y: y + h - 1150, angle: 90 },
              { asset: 'cabinet_line', x: x + w - 260, y: dinY, angle: -90 },
            ],
            room.boundary,
          );
        }
      } else {
        // Wide / square Living-Dining pavilion (e.g. 5.5m × 6.5m): Living West/South + Dining East/North
        const livX = x + w * 0.34;
        const sofa = tryAny(
          [
            { asset: 'sofa_line', x: livX, y: y + sofaDim.d / 2 + 120, angle: 180 },
            { asset: 'sofa_line', x: x + sofaDim.d / 2 + 120, y: y + h * 0.35, angle: 90 },
            { asset: 'sofa_duo_line', x: livX, y: y + sofaDim.d / 2 + 120, angle: 180 },
          ],
          room.boundary,
        );
        if (sofa) {
          if (sofa.angle === 180) {
            tryPlace('coffee_line', sofa.x, sofa.y + sofaDim.d / 2 + 450 + cofDim.d / 2, 180, room.boundary);
            tryPlace('tvunit_line', sofa.x, y + h - tvDim.d / 2 - 100, 0, room.boundary);
            tryPlace('lamp_line', sofa.x - sofaDim.w / 2 - 330, sofa.y, 0, room.boundary);
          } else {
            tryPlace('coffee_line', sofa.x + sofaDim.d / 2 + 450 + cofDim.d / 2, sofa.y, 90, room.boundary);
            tryPlace('tvunit_line', x + w - tvDim.d / 2 - 100, sofa.y, -90, room.boundary);
          }
        }
        const dinX = x + w * 0.72 + lateral;
        const dinY = y + h * 0.65 + shift;
        const tbl = tryAny(
          [
            { asset: 'table_line', x: dinX, y: dinY, angle: 90 },
            { asset: 'table_line', x: dinX, y: dinY, angle: 0 },
            { asset: 'table_round_line', x: dinX, y: dinY, angle: 0 },
            { asset: 'table_round_line', x: cx, y: y + h * 0.72, angle: 0 },
          ],
          room.boundary,
        );
        if (tbl && tbl.asset === 'table_line') {
          const perp = tbl.angle === 90;
          const offA = tblDim.w * 0.27;
          const offB = tblDim.d / 2 + chrDim.d / 2 + 70;
          if (perp) {
            tryPlace('chair_line', tbl.x - offB, tbl.y - offA, 90, room.boundary, { itemGap: 20 });
            tryPlace('chair_line', tbl.x - offB, tbl.y + offA, 90, room.boundary, { itemGap: 20 });
            tryPlace('chair_line', tbl.x + offB, tbl.y - offA, -90, room.boundary, { itemGap: 20 });
            tryPlace('chair_line', tbl.x + offB, tbl.y + offA, -90, room.boundary, { itemGap: 20 });
          } else {
            tryPlace('chair_line', tbl.x - offA, tbl.y + offB, 0, room.boundary, { itemGap: 20 });
            tryPlace('chair_line', tbl.x + offA, tbl.y + offB, 0, room.boundary, { itemGap: 20 });
            tryPlace('chair_line', tbl.x - offA, tbl.y - offB, 180, room.boundary, { itemGap: 20 });
            tryPlace('chair_line', tbl.x + offA, tbl.y - offB, 180, room.boundary, { itemGap: 20 });
          }
        }
      }
      // If the first pass lost dining, search the remaining clear floor as a table + seats group.
      if (!items.some((i) => i.asset === 'chair_line' && inside([i.x, i.y], room.boundary))) {
        const old = items.findIndex((i) => i.asset.startsWith('table_') && inside([i.x, i.y], room.boundary));
        const snapshot = items.slice(),
          saved = rings.slice();
        if (old >= 0) {
          items.splice(old, 1);
          rings.splice(old, 1);
        }
        const start = items.length;
        search: for (const b of clearRectangles(room.boundary).sort((a, b) => b.w * b.h - a.w * a.h)) {
          if (Math.min(b.w, b.h) < 1600) continue;
          for (const f of [0.5, 0.3, 0.7, 0.2, 0.8])
            for (const g of [0.65, 0.5, 0.35, 0.8, 0.2]) {
              const tx = b.x + b.w * f,
                ty = b.y + b.h * g;
              const t = tryPlace('table_round_line', tx, ty, 0, room.boundary);
              if (!t) continue;
              const r = dimensions(t).w / 2 + chrDim.d / 2 + 80;
              for (const [dx, dy, angle] of [
                [0, r, 0],
                [0, -r, 180],
                [-r, 0, 90],
                [r, 0, -90],
              ])
                tryPlace('chair_line', tx + dx, ty + dy, angle, room.boundary);
              if (items.length >= start + 3) break search;
              items.length = rings.length = start;
            }
        }
        if (items.length === start) {
          items.splice(0, items.length, ...snapshot);
          rings.splice(0, rings.length, ...saved);
        }
      }
    } else if (role === 'bedroom') {
      const master = room.id === 'A';
      const bedAsset = master || Math.min(w, h) >= 3150 ? 'bed_line' : 'bed_single_line';
      const bedDim = dimensions({ id: '', asset: bedAsset, x: 0, y: 0, angle: 0, scale: 1 });
      const ntDim = dimensions({ id: '', asset: 'night_line', x: 0, y: 0, angle: 0, scale: 1 });
      const wrDim = dimensions({ id: '', asset: 'wardrobe_line', x: 0, y: 0, angle: 0, scale: 1 });

      // Prefer headboard against solid interior wall (never blocking South/North main window!)
      const candidates: { asset: string; x: number; y: number; angle: number }[] = [];
      if (!win.east) candidates.push({ asset: bedAsset, x: x + w - bedDim.d / 2 - 70, y: cy, angle: -90 });
      if (!win.west) candidates.push({ asset: bedAsset, x: x + bedDim.d / 2 + 70, y: cy, angle: 90 });
      if (!win.north) candidates.push({ asset: bedAsset, x: cx, y: y + h - bedDim.d / 2 - 70, angle: 0 });
      if (!win.south) candidates.push({ asset: bedAsset, x: cx, y: y + bedDim.d / 2 + 70, angle: 180 });
      // Fallback with narrower single bed if tight
      if (bedAsset === 'bed_line') {
        const sDim = dimensions({ id: '', asset: 'bed_single_line', x: 0, y: 0, angle: 0, scale: 1 });
        candidates.push({ asset: 'bed_single_line', x: x + w - sDim.d / 2 - 70, y: cy, angle: -90 });
        candidates.push({ asset: 'bed_single_line', x: x + sDim.d / 2 + 70, y: cy, angle: 90 });
      }
      const bed = tryAny(candidates, room.boundary, { wallGap: 30, swingGap: 45 });
      if (bed) {
        const bDim = dimensions(bed);
        if (bed.angle === -90 || bed.angle === 90) {
          const nx = bed.angle === -90 ? x + w - ntDim.d / 2 - 70 : x + ntDim.d / 2 + 70;
          const offY = bDim.w / 2 + ntDim.w / 2 + 70;
          tryPlace('night_line', nx, bed.y - offY, bed.angle, room.boundary, { wallGap: 30 });
          tryPlace('night_line', nx, bed.y + offY, bed.angle, room.boundary, { wallGap: 30 });
        } else {
          const ny = bed.angle === 0 ? y + h - ntDim.d / 2 - 70 : y + ntDim.d / 2 + 70;
          const offX = bDim.w / 2 + ntDim.w / 2 + 70;
          tryPlace('night_line', bed.x - offX, ny, bed.angle, room.boundary, { wallGap: 30 });
          tryPlace('night_line', bed.x + offX, ny, bed.angle, room.boundary, { wallGap: 30 });
        }
        // Wardrobe (secondary bedrooms) or vanity/dresser (master bedroom if closet R exists)
        if (master && plan.rooms.some((r) => r.id === 'R')) {
          tryAny(
            [
              { asset: 'vanity_line', x: x + 320, y: y + h - 580, angle: 90 },
              { asset: 'vanity_line', x: cx, y: y + h - 320, angle: 0 },
              { asset: 'dresser_line', x: x + 310, y: cy, angle: 90 },
            ],
            room.boundary,
          );
        } else {
          const wrCandidates: { asset: string; x: number; y: number; angle: number }[] = [];
          if (!win.west) wrCandidates.push({ asset: 'wardrobe_line', x: x + wrDim.d / 2 + 65, y: cy, angle: 90 });
          if (!win.east) wrCandidates.push({ asset: 'wardrobe_line', x: x + w - wrDim.d / 2 - 65, y: cy, angle: -90 });
          if (!win.north) wrCandidates.push({ asset: 'wardrobe_line', x: cx, y: y + h - wrDim.d / 2 - 65, angle: 0 });
          if (!win.south) wrCandidates.push({ asset: 'wardrobe_line', x: cx, y: y + wrDim.d / 2 + 65, angle: 180 });
          tryAny(wrCandidates, room.boundary, { wallGap: 30 });
        }
      }
    } else if (role === 'study') {
      const dDim = dimensions({ id: '', asset: 'desk_line', x: 0, y: 0, angle: 0, scale: 1 });
      const cDim = dimensions({ id: '', asset: 'chair_line', x: 0, y: 0, angle: 0, scale: 1 });
      const sDim = dimensions({ id: '', asset: 'shelf_line', x: 0, y: 0, angle: 0, scale: 1 });
      const desk = tryAny(
        [
          { asset: 'desk_line', x: cx, y: y + h - dDim.d / 2 - 90, angle: 0 },
          { asset: 'desk_line', x: x + dDim.d / 2 + 90, y: cy, angle: 90 },
          { asset: 'desk_line', x: x + w - dDim.d / 2 - 90, y: cy, angle: -90 },
        ],
        room.boundary,
      );
      if (desk) {
        if (desk.angle === 0)
          tryPlace('chair_line', desk.x, desk.y - dDim.d / 2 - cDim.d / 2 - 80, 180, room.boundary);
        else if (desk.angle === 90)
          tryPlace('chair_line', desk.x + dDim.d / 2 + cDim.d / 2 + 80, desk.y, -90, room.boundary);
        else
          tryPlace('chair_line', desk.x - dDim.d / 2 - cDim.d / 2 - 80, desk.y, 90, room.boundary);
      }
      tryAny(
        [
          { asset: 'shelf_line', x: x + sDim.d / 2 + 65, y: cy, angle: 90 },
          { asset: 'shelf_line', x: x + w - sDim.d / 2 - 65, y: cy, angle: -90 },
          { asset: 'shelf_line', x: cx, y: y + sDim.d / 2 + 65, angle: 180 },
        ],
        room.boundary,
      );
    } else if (role === 'utility' && (room.name ?? '').includes('衣帽')) {
      const wrDim = dimensions({ id: '', asset: 'wardrobe_line', x: 0, y: 0, angle: 0, scale: 1 });
      // Place wardrobes neatly along solid walls keeping clear walking aisle between door & portal
      const placedA = tryPlace('wardrobe_line', x + wrDim.d / 2 + 60, cy, 90, room.boundary, { wallGap: 25, swingGap: 35 });
      const placedB = tryPlace('wardrobe_line', x + w - wrDim.d / 2 - 60, cy, -90, room.boundary, { wallGap: 25, swingGap: 35 });
      if (!placedA && !placedB) {
        tryPlace('wardrobe_line', cx, y + h - wrDim.d / 2 - 60, 0, room.boundary, { wallGap: 25, swingGap: 35 })
          ?? tryPlace('wardrobe_line', cx, y + wrDim.d / 2 + 60, 180, room.boundary, { wallGap: 25, swingGap: 35 })
          ?? tryPlace('cabinet_line', cx, y + h - 260, 0, room.boundary, { wallGap: 25, swingGap: 35 })
          ?? tryPlace('cabinet_line', x + w - 260, cy, -90, room.boundary, { wallGap: 25, swingGap: 35 })
          ?? tryPlace('cabinet_line', x + 260, cy, 90, room.boundary, { wallGap: 25, swingGap: 35 });
      }
      if (w >= 3000) {
        tryPlace('dresser_line', cx, y + h - 300, 0, room.boundary, { wallGap: 25, swingGap: 35 });
      }
    } else if (role === 'utility' && (room.id === 'P2' || (room.name ?? '').includes('中岛') || (room.name ?? '').includes('岛核'))) {
      // Furnish the central public island pavilion (西厨水吧 / 展示岛核) so it reads as an active focal hub, never an empty box.
      tryAny(
        [
          { asset: 'cabinet_line', x: cx, y: y + 260, angle: 180 },
          { asset: 'table_bar_line', x: cx, y: y + 290, angle: 180 },
          { asset: 'shelf_low_line', x: cx, y: y + 220, angle: 180 },
          { asset: 'console_line', x: cx, y: cy, angle: 0 },
        ],
        room.boundary,
        { wallGap: 25, swingGap: 30 },
      );
    }
  }

  return items;
}

export function assessFurniture(q: FloorPlanProposal, items: Item[]) {
  const publicIds = new Set(
    q.archetype.rooms.filter((r) => r.id === 'L' || r.role === 'dining' || r.role === 'hall').map((r) => r.id),
  );
  const publicRooms = q.plan.rooms.filter((r) => publicIds.has(r.id));
  const objects = items
    .filter((i) => publicRooms.some((r) => inside([i.x, i.y], r.boundary)))
    .map((i) => {
      const poly = footprint(i).outer,
        x = poly.map((p) => p[0]),
        y = poly.map((p) => p[1]);
      const box: WingBox = [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)];
      const kind = i.asset.startsWith('table_')
        ? 'table'
        : i.asset.startsWith('sofa_')
          ? 'sofa'
          : i.asset === 'chair_line'
            ? 'seat'
            : 'other';
      return { kind, box } as const;
    });
  const walks = traceHousehold(q, objects);
  return { objects, walks };
}

export function furnishProposal(q: FloorPlanProposal) {
  const roles = Object.fromEntries(q.archetype.rooms.map((r) => [r.id, r.role]));
  let best = furnishFloorPlan(q.plan, q.details, roles);
  function score(items: Item[]) {
    const { walks, objects } = assessFurniture(q, items);
    const seats = objects.filter((o) => o.kind === 'seat').length;
    return (
      10 * walks.filter((w) => !w.points.length).length +
      (seats < 2 ? 20 : 0) +
      (objects.some((o) => o.kind === 'sofa') ? 0 : 20) +
      Math.max(0, 4 - seats)
    );
  }
  let min = score(best);
  if (min >= 10)
    for (const [shift, lateral] of [
      [0, 0],
      [-450, 0],
      [450, 0],
      [-800, 0],
      [800, 0],
      [-650, -550],
      [350, 600],
      [0, -750],
      [0, 750],
    ]) {
      const trial = furnishFloorPlan(q.plan, q.details, roles, shift, lateral);
      const trimmed = trial.filter(
        (i) => !['club_line', 'lamp_line', 'console_line', 'tvunit_line', 'shelf_line', 'shelf_low_line'].includes(i.asset),
      );
      const hallRoom = q.plan.rooms.find((r) => r.id === 'H');
      const clearHall = hallRoom
        ? trimmed.filter((i) => !(i.asset === 'desk_line' && inside([i.x, i.y], hallRoom.boundary)))
        : trimmed;
      for (const items of [trial, trimmed, clearHall, clearHall.filter((i) => i.asset !== 'coffee_line')]) {
        const penalty = score(items) + (trial.length - items.length) * 0.05;
        if (penalty < min) {
          best = items;
          min = penalty;
        }
      }
      if (min < 1) break;
    }
  if (min >= 10) {
    for (const end of [1, -1])
      for (const offset of [0, -500, 500, -850, 850]) {
        const trial = furnishFloorPlan(q.plan, q.details, roles, 0, 0, { end, offset });
        const penalty = score(trial);
        if (penalty < min) {
          best = trial;
          min = penalty;
        }
        if (min === 0) return best;
      }
  }
  return best;
}

export function buildProposalScene(proposal: FloorPlanProposal, revision: string): SceneData {
  const items = furnishProposal(proposal);
  const focusRoom = proposal.plan.rooms.find((r) => r.id === 'L') ?? proposal.plan.rooms[0];
  return {
    id: 'ai-scene-' + revision,
    variantId: 'ai-default',
    variantName: 'AI 初始布置',
    items,
    views: [],
    lens: overview(focusRoom),
  };
}
