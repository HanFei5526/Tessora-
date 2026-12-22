import type {
  ArchetypeRoom,
  AxiomMatchPlan,
  PlanArchetype,
  Polygon,
  SpatialGrid,
  SpatialTopologyGraph,
  WingBox,
} from '@tessora/contracts';
import { labels } from './solver';
import { validSpatialGrid } from './topology-runtime.mjs';

const snap = (v: number) => Math.round(v / 50) * 50;
const boxArea = ([x, y, u, v]: WingBox) => (u - x) * (v - y);

export interface GridLayoutCandidate {
  readonly archetype: PlanArchetype;
  readonly grossAreaM2: number;
  readonly estimate: number;
  readonly spatialGrid: SpatialGrid;
}

interface CellRect {
  readonly c0: number;
  readonly y0: number;
  readonly c1: number;
  readonly y1: number;
}

function decomposeToken(cells: readonly (readonly string[])[], token: string): CellRect[] {
  const R = cells.length;
  const C = cells[0].length;
  const runs: CellRect[] = [];
  for (let y = 0; y < R; y++) {
    const r = R - 1 - y;
    let c = 0;
    while (c < C) {
      if (cells[r][c] !== token) { c++; continue; }
      const c0 = c;
      while (c < C && cells[r][c] === token) c++;
      runs.push({ c0, y0: y, c1: c, y1: y + 1 });
    }
  }
  const merged: CellRect[] = [];
  for (const run of runs) {
    const prev = merged.find((m) => m.c0 === run.c0 && m.c1 === run.c1 && m.y1 === run.y0);
    if (prev) {
      merged[merged.indexOf(prev)] = { c0: prev.c0, y0: prev.y0, c1: prev.c1, y1: run.y1 };
    } else {
      merged.push(run);
    }
  }
  return merged;
}

function sharedEdgeMm(a: readonly WingBox[], b: readonly WingBox[]): number {
  let maxLen = 0;
  for (const [x0, y0, u0, v0] of a) {
    for (const [x1, y1, u1, v1] of b) {
      if (u0 === x1 || u1 === x0) {
        maxLen = Math.max(maxLen, Math.min(v0, v1) - Math.max(y0, y1));
      }
      if (v0 === y1 || v1 === y0) {
        maxLen = Math.max(maxLen, Math.min(u0, u1) - Math.max(x0, x1));
      }
    }
  }
  return maxLen;
}

function normalizeGridForProgram(grid: SpatialGrid, openKitchen: boolean): SpatialGrid {
  if (!openKitchen) return grid;
  return {
    ...grid,
    cells: grid.cells.map((row) => row.map((tok) => (tok === 'K' ? 'L' : tok))),
  };
}

export function mirrorGridHorizontal(grid: SpatialGrid): SpatialGrid {
  return {
    cells: grid.cells.map((row) => [...row].reverse()),
    ...(grid.colWeights && { colWeights: [...grid.colWeights].reverse() }),
    ...(grid.rowWeights && { rowWeights: [...grid.rowWeights] }),
  };
}

export function flipGridVertical(grid: SpatialGrid): SpatialGrid {
  return {
    cells: [...grid.cells].reverse(),
    ...(grid.colWeights && { colWeights: [...grid.colWeights] }),
    ...(grid.rowWeights && { rowWeights: [...grid.rowWeights].reverse() }),
  };
}

