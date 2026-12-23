import { realLayerConfig } from './knowledge-runtime.mjs';
import type { FloorPlanProposal, Point, WingBox } from '@tessora/contracts';
import { planBath, planCounter } from './equipment';
import { onCorridorBoundary, sweep } from './compiler';
import { pointInPolygon } from '@tessora/spatial';

type Input = Pick<FloorPlanProposal, 'plan' | 'details' | 'archetype' | 'metrics' | 'axiomPlan' | 'courtyards'>;

// References are user-supplied thumbnails, grouped by spatial idea. They are not measured buildings.
export const residentialLessons = [
  ['1', '细分房间靠一侧，外缘留给共享活动'],
  ['2', '让走廊有尽端，房门侧向分流'],
  ['3', '区分看景的窗与通向生活庭院的门'],
  ['4、5', '允许绕服务核心分流，避免穿过操作区'],
  ['6', '先安排餐厨工作与落座，再留边缘通道'],
  ['7', '在门厅分开回卧和来客路线'],
  ['8', '从室外到入口逐步过渡，避免直视床位'],
  ['9', '沿大厅边缘通行，保持活动中心完整'],
] as const;

function publicDoors({ plan, details, archetype }: Input) {
  const publicIds = new Set(
    archetype.rooms.filter((r) => r.id === 'L' || r.role === 'dining' || r.role === 'hall').map((r) => r.id),
  );
  const publicRooms = plan.rooms.filter((r) => publicIds.has(r.id));
  return plan.connections
    .filter((c) => {
      const [a, b] = c.rooms;
      const inA = a !== null && publicIds.has(a);
      const inB = b !== null && publicIds.has(b);
      return (inA || inB) && !(inA && inB);
    })
    .map((c) => {
      const id = c.openingId,
        o = plan.openings.find((o) => o.id === id)!;
      const wall = plan.walls.find((w) => w.id === o.wallId)!;
      const hostPubId = c.rooms.find((v) => v !== null && publicIds.has(v)) ?? 'L';
      const hall = publicRooms.find((r) => r.id === hostPubId)!;
      const [[x, y], [u]] = wall.axis,
        [l, r] = o.spanMm,
        mid = (l + r) / 2;
      const vertical = x === u,
        xy: Point = vertical ? [x, y + mid] : [x + mid, y];
      const d = details[id],
        sector = sweep(wall, mid, (r - l) / 2, !!d.flip, !!d.reverse);
      const tip: Point = vertical
        ? [sector.hx + (d.flip ? 1 : -1) * sector.radius, sector.hy]
        : [sector.hx, sector.hy + (d.flip ? -1 : 1) * sector.radius];
      const opensIn = !id.startsWith('portal-') && pointInPolygon(tip, hall.boundary);
      const corridor = hostPubId === 'H' || (hostPubId === 'L' && onCorridorBoundary(wall, archetype.corridorBoxes ?? []));
      let gap = Infinity;
      if (opensIn && corridor) {
        const ring = hall.boundary.outer;
        const axis = vertical ? 0 : 1,
          cross = 1 - axis;
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i],
            b = ring[(i + 1) % ring.length];
          if (
            a[axis] !== b[axis] ||
            tip[cross] < Math.min(a[cross], b[cross]) ||
            tip[cross] > Math.max(a[cross], b[cross])
          )
            continue;
          if ((a[axis] - tip[axis]) * (tip[axis] - xy[axis]) >= 0) gap = Math.min(gap, Math.abs(a[axis] - tip[axis]));
        }
      }
      return {
        id,
        room: c.rooms.find((v) => v === null || !publicIds.has(v)) ?? 'outside',
        xy,
        vertical,
        gap,
        clear: r - l - 2 * (d.frame ?? 45),
        leaf: opensIn ? ([sector.hx, sector.hy, ...tip] as const) : undefined,
      };
    });
}

