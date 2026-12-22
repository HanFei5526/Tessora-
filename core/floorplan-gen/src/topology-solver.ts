import type { ArchetypeRoom, AxiomMatchPlan, PlanArchetype, SpatialTopologyGraph, WingBox } from '@tessora/contracts';
import { labels } from './solver';

const snap = (v: number) => Math.round(v / 50) * 50;
const area = ([x, y, u, v]: WingBox) => (u - x) * (v - y);
type Pattern = 'paired' | 'cross' | 'wide' | 'deep';
type Axes = { master: number; wing: number; gallery: number; core: number; depth: number; width: number };
type Layout = { archetype: PlanArchetype; grossAreaM2: number; estimate: number };

function layout(seed: PlanArchetype, match: AxiomMatchPlan, graph: SpatialTopologyGraph, pattern: Pattern, axes: Axes): Layout {
  const { program: p, constraints: c } = match;
  const detached = p.buildingType === 'detached' && !p.singleStorey;
  const rooms: ArchetypeRoom[] = [];
  const narrowSouth = graph.entryFacade === 'south'
    || (graph.nodes.find(n => n.id === 'A')?.preferredFacades?.includes('north')
      && !graph.nodes.find(n => n.id === 'A')?.preferredFacades?.includes('south'));
  const openings: PlanArchetype['openings'][number][] = [{
    id: 'door-L', between: ['L', null],
    anchor: (pattern === 'wide' && graph.entryFacade === 'south')
      || (pattern === 'deep' && ['south', 'north'].includes(graph.entryFacade)) ? 'end' : 'center'
  }];
  const corridors: WingBox[] = [], living: WingBox[] = [];
  const door = (from: string, to: string, portal = false) =>
    openings.push({ id: (portal ? 'portal-' : 'door-') + from + to, between: [from, to] });
  function room(id: string, box: WingBox, from = 'L', portal = false) {
    const [role, name] = labels[id];
    rooms.push({ id, role, name, boxes: [box] });
    door(from, id, portal);
  }
  function kitchen(box: WingBox) {
    if (c.kitchen === 'open') living.push(box);
    else { room('K', box); door('K', 'L'); }
  }
  const { master: m, wing: b, gallery: g, core: k, depth: h, width: w } = axes;
  const bath = p.bathrooms > 1;
  const study = c.study;
  const secondaries = [...['B', 'C', 'F'].slice(0, p.bedrooms - 1), ...(study ? ['W'] : [])];
  const minDoor = c.accessible ? 2000 : 1900;
  if (pattern === 'cross' || pattern === 'paired') {
    // A south-facing suite and optional bedroom bays below the common gallery.
    // Northern agents share a single depth. K returns to the gallery and dining.
    const south = m + k;
    room('A', [0, 0, m, h]);
    const d = k <= 2000 ? 2500 : k < 2200 ? 2250 : 2200;
    if (bath) room('D', [m, 0, south, d], 'A');
    room('R', [m, bath ? d : 0, south, h], 'A', true);
    const top = h + g + b;
    const paired = pattern === 'paired';
    const northCount = paired ? secondaries.length : Math.ceil(secondaries.length / 2);
    const bay = Math.max(3100, snap(b * 0.96));
    let x = south;
    if (paired && detached) {
      room('ST', [x, 0, x + 2050, h], 'L', true);
      x += 2050;
    }
    for (const id of secondaries.slice(northCount)) {
      room(id, [x, 0, x + bay, h]);
      x += bay;
    }
    if (p.bathrooms === 3) {
      room('T', [x, 0, x + minDoor, h]);
      x += minDoor;
    }
    let north = 0;
    const addNorth = (id: string, width: number) => {
      room(id, [north, h + g, north + width, top], 'L', id === 'ST');
      north += width;
    };
    for (const id of secondaries.slice(0, northCount)) addNorth(id, bay);
    if (detached && !paired) addNorth('ST', 2100);
    addNorth('S', Math.max(minDoor, x - north - 2050));
    const end = Math.max(north + (paired ? minDoor : k), x);
    kitchen([north, h + g, end, top]);
    corridors.push([0, h, end, h + g]);
    living.unshift([x, 0, w, h], [end, h, w, top]);
  } else if (pattern === 'wide') {
    // Rotate the service strip only. A stays south, with a private dressing lobby above it.
    const top = h + g;
    rooms.push({ id: 'A', role: 'bedroom', name: '主卧', boxes: [[0, 0, m, h]] });
    if (bath) room('D', [0, h, k, top], 'A');
    room('R', [bath ? k : 0, h, m, top]);
    door('A', 'R', true);
    let x = m;
    for (const id of secondaries) {
      room(id, [x, 0, x + b, h]);
      x += b;
    }
    room('S', [x, 0, x + minDoor, h]);
    x += minDoor;
    if (detached) {
      room('ST', [x, 0, x + 2100, h], 'L', true);
      x += 2100;
    }
    corridors.push([m, h, x, top]);
    living.unshift([x, 0, w, h], [x, h, w - k, top]);
    kitchen([w - k, h, w, top]);
  } else {
    // Narrow-deep Machiya + Louis Kahn Servant-Spine architecture (4 flush bands, zero side tunnel!):
    // - Band 1 (Entry Front): Full-width sunlit Living & Dining Hall (L) — ZERO bedroom door near entry!
    // - Band 2 (Middle Service Core): Longitudinal Double-Flight Staircase (ST, West) + Open Hall Spine + Dual-Door Kitchen (K, East)
    // - Band 3 (Mid-Private Buffer): Secondary Bedroom (B, West) + Straight Corridor (G) + Guest Bath (S, East, aligned on Kitchen plumbing spine!) + Cross-Gallery (G, East window)
    // - Band 4 (Quiet Rear): Unified Pure-Rectangle Master Suite (Master A + Windowed Closet Vestibule R + En-Suite Bath D on the same East plumbing spine!)
    // When entering from North/East/West, reflect vertically so Master Suite enjoys South sunlight while Entry/Living faces North/East/West!
    const bW = 3100;
    const stW = 2100;
    const mW = w - k;
    const dayD = h;
    const svcD = axes.wing;
    const sD = Math.max(minDoor + 150, 2050);
    const bedD = Math.max(3200, sD + g);
    const rD = c.accessible ? 1750 : 1700;
    const dD = k < 2200 ? 2300 : 2250;
    const suiteD = bath ? rD + dD : Math.max(3650, snap(14.5e6 / Math.max(3600, mW - 160) + 160));
    const y1 = dayD;
    const y2 = y1 + svcD;
    const y3 = y2 + bedD;
    const top = y3 + suiteD;
    // Band 1 & Band 2
    living.unshift([0, 0, w, y1], [stW, y1, mW, y2]);
    room('ST', [0, y1, stW, y2], 'L', true);
    kitchen([mW, y1, w, y2]);
    // Band 3 (B West, S East-Lower aligned with K, G stem + bright East-windowed cross-gallery)
    room('B', [0, y2, bW, y3]);
    room('S', [mW, y2, w, y2 + sD]);
    corridors.push([bW, y2, mW, y2 + sD], [bW, y2 + sD, w, y3]);
    // Band 4 (Unified Pure-Rectangle Master Suite: G → R dressing vestibule → 1200mm portal → A; D opens strictly inside A)
    rooms.push({ id: 'A', role: 'bedroom', name: '主卧', boxes: [[0, y3, mW, top]] });
    room('R', [mW, y3, w, bath ? y3 + rD : top]);
    door('R', 'A', true);
    if (bath) room('D', [mW, y3 + rD, w, top], 'A');
    // For North/East/West entry, reflect vertically so Master Suite stays South and Living/Dining opens to North/East/West!
    if (!narrowSouth) {
      const flipY = ([x, y, u, v]: WingBox): WingBox => [x, top - v, u, top - y];
      for (let i = 0; i < rooms.length; i++) rooms[i] = { ...rooms[i], boxes: rooms[i].boxes.map(flipY) };
      for (let i = 0; i < living.length; i++) living[i] = flipY(living[i]);
      for (let i = 0; i < corridors.length; i++) corridors[i] = flipY(corridors[i]);
    }
  }
  living.push(...corridors);
  rooms.unshift({ id: 'L', role: 'living', name: c.kitchen === 'open' ? '客餐厨厅' : '客餐厅', boxes: living });
  const mirror = graph.entryFacade === 'west' && pattern !== 'deep';
  const reflect = ([x, y, u, v]: WingBox): WingBox => [w - u, y, w - x, v];
  const strategyText = pattern === 'deep'
    ? (narrowSouth
      ? '南向满面宽阳光客餐厅入户（公私梯度分明），中段西侧纵向双跑楼梯与东侧一字给排水服务厚墙（双口厨房360°环路+客卫），经明窗短廊进入北侧安静双面采光纯矩形主卧套间。'
      : '北向满面宽客餐厅入户，中段西侧纵向双跑楼梯与东侧一字服务厚墙（双口厨房360°环路+客卫），经明窗短廊进入南向纯矩形主卧套间。')
    : '南向主卧套间与次卧经开放走廊分流，' + (detached ? '楼梯与卫浴沿服务带布置，' : '') +
      (c.kitchen === 'open' ? '餐厨向起居区敞开。' : '厨房双门连接备餐与归家动线。');
  const archetype: PlanArchetype = {
    ...seed, entryFacade: graph.entryFacade,
    strategy: strategyText,
    rooms: mirror ? rooms.map(r => ({ ...r, boxes: r.boxes.map(reflect) })) : rooms,
    corridorBoxes: mirror ? corridors.map(reflect) : corridors, gardens: [], openings,
  };
  const boxes = rooms.flatMap(r => r.boxes);
  const grossAreaM2 = boxes.reduce((n, box) => n + area(box), 0) / 1e6;
  // Estimate wall deductions once per room, without charging open seams.
  const perimeter = rooms.slice(1).reduce((n, { boxes: [[x, y, u, v]] }) => n + 2 * (u - x + v - y), 0);
  const estimate = grossAreaM2 - (perimeter * 0.062 + (w + grossAreaM2 * 1e6 / w) * 0.2) / 1000;
  return { archetype, grossAreaM2, estimate };
}