export function compileSpatialGrid(
  rawGrid: SpatialGrid,
  dx: readonly number[],
  dy: readonly number[],
  seed: PlanArchetype,
  match: AxiomMatchPlan,
  graph: SpatialTopologyGraph,
): GridLayoutCandidate | undefined {
  const { program: p, constraints: c } = match;
  const grid = normalizeGridForProgram(rawGrid, c.kitchen === 'open');
  if (!validSpatialGrid(grid)) return undefined;
  const R = grid.cells.length;
  const C = grid.cells[0].length;
  if (dx.length !== C || dy.length !== R || dx.some((v) => v < 900) || dy.some((v) => v < 900)) return undefined;

  const X: number[] = [0];
  for (const w of dx) X.push(X[X.length - 1] + w);
  const Y: number[] = [0];
  for (const h of dy) Y.push(Y[Y.length - 1] + h);
  const toBox = ({ c0, y0, c1, y1 }: CellRect): WingBox => [X[c0], Y[y0], X[c1], Y[y1]];

  const tokens = new Set(grid.cells.flat());
  const livingBoxes = decomposeToken(grid.cells, 'L').map(toBox);
  const corridorBoxes = decomposeToken(grid.cells, 'G').map(toBox);
  const gardenRects = decomposeToken(grid.cells, 'OUT').map(toBox);
  if (!livingBoxes.length) return undefined;

  const roomMap = new Map<string, WingBox>();
  for (const tok of tokens) {
    if (tok === 'L' || tok === 'G' || tok === 'OUT') continue;
    const rects = decomposeToken(grid.cells, tok);
    if (rects.length !== 1) return undefined;
    roomMap.set(tok, toBox(rects[0]));
  }

  // Verify required program rooms are present in the bubble grid.
  const expectedBedrooms = ['A', 'B', 'C', 'F'].slice(0, p.bedrooms);
  if (!expectedBedrooms.every((id) => roomMap.has(id))) return undefined;
  if (p.buildingType === 'detached' && roomMap.has('ST') === !!p.singleStorey) return undefined;
  if (c.kitchen !== 'open' && !roomMap.has('K')) return undefined;
  if (c.study && !roomMap.has('W')) return undefined;
  if (p.bathrooms >= 1 && !roomMap.has('S')) return undefined;
  if (p.bathrooms >= 2 && !roomMap.has('D')) return undefined;
  if (p.bathrooms === 3 && !roomMap.has('T')) return undefined;

  const rooms: ArchetypeRoom[] = [
    {
      id: 'L',
      role: 'living',
      name: c.kitchen === 'open' ? '客餐厨厅' : '客餐厅',
      boxes: [...livingBoxes, ...corridorBoxes],
    },
  ];
  for (const [id, box] of roomMap) {
    const spec = labels[id];
    if (!spec) return undefined;
    rooms.push({ id, role: spec[0], name: spec[1], boxes: [box] });
  }

  // Derive openings automatically from shared grid edges (zero hardcoded opening lists!).
  const W = X[C], H = Y[R];
  const lTouchesFullNorth = livingBoxes.some(([x, , u, v]) => v === H && u - x >= W - 50);
  const lTouchesFullSouth = livingBoxes.some(([x, y, u]) => y === 0 && u - x >= W - 50);
  const entryAnchor =
    (graph.entryFacade === 'south' && (lTouchesFullSouth || livingBoxes.some(([, y, u]) => y === 0 && u === W && W / H > 1.45))) ||
    (graph.entryFacade === 'north' && lTouchesFullNorth)
      ? 'end'
      : 'center';
  const openings: PlanArchetype['openings'][number][] = [
    { id: 'door-L', between: ['L', null], anchor: entryAnchor },
  ];
  const addDoor = (from: string, to: string, portal = false) =>
    openings.push({ id: (portal ? 'portal-' : 'door-') + from + to, between: [from, to] });

  const boxA = [roomMap.get('A')!];
  const boxR = roomMap.has('R') ? [roomMap.get('R')!] : undefined;
  const boxD = roomMap.has('D') ? [roomMap.get('D')!] : undefined;
  const minPortal = c.accessible ? 1400 : 1350;
  const minDoor = c.accessible ? 1950 : 1850;
  const minUtilDoor = c.accessible ? 1400 : 1300;

  if (boxR && sharedEdgeMm(boxR, corridorBoxes) >= minUtilDoor && sharedEdgeMm(boxR, boxA) >= minPortal) {
    // Master dressing vestibule: corridor → R → portal → A
    addDoor('L', 'R');
    addDoor('R', 'A', true);
  } else if (sharedEdgeMm(boxA, corridorBoxes) >= minDoor) {
    addDoor('L', 'A');
    if (boxR) {
      if (sharedEdgeMm(boxA, boxR) >= minPortal) addDoor('A', 'R', true);
      else return undefined;
    }
  } else {
    return undefined;
  }
  if (boxD) {
    if (sharedEdgeMm(boxA, boxD) >= minDoor) addDoor('A', 'D');
    else if (boxR && sharedEdgeMm(boxR, boxD) >= minDoor) addDoor('R', 'D');
    else return undefined;
  }

  for (const id of ['B', 'C', 'F', 'W', 'S']) {
    if (!roomMap.has(id)) continue;
    if (sharedEdgeMm([roomMap.get(id)!], corridorBoxes) < minDoor) return undefined;
    addDoor('L', id);
  }
  if (roomMap.has('T')) {
    const boxT = [roomMap.get('T')!];
    if (roomMap.has('B') && sharedEdgeMm([roomMap.get('B')!], boxT) >= minDoor) addDoor('B', 'T');
    else if (sharedEdgeMm(boxT, corridorBoxes) >= minDoor) addDoor('L', 'T');
    else return undefined;
  }
  if (roomMap.has('ST')) {
    if (sharedEdgeMm([roomMap.get('ST')!], [...livingBoxes, ...corridorBoxes]) < minPortal) return undefined;
    addDoor('L', 'ST', true);
  }
  if (roomMap.has('K')) {
    const boxK = [roomMap.get('K')!];
    const touchLiving = sharedEdgeMm(boxK, livingBoxes) >= minDoor;
    const touchCorr = sharedEdgeMm(boxK, corridorBoxes) >= minDoor;
    if (!touchLiving && !touchCorr) return undefined;
    addDoor('L', 'K');
    if (touchLiving && touchCorr) addDoor('K', 'L');
    else {
      // Check if K touches L on two perpendicular walls (e.g. South + West in narrow-deep spine)
      let distinctWalls = 0;
      const [kx0, ky0, ku0, kv0] = boxK[0];
      const allL = [...livingBoxes, ...corridorBoxes];
      if (allL.some(([x, y, u]) => y === kv0 && Math.min(u, ku0) - Math.max(x, kx0) >= minDoor)) distinctWalls++;
      if (allL.some(([x, , u, v]) => v === ky0 && Math.min(u, ku0) - Math.max(x, kx0) >= minDoor)) distinctWalls++;
      if (allL.some(([x, y, , v]) => x === ku0 && Math.min(v, kv0) - Math.max(y, ky0) >= minDoor)) distinctWalls++;
      if (allL.some(([, y, u, v]) => u === kx0 && Math.min(v, kv0) - Math.max(y, ky0) >= minDoor)) distinctWalls++;
      if (distinctWalls >= 2) addDoor('K', 'L');
    }
  }

  const gardens: Polygon[] = gardenRects.map(([x, y, u, v]) => ({
    outer: [[x, y], [u, y], [u, v], [x, v]],
    holes: [],
  }));

  const allBoxes = rooms.flatMap((r) => r.boxes);
  const grossAreaM2 = allBoxes.reduce((sum, b) => sum + boxArea(b), 0) / 1e6;
  const perimeter = rooms.slice(1).reduce((n, { boxes: [[x, y, u, v]] }) => n + 2 * (u - x + v - y), 0);
  const estimate = grossAreaM2 - (perimeter * 0.062 + (W + H) * 0.2) / 1000;

  const isPureL = livingBoxes.length === 1;
  const archetype: PlanArchetype = {
    ...seed,
    entryFacade: graph.entryFacade,
    strategy:
      (isPureL ? '功能方块气泡网格求解，客餐厅为 100% 纯矩形零死角，' : '功能方块气泡网格求解，零废角对齐轴网，') +
      (roomMap.has('ST') ? '设独立楼梯，' : '') +
      (c.kitchen === 'open' ? '餐厨向起居区敞开。' : '独立厨房与公共区相连。'),
    rooms,
    corridorBoxes,
    gardens,
    openings,
  };
  return { archetype, grossAreaM2, estimate, spatialGrid: grid };
}

