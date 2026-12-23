import type {
  ArchetypeRoom,
  AxiomMatchPlan,
  PlanArchetype,
  Polygon,
  RealLayerDirectives,
  SpatialConceptId,
  SpatialGrid,
  SpatialIntent,
  SpatialTopologyGraph,
  WingBox,
} from '@tessora/contracts';
import { labels } from './solver';
import { spatialConceptCatalog } from './spatial-intent';
import { validSpatialGrid } from './topology-runtime.mjs';

const snap = (v: number) => Math.round(v / 50) * 50;
const boxArea = ([x, y, u, v]: WingBox) => (u - x) * (v - y);

export interface GridLayoutCandidate {
  readonly archetype: PlanArchetype;
  readonly grossAreaM2: number;
  readonly estimate: number;
  readonly spatialGrid: SpatialGrid;
  readonly spatialConcept?: SpatialConceptId;
}

export interface TaggedSpatialGrid {
  readonly concept: SpatialConceptId;
  readonly grid: SpatialGrid;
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
  const hasM = grid.cells.some((row) => row.includes('M'));
  if (hasM) {
    const mergedM: SpatialGrid = {
      ...grid,
      cells: grid.cells.map((row) => row.map((tok) => (tok === 'K' ? 'M' : tok))),
    };
    if (validSpatialGrid(mergedM)) return mergedM;
  }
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
  conceptId?: SpatialConceptId,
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
  const hallBoxes = decomposeToken(grid.cells, 'H').map(toBox);
  const gardenRects = decomposeToken(grid.cells, 'OUT').map(toBox);
  if (!livingBoxes.length) return undefined;