function energy(candidate: Layout, graph: SpatialTopologyGraph, target: number, ratio: number) {
  const { archetype: a, estimate, grossAreaM2 } = candidate;
  const boxes = a.rooms.flatMap(r => r.boxes);
  if (boxes.some(([x, y, u, v]) => u <= x || v <= y)) return Infinity;
  const width = Math.max(...boxes.map(b => b[2])), height = Math.max(...boxes.map(b => b[3]));
  if (Math.abs(width * height / 1e6 - grossAreaM2) > 1e-5) return Infinity;
  let cost = Math.abs(estimate - target) * 5 + 12 * Math.abs(Math.log(width / height / ratio));
  const agents = new Map<string, readonly WingBox[]>();
  const gallery = graph.nodes.find(n => n.role === 'hall');
  if (gallery) agents.set(gallery.id, a.corridorBoxes!);
  const groups = new Map<string, WingBox[]>();
  const used = new Set<string>();
  for (const r of a.rooms) {
    const n = graph.nodes.find(v => v.id === r.id && v.role === r.role)
      ?? graph.nodes.find(v => !used.has(v.id) && v.role === r.role);
    if (!n) continue;
    used.add(n.id);
    agents.set(n.id, r.boxes);
    if (n.group) {
      if (!groups.has(n.group)) groups.set(n.group, []);
      groups.get(n.group)!.push(...r.boxes);
    }
    const [x, y, u, v] = r.boxes[0];
    const w = u - x - 160, h = v - y - 160;
    if (w <= 0 || h <= 0) return Infinity;
    const net = (w + (r.id === 'D' && x > 0 && u < width ? 40 : 0)) * h / 1e6;
    if (r.role === 'bedroom' && r.id !== 'A' && (w < 2900 || h < 3000 || Math.max(w / h, h / w) > 1.5)) return Infinity;
    if (r.id === 'A' && (net < (target < 90 ? 12.5 : 14) || Math.max(w / h, h / w) > 1.45)) return Infinity;
    if (r.id === 'D' && (net < 4.2 || net > 7)) return Infinity;
    if (r.id === 'L' && w < (target < 85 ? 3400 : 4000)
      && !r.boxes.some(([l, b, s, t]) => Math.min(s - l, t - b) >= 4200)) return Infinity;
    cost += Math.abs(Math.log(net / n.targetAreaM2)) + 5 * Math.max(0, Math.max(w / h, h / w) - (n.aspectMax ?? 2.6));
    if (n.preferredFacades?.length && !n.preferredFacades.some(f => ({ north: v === height, south: y === 0, east: u === width, west: x === 0 })[f])) cost += 5;
  }
  // Penalize gaps inside each macro agent's bounding rectangle. Public and
  // bedroom wings may be split by the open gallery, so allow them more slack.
  for (const [group, cells] of groups) {
    const x = Math.min(...cells.map(b => b[0])), y = Math.min(...cells.map(b => b[1]));
    const u = Math.max(...cells.map(b => b[2])), v = Math.max(...cells.map(b => b[3]));
    const fill = cells.reduce((sum, b) => sum + area(b), 0) / ((u - x) * (v - y));
    cost += (1 - fill) * (group === 'service-core' || group === 'master-suite' ? 2 : 0.5);
  }
  for (const e of graph.edges) {
    const from = agents.get(e.from), to = agents.get(e.to);
    if (!from || !to) continue;
    const gap = Math.min(...from.flatMap(([x, y, u, v]) => to.map(([l, b, s, t]) =>
      Math.max(0, l - u, x - s) + Math.max(0, b - v, y - t))));
    cost += gap / 1000 * (e.weight ?? 1);
  }
  return cost;
}