export function reviewResidence(q: Input) {
  const {
    plan,
    details,
    metrics,
    axiomPlan: { constraints: c },
  } = q;
  const mode = realLayerConfig.modes[c.accessible ? 'accessible_aging_in_place' : 'standard'];
  const doors = publicDoors(q),
    warnings: string[] = [],
    observations: string[] = [];
  let penalty = 0;
  const caution = (message: string, value: number) => {
    warnings.push(message);
    penalty += value;
  };
  const baths = metrics.rooms
    .filter((r) => r.role === 'bathroom')
    .map((r) => ({
      room: r,
      layout: planBath(
        plan,
        details,
        plan.rooms.find((v) => v.id === r.id)!,
      ),
    }));
  if (!baths.some((b) => b.layout?.shower && b.room.areaM2 >= 2.5))
    caution('未验证完整三件卫浴及其面积，需调整门位或隔墙。', 5);
  for (const b of baths) if (!b.layout) caution(b.room.id + ' 未排入坐便器和台盆。', 3);
  const counter = planCounter(plan, details);
  if (!counter) caution('未找到避开门扇的连续餐厨工作面。', 3);
  const kitchen = metrics.rooms.find((r) => r.role === 'kitchen');
  if (kitchen && kitchen.areaM2 < 3.5) caution('独立厨房使用面积低于 3.5 ㎡，需复核。', 5);
  if (kitchen && counter) {
    const span = counter[2] - counter[0] > counter[3] - counter[1] ? kitchen.depthMm : kitchen.widthMm;
    const aisle = Math.round(span - mode.kitchen.counterDepthMm);
    if (aisle < mode.kitchen.singleRowAisleClearMinMm) caution('厨房台面前约余 ' + aisle + ' mm，复核开柜与两人交会，宜加宽或调整操作面。', 1);
  }
  for (const d of doors) {
    if (d.gap < (c.accessible ? mode.circulation.corridorClearWidthMinMm : 900))
      caution(
        (d.room === 'outside' ? '入户' : plan.rooms.find((r) => r.id === d.room)?.name) +
          '门开启时通道局部余宽约 ' +
          Math.round(d.gap) +
          ' mm。',
        4,
      );
    const limit = d.room === 'outside' ? mode.circulation.entryDoorClearWidthMinMm :
      d.room === 'S' ? mode.circulation.bathDoorClearWidthMinMm : mode.circulation.bedroomDoorClearWidthMinMm;
    if (d.clear < limit)
      caution(d.id + ' 扣框后宽度不足，需复核实际通行净宽。', 2);
  }
  const name = (id: string) => plan.rooms.find((r) => r.id === id)?.name ?? id;
  const bath = doors.find((d) => d.room === 'S');
  if (bath)
    for (const d of doors.filter((d) => ['A', 'B', 'C', 'F', 'R', 'K'].includes(d.room))) {
      const distance = Math.hypot(d.xy[0] - bath.xy[0], d.xy[1] - bath.xy[1]);
      if (
        d.vertical === bath.vertical &&
        Math.abs(d.xy[d.vertical ? 1 : 0] - bath.xy[d.vertical ? 1 : 0]) < 500 &&
        distance < 2400
      )
        caution(name(d.room) + ' 与客卫门轴接近，复核对视与交会。', 0.45);
      if (d.room === 'B') penalty += Math.max(0, distance - 2500) * (c.accessible ? 0.0003 : 0.00006);
    }
  const shared = (a: string, b: string) => {
    const ids = plan.rooms.find((r) => r.id === a)?.wallBoundary?.wallIds;
    return !!plan.rooms.find((r) => r.id === b)?.wallBoundary?.wallIds.some((id) => ids?.includes(id));
  };
  if (shared('K', 'S')) observations.push('厨卫共墙，分别进入，管井位置待核。');
  if (shared('B', 'ST') || shared('A', 'ST')) caution('楼梯与卧室共墙，复核床头及隔声。', 0.12);
  if (q.courtyards.length) {
    const isInteriorAtriumOnly = q.courtyards.every((g) => g.name === '天井景观');
    if (isInteriorAtriumOnly) {
      observations.push('中心天井景观居中采光，客厅、餐厅与书房阅览廊沿环线共享对景。');
    } else {
      const door = doors.find((d) => d.room === 'outside')!;
      const reaches = q.courtyards.some((g) =>
        g.boundary.outer.some(([x, y], i) => {
          const [u, v] = g.boundary.outer[(i + 1) % g.boundary.outer.length];
          return (door.xy[0] - x) * (door.xy[0] - u) <= 0 && (door.xy[1] - y) * (door.xy[1] - v) <= 0;
        }),
      );
      if (!reaches) caution('未识别直接入院门。若需要户外用餐，请复核通路。', 0.25);
      else observations.push('入户经过院边，核对访客路径和卧室视线。');
    }
  }
  const lessons = [
    q.courtyards.length ? 2 : c.kitchen === 'open' ? 0 : 3,
    c.accessible ? 1 : c.hosting ? 5 : c.study ? 7 : 4,
  ];
  return { warnings, observations, penalty, counter, baths, lessons: lessons.map((i) => residentialLessons[i]) };
}