function gridEnergy(
  candidate: GridLayoutCandidate,
  graph: SpatialTopologyGraph,
  targetArea: number,
  targetRatio: number,
): number {
  const { archetype: a, estimate, grossAreaM2 } = candidate;
  const allBoxes = a.rooms.flatMap((r) => r.boxes);
  const W = Math.max(...allBoxes.map((b) => b[2]));
  const H = Math.max(...allBoxes.map((b) => b[3]));
  if (a.gardens.length === 0 && Math.abs((W * H) / 1e6 - grossAreaM2) > 1e-5) return Infinity;

  let cost = Math.abs(estimate - targetArea) * 5 + 11 * Math.abs(Math.log(W / H / targetRatio));
  const corrSet = new Set((a.corridorBoxes ?? []).map((b) => b.join()));
  const livingOnly = a.rooms[0].boxes.filter((b) => !corrSet.has(b.join()));
  const livingArea = livingOnly.reduce((s, b) => s + boxArea(b), 0);
  const lx0 = Math.min(...livingOnly.map((b) => b[0]));
  const ly0 = Math.min(...livingOnly.map((b) => b[1]));
  const lu0 = Math.max(...livingOnly.map((b) => b[2]));
  const lv0 = Math.max(...livingOnly.map((b) => b[3]));
  const livingConvexity = livingArea / Math.max(1, (lu0 - lx0) * (lv0 - ly0));
  // Heavily penalize L-shaped chimneys / dead pockets in the living-dining room!
  cost += (1 - livingConvexity) * 18;
  for (const [x, y, u, v] of livingOnly) {
    const minDim = Math.min(u - x, v - y);
    if (minDim < 2500 && Math.max(u - x, v - y) >= 2400) cost += 25;
  }

  const corrArea = (a.corridorBoxes ?? []).reduce((s, b) => s + boxArea(b), 0) / 1e6;
  cost += (corrArea / Math.max(1, grossAreaM2)) * 8;

  // Resident Law 5: maximize served spaces (Living + Bedrooms + Study) and pack auxiliary core (K/S/ST) tightly!
  const servedArea =
    livingArea / 1e6 +
    a.rooms
      .filter((r) => r.role === 'bedroom' || r.role === 'study')
      .reduce((s, r) => s + r.boxes.reduce((rs, b) => rs + boxArea(b), 0) / 1e6, 0);
  const servedRatio = servedArea / Math.max(1, grossAreaM2);
  cost += Math.max(0, 0.72 - servedRatio) * 14;
  const auxBoxes = a.rooms.filter((r) => ['K', 'S', 'ST'].includes(r.id)).flatMap((r) => r.boxes);
  if (auxBoxes.length >= 2) {
    const ax0 = Math.min(...auxBoxes.map((b) => b[0])), ay0 = Math.min(...auxBoxes.map((b) => b[1]));
    const au0 = Math.max(...auxBoxes.map((b) => b[2])), av0 = Math.max(...auxBoxes.map((b) => b[3]));
    const auxFill = auxBoxes.reduce((s, b) => s + boxArea(b), 0) / Math.max(1, (au0 - ax0) * (av0 - ay0));
    cost += (1 - auxFill) * 5;
  }
  // Pattern E (墙贴门背): reward wet-wall consolidation between Kitchen K and Guest Bath S!
  const kRoom = a.rooms.find((r) => r.id === 'K');
  const sRoom = a.rooms.find((r) => r.id === 'S');
  if (kRoom && sRoom && sharedEdgeMm(kRoom.boxes, sRoom.boxes) >= 1200) {
    cost -= 1.2;
  }

  for (const r of a.rooms) {
    const node = graph.nodes.find((n) => n.id === r.id);
    if (r.id === 'L') {
      const hasBigBay = livingOnly.some(([x, y, u, v]) => u - x - 160 >= (targetArea < 85 ? 3400 : 4000) && v - y - 160 >= (targetArea < 85 ? 3400 : 4000));
      if (!hasBigBay) return Infinity;
      if (node?.preferredFacades?.length) {
        const hit = node.preferredFacades.some((f) =>
          livingOnly.some(([x, y, u, v]) => ({ north: v === H, south: y === 0, east: u === W, west: x === 0 })[f]),
        );
        if (!hit) cost += 5;
      }
      continue;
    }
    const [x, y, u, v] = r.boxes[0];
    const w = u - x - 160, h = v - y - 160;
    if (w <= 0 || h <= 0) return Infinity;
    const net = (w * h) / 1e6;
    const asp = Math.max(w / h, h / w);
    if (r.id === 'A' && (net < (targetArea < 90 ? 12.5 : 14) || asp > 1.45)) return Infinity;
    if (r.role === 'bedroom' && r.id !== 'A' && (w < 2900 || h < 3000 || asp > 1.5)) return Infinity;
    if (r.role === 'study' && (w < 2900 || h < 2600 || asp > 1.5)) return Infinity;
    if (r.id === 'D' && (net < 4.2 || net > 7.0)) return Infinity;
    if (r.role === 'stair' && !((w >= 1900 && h >= 2900) || (w >= 2900 && h >= 1900))) return Infinity;
    if (node) {
      cost += Math.abs(Math.log(Math.max(1, net) / node.targetAreaM2)) + 4 * Math.max(0, asp - (node.aspectMax ?? 2.4));
      if (node.preferredFacades?.length) {
        const hit = node.preferredFacades.some((f) => ({ north: v === H, south: y === 0, east: u === W, west: x === 0 })[f]);
        if (!hit) cost += 5;
      }
    }
  }
  return cost;
}