  const roomMap = new Map<string, WingBox>();
  for (const tok of tokens) {
    if (tok === 'L' || tok === 'G' || tok === 'H' || tok === 'OUT') continue;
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

  const useRingHall = hallBoxes.length > 0 && corridorBoxes.length === 0;
  const hasDining = roomMap.has('M');
  const rooms: ArchetypeRoom[] = [
    {
      id: 'L',
      role: 'living',
      name: hasDining ? '客厅' : c.kitchen === 'open' ? '客餐厨厅' : '客餐厅',
      boxes: [...livingBoxes, ...corridorBoxes],
    },
  ];
  if (useRingHall) {
    rooms.push({ id: 'H', role: 'hall', name: hasDining ? '书房阅览廊' : '洄游环廊', boxes: hallBoxes });
  }
  for (const [id, box] of roomMap) {
    const spec = labels[id];
    if (!spec) return undefined;
    const roomName =
      id === 'P2'
        ? (c.kitchen === 'open' ? '西厨岛核' : '中岛构筑物')
        : id === 'M'
          ? (c.kitchen === 'open' ? '开放餐厨' : '餐厅')
          : spec[1];
    rooms.push({ id, role: spec[0], name: roomName, boxes: [box] });
  }

  // Derive openings automatically from shared grid edges (zero hardcoded opening lists!).
  const W = X[C], H = Y[R];
  const touchesFacade = (boxes: readonly WingBox[], facade: SpatialTopologyGraph['entryFacade']) =>
    boxes.some(([x, y, u, v]) => ({ north: v === H, south: y === 0, east: u === W, west: x === 0 })[facade]);
  const entryRoom =
    hasDining && touchesFacade([roomMap.get('M')!], graph.entryFacade)
      ? 'M'
      : touchesFacade(livingBoxes, graph.entryFacade)
        ? 'L'
        : 'L';
  const lTouchesFullNorth = livingBoxes.some(([x, , u, v]) => v === H && u - x >= W - 50);
  const lTouchesFullSouth = livingBoxes.some(([x, y, u]) => y === 0 && u - x >= W - 50);
  const entryAnchor =
    (graph.entryFacade === 'south' && (lTouchesFullSouth || livingBoxes.some(([, y, u]) => y === 0 && u === W && W / H > 1.45))) ||
    (graph.entryFacade === 'north' && lTouchesFullNorth)
      ? 'end'
      : 'center';
  const openings: PlanArchetype['openings'][number][] = [
    { id: 'door-' + entryRoom, between: [entryRoom, null], anchor: entryAnchor },
  ];
  const addDoor = (from: string, to: string, portal = false) =>
    openings.push({ id: (portal ? 'portal-' : 'door-') + from + to, between: [from, to] });

  const accessBoxes = useRingHall ? hallBoxes : corridorBoxes;
  const accessRoomId = useRingHall ? 'H' : 'L';
  if (useRingHall && hasDining) {
    // True 3-zone public-program 360° ring: Living (L) ↔ Dining (M) ↔ Study/Reading Gallery (H) ↔ Living (L) around public core!
    const ringMin = c.accessible ? 1300 : 1150;
    const boxM = [roomMap.get('M')!];
    if (sharedEdgeMm(livingBoxes, boxM) < ringMin) return undefined;
    if (sharedEdgeMm(boxM, hallBoxes) < ringMin) return undefined;
    if (sharedEdgeMm(hallBoxes, livingBoxes) < ringMin) return undefined;
    addDoor('L', 'M', true);
    addDoor('M', 'H', true);
    addDoor('H', 'L', true);
  } else if (useRingHall) {
    // Count distinct shared segments between Living L and Ring Gallery H to place 2 open portals around the floating core!
    const ringMin = c.accessible ? 1300 : 1150;
    const segKeys = new Set<string>();
    for (const [x0, y0, u0, v0] of livingBoxes) {
      for (const [x1, y1, u1, v1] of hallBoxes) {
        if ((u0 === x1 || u1 === x0) && Math.min(v0, v1) - Math.max(y0, y1) >= ringMin) {
          const x = u0 === x1 ? u0 : x0;
          segKeys.add(`v:${x}:${Math.max(y0, y1)}-${Math.min(v0, v1)}`);
        }
        if ((v0 === y1 || v1 === y0) && Math.min(u0, u1) - Math.max(x0, x1) >= ringMin) {
          const y = v0 === y1 ? v0 : y0;
          segKeys.add(`h:${y}:${Math.max(x0, x1)}-${Math.min(u0, u1)}`);
        }
      }
    }
    if (segKeys.size < 1) return undefined;
    addDoor('L', 'H', true);
    if (segKeys.size >= 2) addDoor('H', 'L', true);
  }

  const boxA = [roomMap.get('A')!];
  const boxR = roomMap.has('R') ? [roomMap.get('R')!] : undefined;
  const boxD = roomMap.has('D') ? [roomMap.get('D')!] : undefined;
  const minPortal = c.accessible ? 1400 : 1350;
  const minDoor = c.accessible ? 1950 : 1850;
  const minUtilDoor = c.accessible ? 1400 : 1300;

  if (boxR && sharedEdgeMm(boxR, accessBoxes) >= minUtilDoor && sharedEdgeMm(boxR, boxA) >= minPortal) {
    // Master dressing vestibule: corridor/ring-hall → R → portal → A
    addDoor(accessRoomId, 'R');
    addDoor('R', 'A', true);
  } else if (sharedEdgeMm(boxA, accessBoxes) >= minDoor) {
    addDoor(accessRoomId, 'A');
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
    if (sharedEdgeMm([roomMap.get(id)!], accessBoxes) < minDoor) return undefined;
    addDoor(accessRoomId, id);
  }
  if (roomMap.has('T')) {
    const boxT = [roomMap.get('T')!];
    if (roomMap.has('B') && sharedEdgeMm([roomMap.get('B')!], boxT) >= minDoor) addDoor('B', 'T');
    else if (sharedEdgeMm(boxT, accessBoxes) >= minDoor) addDoor(accessRoomId, 'T');
    else return undefined;
  }
  if (roomMap.has('P2')) {
    // Prefer opening the central public island pavilion toward Dining M (west-kitchen bar / display side)
    // so its East face stays a solid wall for built-in reading desk/bookshelf in H!
    const boxP2 = [roomMap.get('P2')!];
    if (hasDining && sharedEdgeMm(boxP2, [roomMap.get('M')!]) >= minPortal) addDoor('M', 'P2', true);
    else if (sharedEdgeMm(boxP2, accessBoxes) >= minPortal) addDoor(accessRoomId, 'P2', true);
    else if (sharedEdgeMm(boxP2, accessBoxes) >= minUtilDoor) addDoor(accessRoomId, 'P2');
    else return undefined;
  }
  if (roomMap.has('ST')) {
    const boxST = [roomMap.get('ST')!];
    const stairHost =
      sharedEdgeMm(boxST, [...livingBoxes, ...corridorBoxes]) >= minPortal
        ? 'L'
        : hasDining && sharedEdgeMm(boxST, [roomMap.get('M')!]) >= minPortal
          ? 'M'
          : useRingHall && sharedEdgeMm(boxST, hallBoxes) >= minPortal
            ? 'H'
            : undefined;
    if (!stairHost) return undefined;
    addDoor(stairHost, 'ST', true);
  }
  if (roomMap.has('K')) {
    const boxK = [roomMap.get('K')!];
    const touchDining = hasDining && sharedEdgeMm(boxK, [roomMap.get('M')!]) >= minDoor;
    const touchLiving = sharedEdgeMm(boxK, livingBoxes) >= minDoor;
    const touchCorr = sharedEdgeMm(boxK, corridorBoxes) >= minDoor;
    if (touchDining) {
      addDoor('M', 'K');
    } else {
      if (!touchLiving && !touchCorr) return undefined;
      addDoor('L', 'K');
      // For opposite-wall island kitchens ([L | K | G]) or true 360° ring-hall plans (H), L + H already form a 360° loop;
      // keeping K single-door onto Dining L preserves a continuous 2.0m+ counter clear of door sweeps!
      const [kx0, ky0, ku0, kv0] = boxK[0];
      const allL = [...livingBoxes, ...corridorBoxes];
      const touchWest = allL.some(([, y, u, v]) => u === kx0 && Math.min(v, kv0) - Math.max(y, ky0) >= minDoor);
      const touchEast = allL.some(([x, y, , v]) => x === ku0 && Math.min(v, kv0) - Math.max(y, ky0) >= minDoor);
      const oppositePassThrough = touchWest && touchEast;
      if (!useRingHall && !oppositePassThrough) {
        if (touchLiving && touchCorr) addDoor('K', 'L');
      }
    }
  }

  const gardens: Polygon[] = gardenRects.map(([x, y, u, v]) => ({
    outer: [[x, y], [u, y], [u, v], [x, v]],
    holes: [],
  }));

  const allBoxes = rooms.flatMap((r) => r.boxes);
  const grossAreaM2 = allBoxes.reduce((sum, b) => sum + boxArea(b), 0) / 1e6;
  const atriumAreaM2 = gardenRects.reduce((sum, b) => sum + boxArea(b), 0) / 1e6;
  const perimeter = rooms.slice(1).reduce((n, r) => n + r.boxes.reduce((s, [x, y, u, v]) => s + 2 * (u - x + v - y), 0), 0);
  const estimate = grossAreaM2 - (perimeter * 0.062 + (W + H) * 0.2) / 1000;

  const isPureL = livingBoxes.length === 1;
  const conceptSpec = conceptId ? spatialConceptCatalog[conceptId] : undefined;
  const hasInteriorAtrium = gardenRects.length > 0 && gardenRects.every(([x, y, u, v]) => x > 0 && u < W && y > 0 && v < H);
  const hasPublicIslandBox = roomMap.has('P2');
  const archetype: PlanArchetype = {
    ...seed,
    entryFacade: graph.entryFacade,
    ...(conceptSpec ? { precedents: conceptSpec.precedents } : {}),
    strategy: conceptSpec
      ? `${conceptId === 'island-core' ? (hasInteriorAtrium ? '以中心天井与 360° 环廊组织三分格局：北翼公共区（餐厅+明厨+客厅）、西翼辅助区（楼梯+客卫）、南翼全南向私密寝区（三卧全朝南）' : hasPublicIslandBox ? '以中心公共岛核与 360° 环廊组织三分格局：北翼公共区（餐厅+明厨+客厅）、西翼辅助区（楼梯+客卫）、南翼全南向私密寝区' : conceptSpec.tagline) : conceptSpec.tagline}；${roomMap.has('ST') ? '独立楼梯间与卧区声学分离，' : ''}${c.kitchen === 'open' ? '餐厨向起居区敞开。' : '明厨与餐区短接。'}`
      : (isPureL ? '功能方块气泡网格求解，客餐厅为 100% 纯矩形零死角，' : '功能方块气泡网格求解，零废角对齐轴网，') +
        (roomMap.has('ST') ? '设独立楼梯，' : '') +
        (c.kitchen === 'open' ? '餐厨向起居区敞开。' : '独立厨房与公共区相连。'),
    rooms,
    corridorBoxes,
    gardens,
    openings,
  };
  void atriumAreaM2;
  return {
    archetype,
    grossAreaM2,
    estimate,
    spatialGrid: grid,
    ...(conceptId ? { spatialConcept: conceptId } : {}),
  };
}

function gridEnergy(
  candidate: GridLayoutCandidate,
  graph: SpatialTopologyGraph,
  targetArea: number,
  targetRatio: number,
  directives?: RealLayerDirectives,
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
  // Heavily penalize L-shaped chimneys / dead pockets in the living-dining room
  // (for axial-gallery & light-slit, L legitimately bridges across the open central gallery G).
  const isBridgedAxis =
    candidate.spatialConcept === 'axial-gallery' ||
    candidate.spatialConcept === 'light-slit' ||
    candidate.spatialConcept === 'island-core' ||
    candidate.spatialConcept === 'z-meander';
  cost += (1 - livingConvexity) * (isBridgedAxis ? 6 : 18);
  for (const [x, y, u, v] of livingOnly) {
    const minDim = Math.min(u - x, v - y);
    if (minDim < 2500 && Math.max(u - x, v - y) >= 2400) cost += 25;
  }

  const hallRoomBoxes = a.rooms.filter((r) => r.role === 'hall').flatMap((r) => r.boxes);
  const corrArea = [...(a.corridorBoxes ?? []), ...hallRoomBoxes].reduce((s, b) => s + boxArea(b), 0) / 1e6;
  cost += (corrArea / Math.max(1, grossAreaM2)) * 8;
  // Design principle: maximize South-facing bedrooms (y === 0) and favor North-side service rooms (K/S/ST at v === H).
  const southBedCount = a.rooms.filter((r) => r.role === 'bedroom' && r.boxes.some(([, y]) => y === 0)).length;
  const northServiceCount = a.rooms.filter((r) => ['kitchen', 'bathroom', 'stair'].includes(r.role) && r.boxes.some(([, , , v]) => v === H)).length;
  cost -= southBedCount * 2.2 + northServiceCount * 0.6;

  // Resident Law 5: maximize served spaces (Living + Dining + Bedrooms + Study) and pack auxiliary core (K/S/ST) tightly!
  const servedArea =
    livingArea / 1e6 +
    a.rooms
      .filter((r) => r.role === 'dining' || r.role === 'bedroom' || r.role === 'study')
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
  // Layer 2 (Real-Layer Pre-Constraint): Acoustic separation of Stair ST from Bedrooms!
  if (directives?.requireQuietBedroomFromStair) {
    const stRoom = a.rooms.find((r) => r.id === 'ST');
    if (stRoom) {
      const sharesBedWall = a.rooms.some(
        (r) => r.role === 'bedroom' && sharedEdgeMm(stRoom.boxes, r.boxes) >= 600,
      );
      if (sharesBedWall) cost += 6;
    }
  }

  // Master-dominance & living aspect-ratio guards so coordinate descent actively satisfies audit.ts!
  const aRoom = a.rooms.find((r) => r.id === 'A');
  if (aRoom) {
    const [ax, ay, au, av] = aRoom.boxes[0];
    const aNet = ((au - ax - 160) * (av - ay - 160)) / 1e6;
    let maxOtherBed = 0;
    for (const r of a.rooms) {
      if (r.role === 'bedroom' && r.id !== 'A') {
        const [bx, by, bu, bv] = r.boxes[0];
        maxOtherBed = Math.max(maxOtherBed, ((bu - bx - 160) * (bv - by - 160)) / 1e6);
      }
    }
    if (maxOtherBed > 0 && aNet < maxOtherBed + 0.6) {
      cost += (maxOtherBed + 0.6 - aNet) * 24;
    }
  }

  const HARD_PENALTY = 1e5;
  for (const r of a.rooms) {
    const node = graph.nodes.find((n) => n.id === r.id);
    if (r.id === 'L') {
      const minBay = targetArea < 85 ? 3400 : 4000;
      const openBoxes = a.rooms[0].boxes;
      // Compute largest unobstructed clear living rectangle (merging aligned L+G strips for bridged concepts).
      let hasBigBay = false;
      let minBayDeficit = Infinity;
      let maxLivingW = 0;
      let bestBayArea = 0;
      let bestBayRatio = Infinity;
      const checkRect = (wClear: number, hClear: number) => {
        if (wClear <= 0 || hClear <= 0) return;
        const areaRect = wClear * hClear;
        const rAsp = Math.max(wClear / hClear, hClear / wClear);
        const deficit = Math.max(0, minBay - wClear) + Math.max(0, minBay - hClear);
        if (deficit < minBayDeficit) minBayDeficit = deficit;
        if (areaRect > bestBayArea) {
          bestBayArea = areaRect;
          bestBayRatio = rAsp;
        }
        if (wClear >= minBay && hClear >= minBay) {
          hasBigBay = true;
          maxLivingW = Math.max(maxLivingW, Math.min(wClear, hClear));
        }
      };
      for (const [x, y, u, v] of livingOnly) checkRect(u - x - 160, v - y - 160);
      if (isBridgedAxis || !hasBigBay) {
        const xs = [...new Set(openBoxes.flatMap((b) => [b[0], b[2]]))].sort((u, v) => u - v);
        for (let i = 0; i < xs.length; i++) {
          for (let j = i + 1; j < xs.length; j++) {
            const wStrip = xs[j] - xs[i] - 160;
            if (wStrip <= 0) continue;
            const covering = openBoxes
              .filter(([x, , u]) => x <= xs[i] && u >= xs[j])
              .sort((a, b) => a[1] - b[1]);
            let curY0 = -Infinity, curY1 = -Infinity;
            for (const [, y, , v] of covering) {
              if (y <= curY1 + 1) curY1 = Math.max(curY1, v);
              else { curY0 = y; curY1 = v; }
              checkRect(wStrip, curY1 - curY0 - 160);
            }
          }
        }
      }
      if (!hasBigBay) cost += HARD_PENALTY + (Number.isFinite(minBayDeficit) ? minBayDeficit * 2 : 5000);
      if (bestBayRatio > 2.52) cost += (bestBayRatio - 2.52) * 55;
      if (directives && maxLivingW < directives.minLivingWidthMm) {
        cost += ((directives.minLivingWidthMm - maxLivingW) / 100) * 1.8;
      }
      if (node?.preferredFacades?.length) {
        const hit = node.preferredFacades.some((f) =>
          livingOnly.some(([x, y, u, v]) => ({ north: v === H, south: y === 0, east: u === W, west: x === 0 })[f]),
        );
        if (!hit) cost += 5;
      }
      continue;
    }
    if (r.role === 'hall') continue;
    const [x, y, u, v] = r.boxes[0];
    const w = u - x - 160, h = v - y - 160;
    if (w <= 0 || h <= 0) return Infinity;
    const net = (w * h) / 1e6;
    const asp = Math.max(w / h, h / w);
    if (r.id === 'A') {
      const minA = targetArea < 90 ? 12.5 : 14;
      if (net < minA) cost += HARD_PENALTY + (minA - net) * 500;
      if (asp > 1.45) cost += HARD_PENALTY + (asp - 1.45) * 2000;
    }
    if (r.role === 'dining') {
      if (w < 3000 || h < 3000) cost += HARD_PENALTY + Math.max(0, 3000 - w) + Math.max(0, 3000 - h);
      if (asp > 1.85) cost += HARD_PENALTY + (asp - 1.85) * 2000;
    }
    if (r.role === 'bedroom' && r.id !== 'A') {
      const fitNorm = w >= 2900 && h >= 3000;
      const fitSwap = w >= 3000 && h >= 2900;
      if (!fitNorm && !fitSwap) {
        cost += HARD_PENALTY + Math.min(Math.max(0, 2900 - w) + Math.max(0, 3000 - h), Math.max(0, 3000 - w) + Math.max(0, 2900 - h));
      }
      if (asp > 1.5) cost += HARD_PENALTY + (asp - 1.5) * 2000;
    }
    if (r.role === 'study') {
      if (w < 2900 || h < 2600) cost += HARD_PENALTY + Math.max(0, 2900 - w) + Math.max(0, 2600 - h);
      if (asp > 1.5) cost += HARD_PENALTY + (asp - 1.5) * 2000;
    }
    if (r.id === 'D') {
      if (net < 4.2) cost += HARD_PENALTY + (4.2 - net) * 1000;
      if (net > 7.0) cost += HARD_PENALTY + (net - 7.0) * 1000;
    }
    if (r.role === 'stair') {
      const okV = w >= 1900 && h >= 2900;
      const okH = w >= 2900 && h >= 1900;
      if (!okV && !okH) {
        cost += HARD_PENALTY + Math.min(Math.max(0, 1900 - w) + Math.max(0, 2900 - h), Math.max(0, 2900 - w) + Math.max(0, 1900 - h));
      }
    }
    // Layer 2 (Real-Layer Pre-Constraint): enforce ergonomic kitchen aisle clearance during solving!
    if (r.id === 'K' && directives) {
      const aisleMm = Math.min(w, h) - (directives.counterDepthMm ?? 600);
      if (aisleMm < directives.minKitchenAisleMm) {
        cost += ((directives.minKitchenAisleMm - aisleMm) / 50) * 3.5;
      }
    }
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
  conceptId?: SpatialConceptId,
  directives?: RealLayerDirectives,
): GridLayoutCandidate[] {
  const { program: p, constraints: c } = match;
  const grid = normalizeGridForProgram(rawGrid, c.kitchen === 'open');
  if (!validSpatialGrid(grid)) return [];
  const R = grid.cells.length;
  const C = grid.cells[0].length;
  const hasRingHall = grid.cells.some((row) => row.includes('H'));
  const gMin = Math.max(
    c.accessible ? 1650 : hasRingHall ? 1350 : p.footprintMode ? 1250 : 1150,
    Math.ceil(((directives?.corridorClearWidthMinMm ?? 1050) + (p.footprintMode ? 160 : 120)) / 50) * 50,
  );
  const gMax = c.accessible ? 1850 : hasRingHall ? 1750 : 1650;
  // Layer 2 (Real-Layer Pre-Constraint): Guarantee real 2000mm+ continuous counter wall & ergonomic aisle BEFORE solving!
  const minKAxis = Math.max(p.areaM2 >= 95 && !p.footprintMode ? 2250 : 2200, snap((directives?.counterDepthMm ?? 600) + (directives?.minKitchenAisleMm ?? 950) + 200));

  // Infer per-column and per-row structural bounds purely from cell occupancy!
  const colLimits: [number, number][] = [];
  const rowLimits: [number, number][] = [];
  const dx0: number[] = [];
  const dy0: number[] = [];

  const isHall = (t: string) => t === 'G' || t === 'H';
  for (let col = 0; col < C; col++) {
    const toks = new Set(grid.cells.map((row) => row[col]));
    const gCount = grid.cells.filter((row) => isHall(row[col])).length;
    const lCount = grid.cells.filter((row) => row[col] === 'L').length;
    // Only treat a column as a slim corridor column when it does NOT carry the main living hall L!
    const corrOnly = gCount > 0 && lCount === 0 && [...toks].every((t) => isHall(t) || t === 'OUT');
    const hasVerticalCorr = grid.cells.some((row, r) => isHall(row[col]) && r + 1 < R && isHall(grid.cells[r + 1][col]));
    if (corrOnly) {
      colLimits.push([gMin, gMax]);
      dx0.push(gMin);
      continue;
    }
    const gridHasR = grid.cells.some((row) => row.includes('R'));
    let minW = hasVerticalCorr ? gMin : 1950;
    let initW = hasVerticalCorr ? (toks.has('A') && !gridHasR && !hasRingHall ? 1900 : Math.max(gMin, 1450)) : 2200;
    let maxW = 6200;
    const singleCol = (t: string) =>
      toks.has(t) &&
      !grid.cells.some((row) => col > 0 && row[col] === t && row[col - 1] === t) &&
      !grid.cells.some((row) => col + 1 < C && row[col] === t && row[col + 1] === t);
    if (singleCol('A')) {
      minW = p.footprintMode ? 3300 : Math.max(3550, 2000 + 2 * (directives?.bedSideClearMinMm ?? 550));
      initW = 3900;
      maxW = 5000;
    } else if (['B', 'C', 'F', 'W'].some(singleCol)) {
      minW = 3100; initW = 3350; maxW = 4600;
    } else if (toks.has('L') && [...toks].every((t) => t === 'L' || isHall(t) || t === 'K' || t === 'OUT')) {
      const colHasHall = (cIdx: number) => cIdx >= 0 && cIdx < C && grid.cells.some((row) => isHall(row[cIdx]));
      const sharesWideL = grid.cells.some(
        (row) =>
          row[col] === 'L' &&
          ((col > 0 && row[col - 1] === 'L' && !colHasHall(col - 1)) ||
            (col + 1 < C && row[col + 1] === 'L' && !colHasHall(col + 1))),
      );
      const hasNarrowL =
        !sharesWideL &&
        grid.cells.some(
          (row) => row[col] === 'L' && (col === 0 || row[col - 1] !== 'L') && (col + 1 === C || row[col + 1] !== 'L'),
        );
      minW = hasNarrowL ? (p.areaM2 < 85 ? 3600 : 4150) : hasVerticalCorr ? gMin : 1950;
      initW = hasNarrowL ? 4450 : hasVerticalCorr ? (toks.has('A') && !gridHasR && !hasRingHall ? 1900 : Math.max(gMin, 1450)) : 2150;
      maxW = 7200;
    } else if (toks.has('ST')) {
      const multiColStair = grid.cells.some((row) => row[col] === 'ST' && row.filter((t) => t === 'ST').length >= 2);
      const stairSharesBedRow = grid.cells.some(
        (row) => row[col] === 'ST' && row.some((t) => ['A', 'B', 'C', 'F'].includes(t)),
      );
      const horizStair =
        !multiColStair &&
        !stairSharesBedRow &&
        grid.cells.some(
          (row, r) => row[col] === 'ST' && (r === 0 || grid.cells[r - 1][col] !== 'ST') && (r + 1 === R || grid.cells[r + 1][col] !== 'ST'),
        );
      minW = horizStair ? 3100 : 2100;
      initW = horizStair ? 3150 : 2200;
      maxW = 3600;
    } else if (toks.has('K')) {
      minW = minKAxis; initW = Math.max(2250, minKAxis); maxW = 3600;
    } else if (toks.has('D') && toks.has('L') && hasRingHall) {
      minW = 2300; initW = 2500; maxW = 3600;
    } else if (toks.has('D') || toks.has('S')) {
      minW = 1950; initW = 2150; maxW = 3600;
    } else if (toks.has('M') && toks.has('P2')) {
      minW = 1850; initW = 2050; maxW = 3200;
    } else if (toks.has('M') && toks.has('L')) {
      minW = 1950; initW = 2150; maxW = 3400;
    } else if (toks.has('P2')) {
      minW = p.footprintM && p.footprintM.widthM <= 8 ? 1150 : 1750;
      initW = p.footprintM && p.footprintM.widthM <= 8 ? 1300 : 2050;
      maxW = 3200;
    } else if (toks.has('R')) {
      minW = 1600; initW = 1850; maxW = 3200;
    } else if (hasVerticalCorr) {
      minW = gMin;
      initW = toks.has('A') && !gridHasR && !hasRingHall ? 1900 : Math.max(gMin, 1450);
      maxW = 2450;
    }
    // Always honor Layer 2 Real-Layer kitchen counter/aisle width even when K shares a column with ST!
    if (toks.has('K')) {
      minW = Math.max(minW, minKAxis);
      initW = Math.max(initW, minKAxis);
    }
    // Keep vertical gallery columns <= 2350mm (or <= 2450mm when carrying K + ring H so H clear width stays <= 2400mm!)
    if (hasVerticalCorr && lCount === 0) {
      maxW = Math.min(maxW, 2350);
      initW = Math.min(initW, maxW);
      minW = Math.min(minW, maxW);
    } else if (hasVerticalCorr && hasRingHall && !singleCol('L')) {
      maxW = Math.min(maxW, 2450);
      initW = Math.min(initW, maxW);
      minW = Math.min(minW, maxW);
    }
    if (hasVerticalCorr && hasRingHall && toks.has('M') && !toks.has('K')) {
      minW = Math.min(minW, 1550);
      initW = Math.min(initW, 1700);
    }
    colLimits.push([minW, maxW]);
    dx0.push(initW);
  }

  for (let y = 0; y < R; y++) {
    const r = R - 1 - y;
    const toks = new Set(grid.cells[r]);
    const corrOnly = [...toks].some(isHall) && [...toks].every((t) => isHall(t) || t === 'L' || t === 'OUT');
    const hasHorizCorr = grid.cells[r].some((t, cIdx) => isHall(t) && cIdx + 1 < C && isHall(grid.cells[r][cIdx + 1]));
    if (corrOnly) {
      rowLimits.push([gMin, gMax]);
      dy0.push(gMin);
      continue;
    }
    const splitMultiBathRow = hasRingHall && [...toks].some(isHall) && toks.has('D') && !toks.has('C') && !toks.has('B');
    const singleRow = (t: string) =>
      toks.has(t) &&
      (r === 0 || !grid.cells[r - 1].includes(t)) &&
      (r + 1 === R || !grid.cells[r + 1].includes(t));
    const hasAnySingleRow = [...toks].some(singleRow);
    let minH = splitMultiBathRow ? gMin : !hasAnySingleRow ? 1150 : 1700,
      initH = splitMultiBathRow ? Math.max(gMin, 1500) : !hasAnySingleRow ? 1850 : 2250,
      maxH = 6200;
    if (singleRow('A')) {
      minH = 3450; initH = 3850; maxH = 5000;
    } else if (['B', 'C', 'F', 'W'].some(singleRow)) {
      minH = p.footprintMode === 'fit' ? 3050 : 3150;
      initH = 3300;
      maxH = 4400;
    } else if (singleRow('L') && [...toks].every((t) => t === 'L')) {
      minH = p.areaM2 < 85 ? 3600 : 4250; initH = 4600; maxH = 6800;
    } else if (singleRow('ST')) {
      const stairCol = grid.cells[r].indexOf('ST');
      const stairColWide =
        stairCol >= 0 &&
        grid.cells.some(
          (row) =>
            ['A', 'B', 'C', 'F', 'W'].includes(row[stairCol]) &&
            (stairCol === 0 || row[stairCol - 1] !== row[stairCol]) &&
            (stairCol + 1 === C || row[stairCol + 1] !== row[stairCol]),
        );
      const horizStairRow =
        toks.has('D') || toks.has('R') || stairColWide || grid.cells[r].filter((t) => t === 'ST').length >= 2;
      minH = horizStairRow ? 2150 : 3050;
      initH = horizStairRow ? 2250 : 3200;
      maxH = horizStairRow ? 2800 : 4400;
    } else if (singleRow('D')) {
      minH = 2050; initH = 2150; maxH = 2800;
    } else if (singleRow('R')) {
      minH = 1650; initH = 1850; maxH = 2800;
    } else if (singleRow('K')) {
      minH = p.footprintMode ? 1950 : Math.min(minKAxis, 2200);
      initH = Math.max(2150, minH);
      maxH = 3500;
    } else if (singleRow('S')) {
      minH = 1950; initH = 2150; maxH = 3500;
    } else if (singleRow('P2')) {
      minH = 1750; initH = 2050; maxH = 3000;
    }
    if (singleRow('K')) minH = Math.max(minH, (directives?.minKitchenAisleMm ?? 950) + 800);
    if (hasRingHall && toks.has('M') && (toks.has('H') || toks.has('L')) && !singleRow('M')) {
      minH = Math.max(minH, c.accessible ? 2000 : 1950);
      initH = Math.max(initH, 2100);
    }
    if (hasHorizCorr) {
      maxH = Math.min(maxH, 2350);
      initH = Math.min(initH, maxH);
      minH = Math.min(minH, maxH);
    }
    rowLimits.push([minH, maxH]);
    dy0.push(initH);
  }

  // Scale non-corridor axes smoothly toward requested area and natural/requested aspect ratio.
  const naturalRatio = Math.max(
    0.85,
    Math.min(1.72, dx0.reduce((s, v) => s + v, 0) / Math.max(1, dy0.reduce((s, v) => s + v, 0))),
  );
  const ratio = p.footprintM ? p.footprintM.widthM / p.footprintM.depthM : naturalRatio;
  const capW = p.footprintM && p.footprintMode ? Math.floor((p.footprintM.widthM * 1000 - 200) / 50) * 50 : undefined;
  const capH = p.footprintM && p.footprintMode ? Math.floor((p.footprintM.depthM * 1000 - 200) / 50) * 50 : undefined;
  const fitMode = p.footprintMode === 'fit' && capW !== undefined && capH !== undefined;
  const limitMode = p.footprintMode === 'limit' && capW !== undefined && capH !== undefined;
  const effectiveArea = fitMode ? ((capW * capH) / 1e6) * 0.92 : p.areaM2;
  const targetGross = p.areaM2 * 1.11e6;
  const targetW = fitMode ? capW : limitMode ? Math.min(capW, Math.sqrt(targetGross * ratio)) : Math.sqrt(targetGross * ratio);
  const targetH = fitMode ? capH : limitMode ? Math.min(capH, Math.sqrt(targetGross / ratio)) : Math.sqrt(targetGross / ratio);

  const scaleVec = (vec: number[], lims: [number, number][], target: number) => {
    const sum = vec.reduce((s, v) => s + v, 0);
    const factor = sum > 0 ? target / sum : 1;
    return vec.map((v, i) => {
      const [lo, hi] = lims[i];
      if (!fitMode && !limitMode && hi - lo <= 550) return v;
      return Math.max(lo, Math.min(hi, snap(v * factor)));
    });
  };
  const projectExactSum = (vec: number[], lims: [number, number][], exactSum: number): number[] | undefined => {
    const minSum = lims.reduce((s, [lo]) => s + lo, 0);
    const maxSum = lims.reduce((s, [, hi]) => s + hi, 0);
    if (minSum > exactSum || maxSum < exactSum) return undefined;
    const out = scaleVec(vec, lims, exactSum);
    let diff = exactSum - out.reduce((s, v) => s + v, 0);
    let guard = 0;
    while (diff !== 0 && guard < 400) {
      guard++;
      const dir = diff > 0 ? 50 : -50;
      let moved = false;
      // Distribute residual across entries with the largest remaining slack in that direction.
      const order = out
        .map((v, idx) => ({ idx, slack: dir > 0 ? lims[idx][1] - v : v - lims[idx][0] }))
        .filter((e) => e.slack >= 50)
        .sort((a, b) => b.slack - a.slack);
      for (const { idx } of order) {
        if (diff === 0) break;
        out[idx] += dir;
        diff -= dir;
        moved = true;
      }
      if (!moved) break;
    }
    return diff === 0 ? out : undefined;
  };

  const results = new Map<string, { cost: number; candidate: GridLayoutCandidate }>();
  const biases = fitMode ? [1.0, 0.9, 1.1] : [1.0, 0.94, 1.06];
  for (const scaleBias of biases) {
    let dx: number[];
    let dy: number[];
    if (fitMode) {
      const seedX = dx0.map((v, i) => (i % 2 === 0 ? v * scaleBias : v / scaleBias));
      const seedY = dy0.map((v, i) => (i % 2 === 0 ? v / scaleBias : v * scaleBias));
      const px = projectExactSum(seedX, colLimits, capW);
      const py = projectExactSum(seedY, rowLimits, capH);
      if (!px || !py) continue;
      dx = px;
      dy = py;
    } else {
      dx = scaleVec(dx0, colLimits, targetW * scaleBias);
      dy = scaleVec(dy0, rowLimits, targetH / scaleBias);
      if (limitMode) {
        const sumX = dx.reduce((s, v) => s + v, 0);
        const sumY = dy.reduce((s, v) => s + v, 0);
        if (sumX > capW) {
          const px = projectExactSum(dx, colLimits, capW);
          if (!px) continue;
          dx = px;
        }
        if (sumY > capH) {
          const py = projectExactSum(dy, rowLimits, capH);
          if (!py) continue;
          dy = py;
        }
      }
    }

    const evaluateAxes = (vx: number[], vy: number[]) => {
      if (limitMode && (vx.reduce((s, v) => s + v, 0) > capW || vy.reduce((s, v) => s + v, 0) > capH)) {
        return Infinity;
      }
      const cand = compileSpatialGrid(grid, vx, vy, seed, match, graph, conceptId);
      if (!cand) return Infinity;
      const cost = gridEnergy(cand, graph, effectiveArea, ratio, directives);
      if (cost < 50000 && (fitMode || Math.abs(cand.estimate / p.areaM2 - 1) < 0.085)) {
        results.set(vx.join(',') + '|' + vy.join(','), { cost, candidate: cand });
      }
      return cost;
    };

    let bestCost = evaluateAxes(dx, dy);
    for (const step of [500, 250, 100, 50]) {
      for (let round = 0; round < 6; round++) {
        let improved = false;
        if (fitMode) {
          // Pairwise zero-sum moves keep sum(dx) === capW and sum(dy) === capH exact!
          for (let i = 0; i < C; i++) {
            for (let j = 0; j < C; j++) {
              if (i === j) continue;
              const vi = dx[i] + step;
              const vj = dx[j] - step;
              if (vi > colLimits[i][1] || vj < colLimits[j][0]) continue;
              const nx = [...dx];
              nx[i] = vi;
              nx[j] = vj;
              const cVal = evaluateAxes(nx, dy);
              if (cVal < bestCost) {
                bestCost = cVal;
                dx = nx;
                improved = true;
              }
            }
          }
          for (let i = 0; i < R; i++) {
            for (let j = 0; j < R; j++) {
              if (i === j) continue;
              const vi = dy[i] + step;
              const vj = dy[j] - step;
              if (vi > rowLimits[i][1] || vj < rowLimits[j][0]) continue;
              const ny = [...dy];
              ny[i] = vi;
              ny[j] = vj;
              const cVal = evaluateAxes(dx, ny);
              if (cVal < bestCost) {
                bestCost = cVal;
                dy = ny;
                improved = true;
              }
            }
          }
        } else {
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
        }
        if (!improved) break;
      }
    }
  }

  return [...results.values()]
    .sort((a, b) => a.cost - b.cost)
    .slice(0, 4)
    .map((v) => v.candidate);
}

/**
 * Multi-concept bubble-to-grid generator (Layer 1 Spatial Concept + Layer 2 Real Directives → Layer 3 Topology/Grid):
 * Generates genuinely contrasting architectural concepts (island-core, axial-gallery, light-slit, service-poche)
 * ordered by the user's experiential SpatialIntent, plus always tries DeepSeek's custom spatialGrid first.
 */
export function generateConceptBubbleGrids(
  match: AxiomMatchPlan,
  graph: SpatialTopologyGraph,
  intent?: SpatialIntent,
): TaggedSpatialGrid[] {
  const { program: p, constraints: c } = match;
  const tagged: TaggedSpatialGrid[] = [];
  if (p.spatialGrid && validSpatialGrid(p.spatialGrid)) {
    tagged.push({ concept: intent?.primaryConcept ?? 'service-poche', grid: p.spatialGrid });
  }
  if (c.courtyard) return tagged;

  const detached = p.buildingType === 'detached' && !p.singleStorey;
  const ratio = p.footprintM ? p.footprintM.widthM / p.footprintM.depthM : 1.15;
  const secondaries = [...['B', 'C', 'F'].slice(0, p.bedrooms - 1), ...(c.study ? ['W'] : [])];
  const hasD = p.bathrooms >= 2;
  const hasK = c.kitchen !== 'open';
  const westEntry = graph.entryFacade === 'west';
  const K = hasK ? 'K' : 'L';
  const D = hasD ? 'D' : 'R';

  const push = (concept: SpatialConceptId, cells: string[][], mirrorIfWest = true) => {
    const base: SpatialGrid = { cells };
    tagged.push({ concept, grid: mirrorIfWest && westEntry ? mirrorGridHorizontal(base) : base });
  };

  const allowAtrium = p.buildingType === 'detached' && p.planShape !== 'rectangular' && !p.footprintM;
  const centerCore = allowAtrium ? 'OUT' : 'P2';

  if (p.bathrooms <= 2 && secondaries.length === 1) {
    const sec = secondaries[0];
    // 1) island-core (TRUE Multi-Zone 360° Public-Program Ring around Public Focal Core — Atrium 'OUT' or Island Pavilion 'P2'!
    //    Connects DISTINCT public living zones: Living/AV (L, South) ↔ Dining (M, North beside K) ↔ Reading Gallery (H, East) ↔ L!
    //    North wall packs [K, S]; South wall puts 100% of Bedrooms (B + A) + Living (L) facing SOUTH!):
    const ring2Row0 = detached
      ? hasK
        ? ['K', 'M', 'M', 'H', 'S']
        : ['ST', 'M', 'M', 'H', 'S']
      : [hasK ? 'K' : 'M', 'M', 'M', 'H', 'S'];
    const ring2Row1 = detached
      ? ['ST', 'M', 'M', 'H', D]
      : [hasK ? 'K' : 'M', 'M', 'M', 'H', D];
    const ring2Row2 = detached
      ? [hasK ? 'ST' : 'L', 'L', centerCore, 'H', 'R']
      : ['L', 'L', centerCore, 'H', 'R'];
    push('island-core', [
      ring2Row0,
      ring2Row1,
      ring2Row2,
      ['L', 'L', 'H', 'H', 'A'],
      ['L', 'L', sec, sec, 'A'],
    ], false);
    if (allowAtrium) {
      push('island-core', [
        ring2Row0,
        ring2Row1,
        detached ? [hasK ? 'ST' : 'L', 'L', 'P2', 'H', 'R'] : ['L', 'L', 'P2', 'H', 'R'],
        ['L', 'L', 'H', 'H', 'A'],
        ['L', 'L', sec, sec, 'A'],
      ], false);
    }

    // 2) z-meander (Z-shaped meandering choreography + 100% South-Facing Bedrooms A & B + North [K, ST, S]!):
    //    K at (0,1) touches L on West & South (ring loop!) while ST at (0,2) touches ZERO bedrooms!
    push('z-meander', [
      ['L', K, detached ? 'ST' : 'L', 'S'],
      ['G', 'L', 'L', 'G'],
      [sec, 'L', 'R', 'A'],
      [sec, 'L', D, 'A'],
    ], false);

    // 3) axial-gallery: West consolidated service spine (K/G/S/ST — horizontal ST 3.0m×2.1m, ZERO bedroom wall!),
    //    Grand Central Full-Depth Axial Gallery L (col 1 unbroken North↔South!), North-lit buffer gallery G separating B from L!
    push('axial-gallery', [
      [K, 'L', 'G', sec],
      ['G', 'L', 'G', 'G'],
      ['S', 'L', 'R', 'A'],
      [detached ? 'ST' : 'L', 'L', D, 'A'],
    ], false);

    // 4) light-slit: Full-width East-West Light-Slit Gallery G (daylight on BOTH West & East ends!),
    //    diagonally split quiet bedrooms (B NW vs A SE, ZERO shared wall & ZERO wall touching L!), Central Sunlit Hall L!
    push('light-slit', [
      [sec, 'S', 'L', K],
      ['G', 'G', 'G', 'G'],
      [detached ? 'ST' : 'L', 'L', 'R', 'A'],
      [detached ? 'ST' : 'L', 'L', D, 'A'],
    ], false);
    push('light-slit', [
      [sec, 'S', 'L', 'L', K],
      ['G', 'G', 'G', 'G', 'G'],
      [detached ? 'ST' : 'L', 'L', 'L', 'R', 'A'],
      [detached ? 'ST' : 'L', 'L', 'L', D, 'A'],
    ], false);

    // 5) service-poche: Compact service spine + 100% full-depth pure-rectangle East/West Living Pavilion!
    if (detached) {
      push('service-poche', [
        [sec, 'S', K, 'L'],
        ['G', 'G', 'G', 'L'],
        ['A', 'R', 'ST', 'L'],
        ['A', D, 'ST', 'L'],
      ]);
      push('service-poche', [
        [sec, sec, K, 'L'],
        ['G', 'G', 'G', 'L'],
        [D, 'R', 'S', 'L'],
        ['A', 'A', 'ST', 'L'],
      ]);
    } else {
      push('service-poche', [
        [sec, 'S', K, 'L'],
        ['G', 'G', 'G', 'L'],
        ['A', 'R', 'L', 'L'],
        ['A', D, 'L', 'L'],
      ]);
    }
  } else if (p.bathrooms <= 2 && secondaries.length === 2) {
    const [s1, s2] = secondaries;
    // 1) island-core (5×6 THREE-ZONE 360° ORGANIZING RING around Public Focal Core — Atrium 'OUT' or Island Pavilion 'P2'!
    //    - NORTH PUBLIC ZONE: Dining M + Kitchen K (North window, between M & L!) + Living/AV L (NE corner panoramic light)
    //    - WEST AUXILIARY ZONE: Stair ST (NW, zero bedroom wall) + Guest Bath S (West window, buffered by H, zero conflict with K)
    //    - SOUTH PRIVATE ZONE: 100% ALL THREE BEDROOMS (s2 SW + s1 S + Master Suite A SE) line the ENTIRE South sunlit facade!
    //    - CENTER 360° RING (H + M + L): organizes and buffers Public / Auxiliary / Private cleanly around the central core!):
    const ring3Row0 = [detached ? 'ST' : 'M', 'M', 'M', hasK ? 'K' : 'L', 'L', 'L'];
    const ring3Row1 = [detached ? 'ST' : 'M', 'M', 'M', 'L', 'L', 'L'];
    push('island-core', [
      ring3Row0,
      ring3Row1,
      ['S', 'H', centerCore, 'H', 'R', D],
      ['H', 'H', 'H', 'H', 'A', 'A'],
      [s2, s2, s1, s1, 'A', 'A'],
    ], false);
    if (allowAtrium) {
      push('island-core', [
        ring3Row0,
        ring3Row1,
        ['S', 'H', 'P2', 'H', 'R', D],
        ['H', 'H', 'H', 'H', 'A', 'A'],
        [s2, s2, s1, s1, 'A', 'A'],
      ], false);
    }

    // 2) z-meander (4×5 Z-shaped meandering choreography + 2 South-Facing Bedrooms s1 & A + South Living L + North [K, ST, S]!):
    push('z-meander', [
      ['L', K, detached ? 'ST' : 'L', 'S', s2],
      ['G', 'L', 'L', 'G', 'G'],
      [s1, 'L', 'L', 'R', 'A'],
      [s1, 'L', 'L', D, 'A'],
    ], false);

    // 3) axial-gallery (4×5): West service spine (K/G/S/ST), Grand Central Full-Depth Axial Gallery L (col 1 unbroken!),
    //    North-lit gallery G buffering s1/s2 from L, East Quiet Sleeping Pavilion! ZERO bedroom touches L!
    push('axial-gallery', [
      [K, 'L', 'G', s1, s2],
      ['G', 'L', 'G', 'G', 'G'],
      ['S', 'L', 'L', 'R', 'A'],
      [detached ? 'ST' : 'L', 'L', 'L', D, 'A'],
    ], false);

    // 4) light-slit (4×5): Full-width East-West Light-Slit G + 3-corner zero-shared-wall bedrooms (s1 NW, s2 NE, A SE),
    //    buffered cleanly from central L by S (West) and K (East)!
    push('light-slit', [
      [s1, 'S', 'L', K, s2],
      ['G', 'G', 'G', 'G', 'G'],
      [detached ? 'ST' : 'L', 'L', 'L', 'R', 'A'],
      [detached ? 'ST' : 'L', 'L', 'L', D, 'A'],
    ], false);

    // 5) service-poche: Packed service core + full-depth pure-rectangle East/West Living Pavilion!
    if (detached) {
      push('service-poche', [
        [s1, s2, 'S', K, 'L'],
        ['G', 'G', 'G', 'G', 'L'],
        ['A', 'R', 'ST', 'L', 'L'],
        ['A', D, 'ST', 'L', 'L'],
      ]);
      push('service-poche', [
        [s1, 'S', 'ST', K, 'L'],
        ['G', 'G', 'G', 'G', 'L'],
        ['A', 'R', s2, s2, 'L'],
        ['A', D, s2, s2, 'L'],
      ]);
      // Compact 4×4 3-bedroom grid (ALL 3 bedrooms South-facing! Fits square/near-square custom footprints like 11×10m, 12×9m!):
      push('service-poche', [
        ['ST', 'L', 'L', K],
        ['ST', 'L', 'L', 'S'],
        [D, 'G', 'G', 'G'],
        ['A', 'A', s1, s2],
      ], false);
    } else {
      push('service-poche', [
        [s1, 'S', K, 'L'],
        ['G', 'G', 'G', 'L'],
        ['A', 'R', s2, 'L'],
        ['A', D, s2, 'L'],
      ]);
    }
  } else if (p.bathrooms <= 2 && secondaries.length === 3) {
    const [s1, s2, s3] = secondaries;
    // 4-bedroom / 3-bed+Study multi-concept grids (true 3-zone 360° ring around public focal core + North [K, S] + South bedrooms!)
    const ring4Row0 = detached
      ? [hasK ? 'K' : 'ST', 'M', 'M', 'S', s2, s3]
      : [hasK ? 'K' : 'M', 'M', 'M', 'S', s2, s3];
    const ring4Row1 = detached
      ? ['ST', 'M', 'M', 'H', s2, s3]
      : [hasK ? 'K' : 'M', 'M', 'M', 'H', s2, s3];
    const ring4Row2 = detached
      ? [hasK ? 'ST' : 'L', 'L', centerCore, 'H', 'R', D]
      : ['L', 'L', centerCore, 'H', 'R', D];
    push('island-core', [
      ring4Row0,
      ring4Row1,
      ring4Row2,
      ['L', 'L', 'H', 'H', 'A', 'A'],
      ['L', 'L', s1, s1, 'A', 'A'],
    ], false);
    push('z-meander', [
      ['L', detached ? 'ST' : 'L', K, 'S', s2, s3],
      ['G', 'L', 'L', 'G', 'G', 'G'],
      [s1, 'L', 'L', 'L', 'R', 'A'],
      [s1, 'L', 'L', 'L', D, 'A'],
    ], false);
    push('light-slit', [
      [s1, s2, 'L', 'L', s3],
      ['G', 'G', 'G', 'G', 'G'],
      [detached ? 'ST' : 'S', K, 'L', 'R', 'A'],
      [detached ? 'S' : 'L', K, 'L', D, 'A'],
    ], false);
  }

  // Narrow-Deep Machiya + Kahn Servant-Spine + 360° Ring-Core Bubble Grids (width/depth < 0.85, e.g. 6×15m, 7×15m, 8×12m):
  if (secondaries.length === 1 && p.bathrooms <= 2 && ratio < 0.85) {
    const sec = secondaries[0];
    const southFront =
      graph.entryFacade === 'south' ||
      (graph.nodes.find((n) => n.id === 'A')?.preferredFacades?.includes('north') &&
        !graph.nodes.find((n) => n.id === 'A')?.preferredFacades?.includes('south'));
    // Narrow-deep TRUE 360° Ring Loop around central public island pavilion P2 (fits 7m×15m, 7m×14m, 8m×12m cleanly!):
    // Both bedrooms (B + A) sit side-by-side on South facade; North holds ST + L entry + K; Center wraps P2 in a 360° ring!
    const deepRingNorth: SpatialGrid = {
      cells: [
        [detached ? 'ST' : 'L', 'L', 'L', K],
        [detached ? 'ST' : 'L', 'L', 'L', 'L'],
        ['L', 'L', 'L', 'L'],
        ['L', 'P2', 'H', 'S'],
        ['H', 'H', 'H', hasD ? 'D' : 'R'],
        [sec, sec, 'A', 'A'],
      ],
    };
    tagged.push({ concept: 'island-core', grid: southFront ? flipGridVertical(deepRingNorth) : deepRingNorth });
    const deepMedium5x3: SpatialGrid = {
      cells: [
        [detached ? 'ST' : 'L', 'L', K],
        [detached ? 'ST' : 'L', 'L', 'L'],
        ['S', 'L', 'L'],
        ['G', 'G', hasD ? 'D' : 'R'],
        [sec, 'A', 'A'],
      ],
    };
    tagged.push({ concept: 'service-poche', grid: southFront ? flipGridVertical(deepMedium5x3) : deepMedium5x3 });
    if (detached) {
      const deepSouthGrid: SpatialGrid = {
        cells: [
          ['A', 'A', D],
          ['A', 'A', 'R'],
          [sec, 'G', 'G'],
          [sec, 'G', 'S'],
          ['ST', 'L', K],
          ['L', 'L', 'L'],
        ],
      };
      tagged.push({ concept: 'service-poche', grid: southFront ? deepSouthGrid : flipGridVertical(deepSouthGrid) });
    }
  } else if (secondaries.length === 2 && p.bathrooms <= 2 && ratio < 0.85) {
    const [s1, s2] = secondaries;
    // Narrow-deep 3-bedroom grid (fits 8×12m, 8×14m, 9×13m rectangular footprints cleanly!)
    const deep3North: SpatialGrid = {
      cells: [
        [detached ? 'ST' : 'L', 'L', 'L', K],
        [detached ? 'ST' : 'L', 'L', 'L', 'L'],
        ['G', 'G', 'G', 'S'],
        [s2, 'G', 'R', D],
        [s1, 'G', 'A', 'A'],
        [s1, 'G', 'A', 'A'],
      ],
    };
    // Narrow-deep 3-bedroom grid (fits 8×12m, 8×14m, 9×13m rectangular footprints cleanly!)
    // Use G at (2, 2) + (3, 0..2) with wide col 2 (>= 1850mm) so A opens cleanly onto G!
    const deep3Compact: SpatialGrid = {
      cells: [
        [detached ? 'ST' : 'L', 'L', 'L', K],
        [detached ? 'ST' : 'L', 'L', 'L', 'L'],
        [s2, s2, 'G', 'S'],
        ['G', 'G', 'G', D],
        [s1, s1, 'A', 'A'],
      ],
    };
    const southFront = graph.entryFacade === 'south';
    tagged.push({ concept: 'service-poche', grid: southFront ? flipGridVertical(deep3Compact) : deep3Compact });
    tagged.push({ concept: 'axial-gallery', grid: southFront ? flipGridVertical(deep3North) : deep3North });
  }

  // Order concepts by Layer 1 SpatialIntent preference so primaryConcept is explored first!
  if (intent) {
    const order = [intent.primaryConcept, ...intent.alternateConcepts];
    const rank = (id: SpatialConceptId) => {
      const idx = order.indexOf(id);
      return idx === -1 ? 99 : idx;
    };
    tagged.sort((a, b) => rank(a.concept) - rank(b.concept));
  }
  return tagged;
}

export function generateZeroWasteBubbleGrids(
  match: AxiomMatchPlan,
  graph: SpatialTopologyGraph,
): SpatialGrid[] {
  return generateConceptBubbleGrids(match, graph).map((t) => t.grid);
}

export function solveFromBubbleGrids(
  seed: PlanArchetype,
  match: AxiomMatchPlan,
  graph: SpatialTopologyGraph,
  intent?: SpatialIntent,
  directives?: RealLayerDirectives,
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
        ['K', 'G', 'G', 'G'],
        ['B', 'B', 'G', 'S'],
        ['ST', 'ST', 'G', 'S'],
        ['L', 'L', 'L', 'L'],
      ],
    };
    if (Math.max(widthM, depthM) / Math.min(widthM, depthM) > 1.8) {
      for (const shift of sideEntry ? [reverse, !reverse] : [reverse])
        for (const mirror of [false, true]) {
          const dx = [2200, 900, 1200, 1500],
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
                'service-poche',
              )
            : compileSpatialGrid(source, dx, dy, seed, match, graph, 'service-poche');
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
        'service-poche',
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
      const dx = [3100, 1200, 1500],
        dy = [4450, 2250, 2200, 1200, 1400, 3300];
      const layout = compileSpatialGrid(
        mirrored ? mirrorGridHorizontal(source) : source,
        mirrored ? dx.reverse() : dx,
        north ? dy.reverse() : dy,
        seed,
        match,
        graph,
        'service-poche',
      );
      if (layout) all.push(layout);
    }
  }
  for (const { concept, grid } of generateConceptBubbleGrids(match, graph, intent)) {
    all.push(...optimizeSpatialGrid(grid, seed, match, graph, concept, directives));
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