// Coordinate descent on shared cuts moves all incident room agents together.
// Keep alternative local optima for the exact polygon, door and daylight audit.
export function solveTopologyGrid(seed: PlanArchetype, match: AxiomMatchPlan, graph: SpatialTopologyGraph): Layout[] {
  const { program: p, constraints: c } = match;
  if (seed.affinity.includes('courtyard')) return [];
  const ratio = p.footprintM ? p.footprintM.widthM / p.footprintM.depthM : 1.15;
  const patterns: Pattern[] = ['cross'];
  if (p.bedrooms + Number(c.study) === 3 && p.bathrooms <= 2) patterns.push('paired');
  if (p.bathrooms <= 2 && ratio > 1.45) patterns.unshift('wide');
  if (p.buildingType === 'detached' && !p.singleStorey && p.bedrooms === 2 && !c.study && p.bathrooms <= 2 && ratio < 0.8) patterns.unshift('deep');
  const candidates = new Map<string, { cost: number; candidate: Layout }>();
  for (const pattern of patterns) for (const shift of [0, 150, -100]) {
    const paired = pattern === 'paired';
    const cross = pattern === 'cross' || paired, deep = pattern === 'deep';
    const core = pattern === 'wide' ? 2550 : deep ? 2200 : paired ? 2150 : 2200;
    const depth = deep ? 4500 : paired && p.areaM2 < 100 ? 4100 : 4200;
    const gallery = cross || deep ? (c.accessible ? 1650 : paired && p.areaM2 <= 92 ? 1100 : 1150) : 1950;
    const desiredHeight = snap(Math.sqrt(p.areaM2 * 1.1e6 / ratio));
    const wing = deep ? 3150 : cross && shift !== 0
      ? Math.max(3200, Math.min(4050, desiredHeight - depth - gallery + (shift === 150 ? 0 : -300))) : 3200;
    const deepMinW = 3100 + gallery + core;
    const width = deep ? Math.max(deepMinW, snap(p.areaM2 * 1.09e6 / 15100)) : snap(p.areaM2 * 1.105e6 / (depth + gallery + (cross ? wing : 0)));
    let axes: Axes = { master: (deep ? width - core : paired ? 3800 : cross ? 3750 : 4300) + (deep ? 0 : shift), wing, gallery, core, depth: deep ? depth + shift : depth, width };
    const limits: Record<keyof Axes, [number, number]> = {
      master: deep ? [3950, 4800] : cross ? [3550, 4750] : [4250, 4800], wing: deep ? [3050, 3650] : [3200, 4100],
      gallery: cross || deep ? [c.accessible ? 1650 : paired && p.areaM2 <= 92 ? 1100 : 1150, 1750] : [1950, 2200],
      core: deep ? [2150, 2350] : [2150, 2550], depth: deep ? [4250, 6600] : cross ? [4050, 4700] : [3450, 4450], width: deep ? [deepMinW, 7300] : [8500, 23000],
    };
    // Seed a feasible day bay even when the requested aspect is extreme.
    if (cross) {
      const count = p.bedrooms - 1 + Number(c.study);
      const bay = Math.max(3100, snap(wing * 0.96));
      axes.width = Math.max(width, axes.master + core + (paired ? (p.buildingType === 'detached' && !p.singleStorey ? 2050 : 0) : Math.floor(count / 2) * bay) + (p.bathrooms === 3 ? 1900 : 0) + 4200,
        paired ? 11600 : Math.ceil(count / 2) * bay + (p.buildingType === 'detached' && !p.singleStorey ? 2100 : 0) + 1900 + core + 1550);
    }
    const secondaryCount = p.bedrooms - 1 + Number(c.study);
    const serviceSpan = (c.accessible ? 2000 : 1900) + (p.buildingType === 'detached' && !p.singleStorey ? 2100 : 0);
    if (pattern === 'wide') axes.width = Math.max(width, axes.master + secondaryCount * wing + serviceSpan + 4200);
    const score = (x: Axes) => {
      const candidate = layout(seed, match, graph, pattern, x);
      const [, entry] = candidate.archetype.rooms[0].boxes;
      if (cross && entry[2] - entry[0] < (graph.entryFacade === 'north' ? 1450 : 1300)) return Infinity;
      if (deep && (x.width - x.core - 3100 < x.gallery || x.width - x.core < 3950)) return Infinity;
      if (pattern === 'wide') {
        const dayWidth = x.width - x.master - secondaryCount * x.wing - serviceSpan;
        const passageArea = (x.width - x.core - x.master - 120) * (x.gallery - 160);
        if (passageArea >= (dayWidth - 160) * (x.depth - 160) || x.depth < 4200 || dayWidth < 4200) return Infinity;
      }
      const cost = energy(candidate, graph, p.areaM2, ratio);
      if (Number.isFinite(cost) && Math.abs(candidate.estimate / p.areaM2 - 1) < 0.085)
        candidates.set(pattern + JSON.stringify(x), { candidate, cost });
      return cost;
    };
    let cost = score(axes);
    for (const step of [500, 250, 100, 50]) {
      for (let round = 0; round < 5; round++) {
        let next = axes;
        for (const key of Object.keys(axes) as (keyof Axes)[]) for (const delta of [-step, step]) {
          const value = axes[key] + delta;
          if (value < limits[key][0] || value > limits[key][1]) continue;
          const trial = { ...axes, [key]: value };
          // Keep total floor area near its target as a transverse axis moves.
          if (cross && ['gallery', 'wing', 'depth'].includes(key))
            trial.width = snap(axes.width * (axes.depth + axes.gallery + axes.wing) / (trial.depth + trial.gallery + trial.wing));
          const valueCost = score(trial);
          if (valueCost < cost) { cost = valueCost; next = trial; }
        }
        if (next === axes) break;
        axes = next;
      }
    }
  }
  if (p.footprintMode === 'fit' && p.footprintM && patterns.includes('paired')) {
    // Explore a compact paired wing directly in the available envelope. Scaling a free
    // solution often shrinks the common wall of the kitchen or the bathroom below door size.
    const width=Math.floor((p.footprintM.widthM*1000-200)/50)*50;
    const height=Math.floor((p.footprintM.depthM*1000-200)/50)*50;
    const gallery=c.accessible?1650:1150;
    const compact:Layout[]=[];
    for(const wing of [3200,3300,3400]) {
      const depth=height-gallery-wing;
      if(depth<4000 || width<11600) continue;
      for(const master of [3550,3650,3750]){
        const candidate=layout(seed,match,graph,'paired',{width,depth,master,wing,gallery,core:2000});
        if(candidate.archetype.rooms.every(r=>r.boxes.every(([x,y,u,v])=>x<u&&y<v)))compact.push(candidate);
      }
    }
    if(compact.length)return compact;
  }
  return [...candidates.values()].sort((a, b) => a.cost - b.cost).slice(0, 20).map(v => v.candidate);
}