export interface ActivityObject {
  kind: 'table' | 'seat' | 'sofa' | 'other';
  box: WingBox;
}
export interface Walk {
  name: string;
  points: Point[];
  lengthMm: number;
}
const rect = (x: number, y: number, u: number, v: number): WingBox => [
  Math.min(x, u),
  Math.min(y, v),
  Math.max(x, u),
  Math.max(y, v),
];

// 100 mm grid across the open public zone (L + any open ring hall H joined by open portals).
// Paths end at the public side of a door or a furniture approach. Never jump through a solid wall.
export function traceHousehold(q: Input & { spatialConcept?: FloorPlanProposal['spatialConcept'] }, objects: readonly ActivityObject[]): Walk[] {
  const publicIds = new Set(
    q.archetype.rooms.filter((r) => r.id === 'L' || r.role === 'dining' || r.role === 'hall').map((r) => r.id),
  );
  const publicPolys = q.plan.rooms.filter((r) => publicIds.has(r.id));
  const hall = q.plan.rooms.find((r) => r.id === 'L')!.boundary;
  const diningRoom = q.plan.rooms.find((r) => r.id === 'M')?.boundary;
  const ringHall = q.plan.rooms.find((r) => r.id === 'H')?.boundary;
  const doors = publicDoors(q);
  const { pathfindingGridMm: step, humanHalfWidthMm: radius } =
    realLayerConfig.modes[q.axiomPlan.constraints.accessible ? 'accessible_aging_in_place' : 'standard'];
  const allPts = publicPolys.flatMap((r) => r.boundary.outer);
  const cols = Math.ceil(Math.max(...allPts.map((p) => p[0])) / step) + 2;
  const rows = Math.ceil(Math.max(...allPts.map((p) => p[1])) / step) + 2;
  const grid = new Uint8Array(rows * cols);
  const point = (i: number): Point => [(i % cols) * step, Math.floor(i / cols) * step];

  // Identify open portals bridging L <-> H so the grid walks cleanly through those open passages.
  const openPortals = q.plan.connections
    .filter((c) => c.openingId.startsWith('portal-') && c.rooms[0] && c.rooms[1] && publicIds.has(c.rooms[0]) && publicIds.has(c.rooms[1]))
    .map((c) => {
      const o = q.plan.openings.find((v) => v.id === c.openingId)!;
      const w = q.plan.walls.find((v) => v.id === o.wallId)!;
      const [[x, y], [u]] = w.axis;
      const vertical = x === u;
      const [l, r] = o.spanMm;
      const pad = 40;
      const box: WingBox = vertical
        ? [x - w.thickness / 2 - pad, y + l + pad, x + w.thickness / 2 + pad, y + r - pad]
        : [x + l + pad, y - w.thickness / 2 - pad, x + r - pad, y + w.thickness / 2 + pad];
      const mid: Point = vertical ? [x, y + (l + r) / 2] : [x + (l + r) / 2, y];
      return { id: c.openingId, rooms: c.rooms as readonly [string, string], box, mid, vertical };
    });

  const inPublic = (pt: Point, restrict?: typeof hall) => {
    if (restrict) return pointInPolygon(pt, restrict);
    if (publicPolys.some((r) => pointInPolygon(pt, r.boundary))) return true;
    return openPortals.some(({ box: [x, y, u, v] }) => pt[0] >= x && pt[0] <= u && pt[1] >= y && pt[1] <= v);
  };

  const obstacles: WingBox[] = objects.map((o) => o.box);
  const counter = planCounter(q.plan, q.details);
  if (counter) obstacles.push(counter);
  for (const d of doors) if (d.leaf) obstacles.push(rect(...d.leaf));
  for (const poly of publicPolys) {
    for (const ring of [poly.boundary.outer, ...poly.boundary.holes]) {
      ring.forEach(([x, y], i) => {
        const [u, v] = ring[(i + 1) % ring.length];
        obstacles.push(rect(x, y, u, v));
      });
    }
  }
  const fillObs = (g: Uint8Array, list: readonly WingBox[]) => {
    for (const [x, y, u, v] of list) {
      const l = Math.max(0, Math.ceil((x - radius) / step)),
        r = Math.min(cols - 1, Math.floor((u + radius) / step));
      if (l > r) continue;
      for (
        let j = Math.max(0, Math.ceil((y - radius) / step));
        j <= Math.min(rows - 1, Math.floor((v + radius) / step));
        j++
      )
        g.fill(1, j * cols + l, j * cols + r + 1);
    }
  };
  fillObs(grid, obstacles);
  // Carve open L <-> H portal passages cleanly through the shared wall band so residents pass unobstructed.
  for (const { box: [x, y, u, v], vertical } of openPortals) {
    const clearX0 = vertical ? x - radius - step : x + radius - 60;
    const clearX1 = vertical ? u + radius + step : u - radius + 60;
    const clearY0 = vertical ? y + radius - 60 : y - radius - step;
    const clearY1 = vertical ? v - radius + 60 : v + radius + step;
    const l = Math.max(0, Math.floor(clearX0 / step));
    const r = Math.min(cols - 1, Math.ceil(clearX1 / step));
    const b = Math.max(0, Math.floor(clearY0 / step));
    const t = Math.min(rows - 1, Math.ceil(clearY1 / step));
    if (l <= r && b <= t) {
      for (let j = b; j <= t; j++) grid.fill(0, j * cols + l, j * cols + r + 1);
    }
  }

  type Target = WingBox | undefined;
  const door = (id: string): Target => {
    const d = doors.find((d) => d.room === id);
    return d && [...d.xy, ...d.xy];
  };
  function approach(box: Target, restrict?: typeof hall, g = grid) {
    if (!box) return [];
    const [x, y, u, v] = box,
      result: number[] = [];
    const margin = radius + 240;
    for (
      let j = Math.max(0, Math.ceil((y - margin) / step));
      j <= Math.min(rows - 1, Math.floor((v + margin) / step));
      j++
    )
      for (
        let k = Math.max(0, Math.ceil((x - margin) / step));
        k <= Math.min(cols - 1, Math.floor((u + margin) / step));
        k++
      ) {
        const i = j * cols + k;
        if (!g[i] && inPublic(point(i), restrict)) result.push(i);
      }
    return result;
  }
  function bfs(from: Target, to: Target, restrict?: typeof hall, g = grid): { points: Point[]; lengthMm: number } {
    const queue = approach(from, restrict, g),
      goal = new Set(approach(to, restrict, g));
    const prev = new Int32Array(g.length).fill(-1);
    for (const i of queue) prev[i] = i;
    for (let n = 0; n < queue.length; n++) {
      const i = queue[n];
      if (goal.has(i)) {
        const points: Point[] = [point(i)];
        let len = 0;
        for (let a = i; prev[a] !== a; a = prev[a]) {
          len += step;
          if (prev[prev[a]] - prev[a] !== prev[a] - a) points.push(point(prev[a]));
        }
        return { points: points.reverse(), lengthMm: len };
      }
      for (const k of [i - 1, i + 1, i - cols, i + cols])
        if (
          k >= 0 &&
          k < g.length &&
          !g[k] &&
          prev[k] === -1 &&
          k % cols !== 0 &&
          k % cols !== cols - 1 &&
          (!restrict || inPublic(point(k), restrict))
        ) {
          prev[k] = i;
          queue.push(k);
        }
    }
    return { points: [], lengthMm: 0 };
  }

  const paths: Walk[] = [];
  function route(name: string, from: Target, to: Target) {
    const res = bfs(from, to);
    paths.push({ name, ...res });
  }
  const entry = door('outside');
  const kitchens = doors.filter((d) => d.room === 'K').map((d) => [...d.xy, ...d.xy] as WingBox);
  const choices = kitchens.length ? kitchens : [counter];
  const viaKitchen = (name: string, other: Target, inbound: boolean) => {
    const options = choices.map((cook) => {
      route(name, inbound ? other : cook, inbound ? cook : other);
      return paths.pop()!;
    });
    paths.push(
      options.sort((a, b) => Number(!a.points.length) - Number(!b.points.length) || a.lengthMm - b.lengthMm)[0],
    );
  };

  // Signature architectural choreography path (true 360° closed ring loop connecting Living L → Dining M → Reading Gallery H → L!)
  if (ringHall && diningRoom && openPortals.length >= 3) {
    const portalBetween = (a: string, b: string) =>
      openPortals.find((p) => p.rooms.includes(a) && p.rooms.includes(b));
    const pLM = portalBetween('L', 'M');
    const pMH = portalBetween('M', 'H');
    const pHL = portalBetween('H', 'L');
    if (pLM && pMH && pHL) {
      const portalPad = (mid: Point): WingBox => [mid[0] - 200, mid[1] - 200, mid[0] + 200, mid[1] + 200];
      const legL = bfs(portalPad(pHL.mid), portalPad(pLM.mid), hall);
      const legM = bfs(portalPad(pLM.mid), portalPad(pMH.mid), diningRoom);
      const legH = bfs(portalPad(pMH.mid), portalPad(pHL.mid), ringHall);
      if (legL.points.length && legM.points.length && legH.points.length) {
        const closed = [...legL.points, ...legM.points, ...legH.points, legL.points[0]];
        paths.push({
          name: '环形洄游',
          points: closed,
          lengthMm: legL.lengthMm + legM.lengthMm + legH.lengthMm,
        });
      }
    }
  } else if (ringHall && openPortals.length >= 2) {
    const p0: WingBox = [...openPortals[0].mid, ...openPortals[0].mid];
    const p1: WingBox = [...openPortals[1].mid, ...openPortals[1].mid];
    const portalPad = (box: WingBox): WingBox => [box[0] - 180, box[1] - 180, box[2] + 180, box[3] + 180];
    const legL = bfs(portalPad(p0), portalPad(p1), hall);
    const legH = bfs(portalPad(p1), portalPad(p0), ringHall);
    if (legL.points.length && legH.points.length) {
      const closed = [...legL.points, ...legH.points, legL.points[0]];
      paths.push({ name: '环形洄游', points: closed, lengthMm: legL.lengthMm + legH.lengthMm });
    }
  } else if (q.spatialConcept === 'z-meander') {
    const sofa = objects.find((o) => o.kind === 'sofa')?.box;
    const leg1 = bfs(entry, sofa);
    const leg2 = bfs(sofa, door('R') ?? door('A') ?? door('B'));
    if (leg1.points.length && leg2.points.length) {
      paths.push({
        name: 'Z型漫游',
        points: [...leg1.points, ...leg2.points.slice(1)],
        lengthMm: leg1.lengthMm + leg2.lengthMm,
      });
    }
  }

  route('回卧', entry, door('A') ?? door('R'));
  viaKitchen('买菜', entry, true);
  viaKitchen('上菜', objects.find((o) => o.kind === 'table')?.box, false);
  route('来客如厕', objects.find((o) => o.kind === 'sofa')?.box, door('S'));
  if (door('B')) route('次卧夜行', door('B'), door('S'));
  if (door('ST')) route('上楼', entry, door('ST'));
  return paths;
}