export function optimizeSpatialGrid(
  rawGrid: SpatialGrid,
  seed: PlanArchetype,
  match: AxiomMatchPlan,
  graph: SpatialTopologyGraph,
): GridLayoutCandidate[] {
  const { program: p, constraints: c } = match;
  const grid = normalizeGridForProgram(rawGrid, c.kitchen === 'open');
  if (!validSpatialGrid(grid)) return [];
  const R = grid.cells.length;
  const C = grid.cells[0].length;
  const ratio = p.footprintM ? p.footprintM.widthM / p.footprintM.depthM : 1.15;
  const gMin = c.accessible ? 1650 : 1150;
  const gMax = c.accessible ? 1850 : 1650;

  // Infer per-column and per-row structural bounds purely from cell occupancy!
  const colLimits: [number, number][] = [];
  const rowLimits: [number, number][] = [];
  const dx0: number[] = [];
  const dy0: number[] = [];

  for (let col = 0; col < C; col++) {
    const toks = new Set(grid.cells.map((row) => row[col]));
    const corrOnly = toks.has('G') && [...toks].every((t) => t === 'G' || t === 'L' || t === 'OUT');
    if (corrOnly) {
      colLimits.push([gMin, gMax]);
      dx0.push(gMin);
      continue;
    }
    let minW = 1950, initW = 2200, maxW = 6200;
    if (toks.has('A') && !grid.cells.some((row) => col > 0 && row[col] === 'A' && row[col - 1] === 'A') && !grid.cells.some((row) => col + 1 < C && row[col] === 'A' && row[col + 1] === 'A')) {
      minW = 3550; initW = 3900; maxW = 5000;
    } else if ([...toks].some((t) => ['B', 'C', 'F', 'W'].includes(t))) {
      minW = 3100; initW = 3350; maxW = 4600;
    } else if (toks.has('L') && [...toks].every((t) => t === 'L' || t === 'K' || t === 'OUT')) {
      minW = p.areaM2 < 85 ? 3600 : 4150; initW = 4450; maxW = 7200;
    } else if (toks.has('ST')) {
      minW = 2100; initW = 2150; maxW = 3400;
    } else if (toks.has('D') || toks.has('K') || toks.has('S')) {
      minW = 2000; initW = 2200; maxW = 3600;
    }
    colLimits.push([minW, maxW]);
    dx0.push(initW);
  }

  for (let y = 0; y < R; y++) {
    const r = R - 1 - y;
    const toks = new Set(grid.cells[r]);
    const corrOnly = toks.has('G') && [...toks].every((t) => t === 'G' || t === 'L' || t === 'OUT');
    if (corrOnly) {
      rowLimits.push([gMin, gMax]);
      dy0.push(gMin);
      continue;
    }
    let minH = 1700, initH = 2250, maxH = 6200;
    const singleRow = (t: string) =>
      toks.has(t) &&
      (r === 0 || !grid.cells[r - 1].includes(t)) &&
      (r + 1 === R || !grid.cells[r + 1].includes(t));
    if (singleRow('A')) {
      minH = 3600; initH = 4000; maxH = 5000;
    } else if (['B', 'C', 'F', 'W'].some(singleRow)) {
      minH = 3200; initH = 3350; maxH = 4400;
    } else if (singleRow('L') && [...toks].every((t) => t === 'L')) {
      minH = p.areaM2 < 85 ? 3600 : 4250; initH = 4600; maxH = 6800;
    } else if (singleRow('ST')) {
      minH = 3050; initH = 3200; maxH = 4400;
    } else if (singleRow('D')) {
      minH = 2150; initH = 2250; maxH = 2800;
    } else if (singleRow('R')) {
      minH = 1650; initH = 1850; maxH = 2800;
    } else if (singleRow('S') || singleRow('K')) {
      minH = 2000; initH = 2200; maxH = 3500;
    }
    rowLimits.push([minH, maxH]);
    dy0.push(initH);
  }

  // Scale non-corridor axes smoothly toward requested area and aspect ratio.
  const targetGross = p.areaM2 * 1.11e6;
  const targetW = Math.sqrt(targetGross * ratio);
  const targetH = Math.sqrt(targetGross / ratio);
  const scaleVec = (vec: number[], lims: [number, number][], target: number) => {
    const sum = vec.reduce((s, v) => s + v, 0);
    const factor = sum > 0 ? target / sum : 1;
    return vec.map((v, i) => {
      const [lo, hi] = lims[i];
      if (hi - lo <= 550) return v;
      return Math.max(lo, Math.min(hi, snap(v * factor)));
    });
  };

  const results = new Map<string, { cost: number; candidate: GridLayoutCandidate }>();
  for (const scaleBias of [1.0, 0.94, 1.06]) {
    let dx = scaleVec(dx0, colLimits, targetW * scaleBias);
    let dy = scaleVec(dy0, rowLimits, targetH / scaleBias);

    const evaluateAxes = (vx: number[], vy: number[]) => {
      const cand = compileSpatialGrid(grid, vx, vy, seed, match, graph);
      if (!cand) return Infinity;
      const cost = gridEnergy(cand, graph, p.areaM2, ratio);
      if (Number.isFinite(cost) && Math.abs(cand.estimate / p.areaM2 - 1) < 0.085) {
        results.set(vx.join(',') + '|' + vy.join(','), { cost, candidate: cand });
      }
      return cost;
    };

    let bestCost = evaluateAxes(dx, dy);
    for (const step of [500, 250, 100, 50]) {
      for (let round = 0; round < 6; round++) {
        let improved = false;
        for (let i = 0; i < C; i++) {
          for (const delta of [-step, step]) {
            const val = dx[i] + delta;
            if (val < colLimits[i][0] || val > colLimits[i][1]) continue;
            const nx = [...dx];
            nx[i] = val;
            const cVal = evaluateAxes(nx, dy);
            if (cVal < bestCost) {
              bestCost = cVal;
              dx = nx;
              improved = true;
            }
          }
        }
        for (let j = 0; j < R; j++) {
          for (const delta of [-step, step]) {
            const val = dy[j] + delta;
            if (val < rowLimits[j][0] || val > rowLimits[j][1]) continue;
            const ny = [...dy];
            ny[j] = val;
            const cVal = evaluateAxes(dx, ny);
            if (cVal < bestCost) {
              bestCost = cVal;
              dy = ny;
              improved = true;
            }
          }
        }
        if (!improved) break;
      }
    }
  }

  return [...results.values()]
    .sort((a, b) => a.cost - b.cost)
    .slice(0, 8)
    .map((v) => v.candidate);
}

