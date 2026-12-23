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
  const hall = plan.rooms.find((r) => r.id === 'L')!;
  return plan.connections
    .filter((c) => c.rooms.includes('L'))
    .map((c) => {
      const id = c.openingId,
        o = plan.openings.find((o) => o.id === id)!;
      const wall = plan.walls.find((w) => w.id === o.wallId)!;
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
      const corridor = onCorridorBoundary(wall, archetype.corridorBoxes ?? []);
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
        room: c.rooms.find((v) => v !== 'L') ?? 'outside',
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

// 100 mm grid in the shared public polygon only. Paths end at the public side of a door
// or a furniture approach. Never jump through a wall to reach a disconnected room.
export function traceHousehold(q: Input, objects: readonly ActivityObject[]): Walk[] {
  const hall = q.plan.rooms.find((r) => r.id === 'L')!.boundary;
  const doors = publicDoors(q);
  const {pathfindingGridMm: step, humanHalfWidthMm: radius} = realLayerConfig.modes[q.axiomPlan.constraints.accessible ? 'accessible_aging_in_place' : 'standard'];
  const cols = Math.ceil(Math.max(...hall.outer.map((p) => p[0])) / step) + 2;
  const rows = Math.ceil(Math.max(...hall.outer.map((p) => p[1])) / step) + 2;
  const grid = new Uint8Array(rows * cols);
  const point = (i: number): Point => [(i % cols) * step, Math.floor(i / cols) * step];
  const obstacles: WingBox[] = objects.map((o) => o.box);
  const counter = planCounter(q.plan, q.details);
  if (counter) obstacles.push(counter);
  for (const d of doors) if (d.leaf) obstacles.push(rect(...d.leaf));
  for (const ring of [hall.outer, ...hall.holes])
    ring.forEach(([x, y], i) => {
      const [u, v] = ring[(i + 1) % ring.length];
      obstacles.push(rect(x, y, u, v));
    });
  for (const [x, y, u, v] of obstacles) {
    const l = Math.max(0, Math.ceil((x - radius) / step)),
      r = Math.min(cols - 1, Math.floor((u + radius) / step));
    if (l > r) continue;
    for (
      let j = Math.max(0, Math.ceil((y - radius) / step));
      j <= Math.min(rows - 1, Math.floor((v + radius) / step));
      j++
    )
      grid.fill(1, j * cols + l, j * cols + r + 1);
  }
  type Target = WingBox | undefined;
  const door = (id: string): Target => {
    const d = doors.find((d) => d.room === id);
    return d && [...d.xy, ...d.xy];
  };
  function approach(box: Target) {
    if (!box) return [];
    const [x, y, u, v] = box,
      result: number[] = [];
    const margin = radius + 200;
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
        if (!grid[i] && pointInPolygon(point(i), hall)) result.push(i);
      }
    return result;
  }
  const paths: Walk[] = [];
  function route(name: string, from: Target, to: Target) {
    const queue = approach(from),
      goal = new Set(approach(to));
    const prev = new Int32Array(grid.length).fill(-1);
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
        paths.push({ name, points: points.reverse(), lengthMm: len });
        return;
      }
      for (const k of [i - 1, i + 1, i - cols, i + cols])
        if (!grid[k] && prev[k] === -1 && k % cols !== 0 && k % cols !== cols - 1) {
          prev[k] = i;
          queue.push(k);
        }
    }
    paths.push({ name, points: [], lengthMm: 0 });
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
  route('回卧', entry, door('A') ?? door('R'));
  viaKitchen('买菜', entry, true);
  viaKitchen('上菜', objects.find((o) => o.kind === 'table')?.box, false);
  route('来客如厕', objects.find((o) => o.kind === 'sofa')?.box, door('S'));
  if (door('B')) route('次卧夜行', door('B'), door('S'));
  if (door('ST')) route('上楼', entry, door('ST'));
  return paths;
}