/**
 * Template-free bubble-to-grid generator:
 * Synthesizes compact zero-waste SpatialGrids (100% pure-rectangle L, zero dead chimneys!)
 * from the program's functional bubbles, plus always tries caller/DeepSeek's custom spatialGrid first.
 */
export function generateZeroWasteBubbleGrids(
  match: AxiomMatchPlan,
  graph: SpatialTopologyGraph,
): SpatialGrid[] {
  const { program: p, constraints: c } = match;
  const grids: SpatialGrid[] = [];
  if (p.spatialGrid && validSpatialGrid(p.spatialGrid)) {
    grids.push(p.spatialGrid);
  }
  if (c.courtyard) return grids;

  const detached = p.buildingType === 'detached' && !p.singleStorey;
  const ratio = p.footprintM ? p.footprintM.widthM / p.footprintM.depthM : 1.15;
  const secondaries = [...['B', 'C', 'F'].slice(0, p.bedrooms - 1), ...(c.study ? ['W'] : [])];
  const hasD = p.bathrooms >= 2;
  const hasK = c.kitchen !== 'open';
  const westEntry = graph.entryFacade === 'west';

  const pushGrid = (cells: string[][]) => {
    const base: SpatialGrid = { cells };
    grids.push(westEntry ? mirrorGridHorizontal(base) : base);
  };

  // 1) Compact Square / Standard Rectangular Bubble Grids:
  //    Full-height 100% pure-rectangle Living-Dining (L) on the East column (West if westEntry)
  //    → ZERO dead chimney next to Kitchen K! Kitchen K opens East straight into Dining + South into G = 360° ring!
  //    Also includes "Axial Porch / Servant Pod" packing (K + S + ST consolidated in central spine, wall-shared & door-staggered).
  if (p.bathrooms <= 2 && secondaries.length === 1) {
    const sec = secondaries[0];
    if (detached) {
      // Variant 1 (Servant Core Packed + Pure-Rect East Hall): North [B | S | K | L], Corr [G×3 | L], South [A | R/D | ST | L]
      pushGrid([
        [sec, 'S', hasK ? 'K' : 'L', 'L'],
        ['G', 'G', 'G', 'L'],
        ['A', 'R', 'ST', 'L'],
        ['A', hasD ? 'D' : 'R', 'ST', 'L'],
      ]);
      // Variant 2 (Timber-Split / Central Wet-Spine: K + S + ST packed vertically in col 2, A+R/D quiet west wing!)
      pushGrid([
        [sec, sec, hasK ? 'K' : 'L', 'L'],
        ['G', 'G', 'G', 'L'],
        [hasD ? 'D' : 'R', 'R', 'S', 'L'],
        ['A', 'A', 'ST', 'L'],
      ]);
      // Variant 3 (Swap ST & S for tighter widths)
      pushGrid([
        [sec, 'ST', hasK ? 'K' : 'L', 'L'],
        ['G', 'G', 'G', 'L'],
        ['A', 'R', 'S', 'L'],
        ['A', hasD ? 'D' : 'R', 'S', 'L'],
      ]);
    } else {
      // Apartment 4×3 Bubble Matrix: North [B | S | K | L] or [B | K | L], South [A | R/D | L]
      pushGrid([
        [sec, 'S', hasK ? 'K' : 'L', 'L'],
        ['G', 'G', 'G', 'L'],
        ['A', 'R', 'L', 'L'],
        ['A', hasD ? 'D' : 'R', 'L', 'L'],
      ]);
    }
  } else if (p.bathrooms <= 2 && secondaries.length === 2) {
    const [s1, s2] = secondaries;
    if (detached) {
      // 4×5 Bubble Matrix: North [s1 | S | ST | K | L], Corr [G×4 | L], South [A | R/D | s2 | s2 | L]
      pushGrid([
        [s1, 'S', 'ST', hasK ? 'K' : 'L', 'L'],
        ['G', 'G', 'G', 'G', 'L'],
        ['A', 'R', s2, s2, 'L'],
        ['A', hasD ? 'D' : 'R', s2, s2, 'L'],
      ]);
      // Variant 2: Both secondaries North, ST South (4×5): North [s1 | s2 | S | K | L], South [A | R/D | ST | L | L]
      pushGrid([
        [s1, s2, 'S', hasK ? 'K' : 'L', 'L'],
        ['G', 'G', 'G', 'G', 'L'],
        ['A', 'R', 'ST', 'L', 'L'],
        ['A', hasD ? 'D' : 'R', 'ST', 'L', 'L'],
      ]);
    } else {
      pushGrid([
        [s1, 'S', hasK ? 'K' : 'L', 'L'],
        ['G', 'G', 'G', 'L'],
        ['A', 'R', s2, 'L'],
        ['A', hasD ? 'D' : 'R', s2, 'L'],
      ]);
    }
  }

  // 2) Narrow-Deep Machiya + Kahn Servant-Spine Bubble Grid (width/depth < 0.8):
  if (detached && secondaries.length === 1 && p.bathrooms <= 2 && ratio < 0.85) {
    const sec = secondaries[0];
    const southFront =
      graph.entryFacade === 'south' ||
      (graph.nodes.find((n) => n.id === 'A')?.preferredFacades?.includes('north') &&
        !graph.nodes.find((n) => n.id === 'A')?.preferredFacades?.includes('south'));
    const deepSouthGrid: SpatialGrid = {
      cells: [
        ['A', 'A', hasD ? 'D' : 'R'],
        ['A', 'A', 'R'],
        [sec, 'G', 'G'],
        [sec, 'G', 'S'],
        ['ST', 'L', hasK ? 'K' : 'L'],
        ['L', 'L', 'L'],
      ],
    };
    grids.push(southFront ? deepSouthGrid : flipGridVertical(deepSouthGrid));
  }

  return grids;
}

export function solveFromBubbleGrids(
  seed: PlanArchetype,
  match: AxiomMatchPlan,
  graph: SpatialTopologyGraph,
): GridLayoutCandidate[] {
  if (seed.affinity.includes('courtyard')) return [];
  const all: GridLayoutCandidate[] = [];
  const p = match.program;
  // In a long narrow house the stair shares a landing with the kitchen. Offset the
  // bathroom across the private branch so the two bedroom doors lead to the hall.
  if (
    p.footprintMode &&
    p.footprintM &&
    !p.singleStorey &&
    p.buildingType === 'detached' &&
    p.bedrooms === 2 &&
    p.bathrooms <= 2 &&
    !match.constraints.study
  ) {
    const { widthM, depthM } = p.footprintM;
    const wide = widthM > depthM;
    const reverse = wide ? graph.entryFacade === 'west' : graph.entryFacade !== 'south';
    const sideEntry = wide
      ? ['north', 'south'].includes(graph.entryFacade)
      : ['east', 'west'].includes(graph.entryFacade);
    const grid = {
      cells: [
        ['A', 'A', 'A', p.bathrooms === 2 ? 'D' : 'R'],
        ['S', 'G', 'G', 'G'],
        ['B', 'B', 'G', 'K'],
        ['ST', 'ST', 'G', 'K'],
        ['L', 'L', 'L', 'L'],
      ],
    };
    if (Math.max(widthM, depthM) / Math.min(widthM, depthM) > 1.8) {
      for (const shift of sideEntry ? [reverse, !reverse] : [reverse])
        for (const mirror of [false, true]) {
          const dx = [2050, 1150, 1050, 1550],
            dy = [3850, 2150, 3200, 2050, 3550];
          const side = mirror ? mirrorGridHorizontal(grid) : grid;
          const source = shift ? flipGridVertical(side) : side;
          if (mirror) dx.reverse();
          if (shift) dy.reverse();
          const layout = wide
            ? compileSpatialGrid(
                { cells: dx.map((_, i) => source.cells.map((row) => row[i])) },
                [...dy].reverse(),
                [...dx].reverse(),
                seed,
                match,
                graph,
              )
            : compileSpatialGrid(source, dx, dy, seed, match, graph);
          if (layout) all.push(layout);
        }
    }
  }
  // Compact shared-axis alternative. Use the same public edge for dining and entry,
  // with a single private branch and the wet core opposite the sleeping wing.
  if (p.bedrooms === 2 && p.bathrooms <= 2 && !match.constraints.study) {
    const second = p.singleStorey || p.buildingType === 'apartment' ? (p.bathrooms === 2 ? 'D' : 'R') : 'ST';
    const grid = {
      cells: [
        ['B', 'K', 'L'],
        ['G', 'G', 'L'],
        ['A', 'S', 'L'],
        ['A', second, 'L'],
      ],
    };
    const f = p.footprintM;
    const width =
      f && p.footprintMode ? Math.floor((f.widthM * 1000 - 200) / 50) * 50 : snap(Math.sqrt(p.areaM2 * 1.11) * 1000);
    const height =
      f && p.footprintMode ? Math.floor((f.depthM * 1000 - 200) / 50) * 50 : snap((p.areaM2 * 1.11e6) / width);
    const service = second === 'ST' ? 2050 : 2000;
    const sleeping = Math.max(3500, snap(width * 0.36));
    const traffic = match.constraints.accessible ? 1650 : 1300;
    const depth = Math.max(3150, snap(height * 0.35));
    for (const mirrored of [false, true]) {
      const dx = [sleeping, service, width - sleeping - service];
      const layout = compileSpatialGrid(
        mirrored ? mirrorGridHorizontal(grid) : grid,
        mirrored ? dx.reverse() : dx,
        [height - traffic - depth - 1950, 1950, traffic, depth],
        seed,
        match,
        graph,
      );
      if (layout) all.push(layout);
    }
  }
  if (
    p.singleStorey &&
    p.footprintM &&
    p.footprintM.widthM / p.footprintM.depthM < 0.65 &&
    p.bedrooms === 2 &&
    p.bathrooms <= 2 &&
    !match.constraints.study
  ) {
    // Full-width day room, flank kitchen, side-lit sleeping wing and an offset vestibule.
    const grid = {
      cells: [
        ['A', 'A', p.bathrooms === 2 ? 'D' : 'R'],
        ['A', 'A', 'R'],
        ['B', 'G', 'G'],
        ['B', 'G', 'S'],
        ['K', 'L', 'L'],
        ['L', 'L', 'L'],
      ],
    };
    const north = graph.entryFacade === 'north';
    for (const mirrored of [false, true]) {
      const source = north ? flipGridVertical(grid) : grid;
      const dx = [3100, 1150, 1550],
        dy = [4450, 2250, 2200, 1200, 1400, 3300];
      const layout = compileSpatialGrid(
        mirrored ? mirrorGridHorizontal(source) : source,
        mirrored ? dx.reverse() : dx,
        north ? dy.reverse() : dy,
        seed,
        match,
        graph,
      );
      if (layout) all.push(layout);
    }
  }
  for (const grid of generateZeroWasteBubbleGrids(match, graph)) {
    all.push(...optimizeSpatialGrid(grid, seed, match, graph));
  }
  return all;
}

/** Extract the exact structural-axis SpatialGrid (North-to-South, West-to-East) from any orthogonal PlanArchetype. */
export function extractSpatialGrid(a: PlanArchetype): SpatialGrid | undefined {
  const allBoxes = a.rooms.flatMap((r) => r.boxes);
  const xs = [...new Set([...allBoxes.flatMap((b) => [b[0], b[2]]), ...a.gardens.flatMap((g) => g.outer.map((p) => p[0]))])].sort((u, v) => u - v);
  const ys = [...new Set([...allBoxes.flatMap((b) => [b[1], b[3]]), ...a.gardens.flatMap((g) => g.outer.map((p) => p[1]))])].sort((u, v) => u - v);
  if (xs.length < 3 || ys.length < 3 || xs.length > 9 || ys.length > 9) return undefined;
  const corr = a.corridorBoxes ?? [];
  const inBox = ([x, y, u, v]: WingBox, mx: number, my: number) => mx > x && mx < u && my > y && my < v;
  const cells: string[][] = [];
  for (let j = ys.length - 2; j >= 0; j--) {
    const my = (ys[j] + ys[j + 1]) / 2;
    const row: string[] = [];
    for (let i = 0; i < xs.length - 1; i++) {
      const mx = (xs[i] + xs[i + 1]) / 2;
      if (corr.some((b) => inBox(b, mx, my))) { row.push('G'); continue; }
      const hit = a.rooms.find((r) => r.id !== 'L' && r.boxes.some((b) => inBox(b, mx, my)));
      if (hit) { row.push(hit.id); continue; }
      const living = a.rooms.find((r) => r.id === 'L' && r.boxes.some((b) => inBox(b, mx, my)));
      row.push(living ? 'L' : 'OUT');
    }
    cells.push(row);
  }
  return { cells };
}
