import { validateMaterialPattern, faceForDemand, checkPatternPlacement } from './pattern-constraints';
import type { PatternAffine, MaterialPatternContext, MultiPolygon, Point, Polygon, TileInstance, TileSpec } from '@tessora/contracts';
import type { GeometryAdapter } from '@tessora/geometry-adapter';

/** Browser port of GEO-007's containment/difference rules, not a native solver binding. */
export interface MaterialInput {
  readonly tile: TileSpec;
  readonly tiles: readonly TileInstance[];
  readonly kerfMm: number;
  readonly allowRotation: boolean;
  readonly pattern?: MaterialPatternContext;
}
interface Demand { toWorld: PatternAffine; angleDegrees:number; tileInstanceId: string; faceId?: string; id: string; shape: Polygon; area: number; full: boolean; roundingBound: number }
export interface MaterialEntity { id: string; rootId: string; shape: Polygon; faceId?: string }
export interface MaterialAllocation {
  demandId: string; sourceId: string; rootId: string; source: Polygon; piece: Polygon;
  demandToWorld?: PatternAffine;
  faceId?: string; patternSoftViolations?: readonly string[];
  rotation: number; translation: Point; loss: MultiPolygon; residuals: readonly MaterialEntity[];
}
export interface MaterialEstimate {
  inputKey: string; status: 'geometric-feasible'; stockCount: number; fullTileCount: number;
  cutPieceCount: number; cutStockCount: number; reusedPieceCount: number; areaLowerBound: number;
  installedAreaMm2: number; remainingAreaMm2: number; kerfAreaMm2: number;
  numericalAreaErrorMm2: number; numericalAreaToleranceMm2: number;
  allocations: readonly MaterialAllocation[]; remaining: readonly MaterialEntity[];
  elapsedMs: number; optimalCountProved: boolean; searchLimited: boolean;
}
interface State { available: MaterialEntity[]; allocations: MaterialAllocation[]; count: number }
const areaTolerance = 0.1; // Same mm² precision policy as the installed-geometry studio.
const coordinateQuantumMm = 1e-4;
const round = (value: number) => Math.round(value * 1e4) / 1e4;
function ringArea(ring: readonly Point[]) {
  const [ox, oy] = ring[0];
  return Math.abs(ring.reduce((sum, [x, y], i) => {
    const [a, b] = ring[(i + 1) % ring.length];
    return sum + (x - ox) * (b - oy) - (y - oy) * (a - ox);
  }, 0)) / 2;
}
export function materialArea(p: Polygon) { return ringArea(p.outer) - p.holes.reduce((sum, h) => sum + ringArea(h), 0); }
const totalArea = (polygons: MultiPolygon) => polygons.reduce((sum, p) => sum + materialArea(p), 0);
/** Shoelace perturbation bound for rounding each coordinate by at most half a grid unit.
 * |area error| <= e * Manhattan perimeter + vertexCount * e², with e = grid / 2.
 * Translation independent; a per-polygon bound, never a percentage of purchased stock.
 */
function roundingAreaBound(p: Polygon) {
  const e = coordinateQuantumMm / 2;
  return [p.outer,...p.holes].reduce((sum,ring) => sum + ring.reduce((bound,[x,y],i) => {
    const [a,b] = ring[(i+1)%ring.length];
    return bound + e*(Math.abs(a-x)+Math.abs(b-y)) + e*e;
  },0),0);
}
function bounds(p: Polygon) {
  return [Math.min(...p.outer.map(p => p[0])), Math.min(...p.outer.map(p => p[1])),
    Math.max(...p.outer.map(p => p[0])), Math.max(...p.outer.map(p => p[1]))] as const;
}
function transform(p: Polygon, rotation: number, x: number, y: number): Polygon {
  const point = ([a, b]: Point): Point => {
    const [rx, ry] = rotation === 0 ? [a,b] : rotation === 90 ? [-b,a] : rotation === 180 ? [-a,-b] : [b,-a];
    return [round(rx+x),round(ry+y)];
  };
  return { outer: p.outer.map(point), holes: p.holes.map(r => r.map(point)) };
}
function rotationComponents(angle:number):readonly [number,number] {
 const n=((angle%360)+360)%360;
 return n===0?[1,0]:n===90?[0,1]:n===180?[-1,0]:n===270?[0,-1]:[Math.cos(n*Math.PI/180),Math.sin(n*Math.PI/180)];
}
function demandsFor(input: MaterialInput): Demand[] {
 return input.tiles.flatMap(tile => {
  if(!Number.isFinite(tile.angleDegrees)||!tile.localOrigin.every(Number.isFinite))throw Error('原砖方向或原点无效。');
  const [c,s]=rotationComponents(tile.angleDegrees),[ox,oy]=tile.localOrigin;
  const local=(p:Polygon):Polygon=>{const point=([x,y]:Point):Point=>[(x-ox)*c+(y-oy)*s,-(x-ox)*s+(y-oy)*c];return {outer:p.outer.map(point),holes:p.holes.map(r=>r.map(point))};};
  return tile.components.map(component => {
    const originalLocal=local(component.shape),[x,y]=bounds(originalLocal);
    const toWorld:PatternAffine=[c,s,-s,c,ox+c*x-s*y,oy+s*x+c*y];
    return {toWorld,angleDegrees:tile.angleDegrees,tileInstanceId:tile.id,faceId:input.pattern?faceForDemand(input.pattern,tile.id):undefined,id:JSON.stringify([tile.id,component.id]),shape:transform(originalLocal,0,-x,-y),
      area:materialArea(component.shape),full:tile.components.length===1&&Math.abs(materialArea(component.shape)-input.tile.widthMm*input.tile.heightMm)<=areaTolerance,
      roundingBound:roundingAreaBound(component.shape)+roundingAreaBound(originalLocal)};
  });
 });
}
export function materialInputKey(input: MaterialInput) { return JSON.stringify(input); }

export function createMaterialCalculator(adapter: GeometryAdapter, policyId: string) {
  function boolean(operation: 'difference' | 'intersection' | 'union', subject: MultiPolygon, clip: MultiPolygon): MultiPolygon {
    const result = adapter.boolean({ policyId, operation, subject, clip });
    if (!result.ok) throw Error(result.issues.map(x => x.message).join(' / '));
    return result.value;
  }
  function offset(shape: Polygon, distanceMm: number) {
    const result = adapter.offset({ policyId, surface: [shape], distanceMm });
    if (!result.ok) throw Error(result.issues.map(x => x.message).join(' / '));
    return result.value;
  }
  function original(input: MaterialInput, count: number, faceId?: string): MaterialEntity {
    const id = `stock-${count}`;
    return { id, rootId: id, faceId, shape: { outer: [[0, 0], [input.tile.widthMm, 0],
      [input.tile.widthMm, input.tile.heightMm], [0, input.tile.heightMm]], holes: [] } };
  }
  function fits(source: Polygon, piece: Polygon) {
    return materialArea(source) + areaTolerance >= materialArea(piece) &&
      totalArea(boolean('difference', [piece], [source])) <= areaTolerance;
  }
  function options(source: MaterialEntity, demand: Demand, input: MaterialInput, limit: number) {
    if (source.faceId !== demand.faceId || materialArea(source.shape) + areaTolerance < demand.area) return [];
    const [left, bottom, right, top] = bounds(source.shape);
    const found: { rotation: number; translation: Point; piece: Polygon }[] = [];
    for (const rotation of input.allowRotation ? [0, 90, 180, 270] : [0]) {
      const rotated = transform(demand.shape, rotation, 0, 0);
      const [a, b, c, d] = bounds(rotated);
      if (c - a > right - left + 1e-4 || d - b > top - bottom + 1e-4) continue;
      const offsets = new Map<string, Point>();
      const add = (x: number, y: number) => offsets.set(`${round(x)},${round(y)}`, [round(x), round(y)]);
      add(left-a,bottom-b); add(right-c,bottom-b); add(left-a,top-d); add(right-c,top-d);
      // Bounded vertex alignment is a candidate generator, never the containment test.
      for (const [x, y] of [source.shape.outer, ...source.shape.holes].flat()) {
        for (const [px, py] of rotated.outer) { if (offsets.size >= 256) break; add(x-px,y-py); }
        if (offsets.size >= 256) break;
      }
      for (const translation of offsets.values()) {
        const piece = transform(demand.shape, rotation, ...translation);
        if (fits(source.shape, piece) && (!input.pattern || checkPatternPlacement(input.pattern,demand.tileInstanceId,source.faceId!,rotation-demand.angleDegrees,piece,fits).allowed)) found.push({ rotation, translation, piece });
        if (found.length >= limit) return found;
      }
    }
    return found;
  }
  function consume(state: State, source: MaterialEntity, demand: Demand,
    placement: ReturnType<typeof options>[number], input: MaterialInput, fresh: boolean) {
    const { piece, rotation, translation } = placement;
    const loss = input.kerfMm > 0 ? boolean('difference',
      boolean('intersection', [source.shape], offset(piece, input.kerfMm)), [piece]) : [];
    const remainder = boolean('difference', boolean('difference', [source.shape], [piece]), loss);
    const residuals = remainder.map((shape, i) => ({ id: `${source.rootId}:step-${state.allocations.length}:part-${i}`, rootId: source.rootId, faceId: source.faceId, shape }));
    if (fresh) state.count++;
    state.available = [...state.available.filter(n => n.id !== source.id), ...residuals];
    const patternSoftViolations = input.pattern ? checkPatternPlacement(input.pattern,demand.tileInstanceId,source.faceId!,rotation-demand.angleDegrees,piece,fits).softViolations : undefined;
    state.allocations.push({ demandToWorld:demand.toWorld,faceId: source.faceId, patternSoftViolations, demandId: demand.id, sourceId: source.id, rootId: source.rootId,
      source: source.shape, piece, rotation, translation, loss, residuals });
  }
  /** Independently replay every allocation; no search decisions are trusted by the receipt. */
  function verify(input: MaterialInput, allocations: readonly MaterialAllocation[]) {
    if (input.pattern) validateMaterialPattern(input.pattern,input.tile.id,input.tiles.map(t=>t.id));
    const demands = new Map(demandsFor(input).map(d => [d.id, d]));
    const live = new Map<string, MaterialEntity>();
    const seen = new Set<string>();
    const used = new Set<string>();
    const identities = new Set<string>();
    let representedInstalled = 0;
    let normalizationBound = 0;
    let partitionBound = 0;
    for (const allocation of allocations) {
      const demand = demands.get(allocation.demandId);
      if (!demand || seen.has(demand.id)) throw Error('构件遗漏或重复分配。');
      seen.add(demand.id);
      if (!live.has(allocation.sourceId)) {
        if (allocation.sourceId !== allocation.rootId || used.has(allocation.rootId) ||
            !/^stock-\d+$/.test(allocation.rootId)) throw Error('材料已消费或来源无效。');
        const source = original(input, Number(allocation.rootId.slice(6)), demand.faceId);
        live.set(source.id, source); used.add(source.id); identities.add(source.id);
      }
      const source = live.get(allocation.sourceId)!;
      if (source.faceId !== allocation.faceId || source.faceId !== demand.faceId || source.rootId !== allocation.rootId ||
          !(input.allowRotation ? [0,90,180,270] : [0]).includes(allocation.rotation)) throw Error('来源或旋转不符。');
      if (totalArea(boolean('difference', [source.shape], [allocation.source])) +
          totalArea(boolean('difference', [allocation.source], [source.shape])) > areaTolerance) throw Error('来源几何追溯不一致。');
      const piece = transform(demand.shape, allocation.rotation, ...allocation.translation);
      if(demand.angleDegrees%90!==0&&!allocation.demandToWorld)throw Error('斜铺构件缺少安装位置来源变换。');
      if(allocation.demandToWorld && (allocation.demandToWorld.length!==6||allocation.demandToWorld.some((n,i)=>!Number.isFinite(n)||Math.abs(n-demand.toWorld[i])>1e-7)))throw Error('安装位置来源变换不一致。');
      if(input.pattern){
        const check=checkPatternPlacement(input.pattern,demand.tileInstanceId,source.faceId!,allocation.rotation-demand.angleDegrees,piece,fits);
        if(!check.allowed)throw Error('材料分配不满足已确认的花纹硬约束。');
        if(JSON.stringify(check.softViolations)!==JSON.stringify(allocation.patternSoftViolations))throw Error('花纹软偏好取舍记录不一致。');
      }
      const normalization = Math.abs(demand.area-materialArea(piece));
      // Local translation and quarter-turns preserve exact area. Only grid rounding may differ.
      const demandPrecisionBound = demand.roundingBound + 1e-6;
      if (normalization > demandPrecisionBound) throw Error('材料构件与原铺贴几何不一致，请重新计算。');
      representedInstalled += materialArea(piece);
      normalizationBound += demandPrecisionBound;
      const outside = boolean('difference', [piece], [source.shape]);
      const discrepancy = totalArea(boolean('difference', [piece], [allocation.piece])) +
        totalArea(boolean('difference', [allocation.piece], [piece]));
      if (totalArea(outside) > areaTolerance || discrepancy > areaTolerance) throw Error('构件未完整包含于来源材料。');
      const loss = input.kerfMm ? boolean('difference',
        boolean('intersection', [source.shape], offset(piece, input.kerfMm)), [piece]) : [];
      const remainder = boolean('difference', boolean('difference', [source.shape], [piece]), loss);
      const localPrecisionBound = Math.max(areaTolerance,
        [source.shape,piece,...loss,...remainder].reduce((sum,p)=>sum+roundingAreaBound(p),0));
      partitionBound += localPrecisionBound;
      if (Math.abs(materialArea(source.shape) - materialArea(piece) - totalArea(loss) - totalArea(remainder)) > localPrecisionBound) throw Error('材料分配校验未通过，请重新计算。');
      if (Math.abs(totalArea(loss) - totalArea(allocation.loss)) > areaTolerance ||
          totalArea(boolean('difference', loss, allocation.loss)) > areaTolerance ||
          totalArea(boolean('difference', allocation.loss, loss)) > areaTolerance) throw Error('切缝记录不一致。');
      if (allocation.residuals.length !== remainder.length) throw Error('独立余料被合并。');
      const recorded = allocation.residuals.map(n => n.shape);
      if (totalArea(boolean('difference', remainder, recorded)) > areaTolerance ||
          totalArea(boolean('difference', recorded, remainder)) > areaTolerance) throw Error('余料几何分区不一致。');
      for (let i = 0; i < recorded.length; i++) for (let j = 0; j < i; j++) {
        if (totalArea(boolean('intersection', [recorded[i]], [recorded[j]])) > areaTolerance) throw Error('余料重复分配。');
      }
      live.delete(source.id);
      for (const residual of allocation.residuals) {
        if (identities.has(residual.id) || residual.rootId !== source.rootId || residual.faceId !== source.faceId ||
            !remainder.some(p => totalArea(boolean('difference', [p], [residual.shape])) +
              totalArea(boolean('difference', [residual.shape], [p])) <= areaTolerance)) throw Error('余料形状或身份错误。');
        live.set(residual.id, residual); identities.add(residual.id);
      }
    }
    if (seen.size !== demands.size) throw Error('存在未满足的铺贴构件。');
    const installed = [...demands.values()].reduce((sum, d) => sum + d.area, 0);
    const remaining = [...live.values()];
    const lossArea = allocations.reduce((sum, a) => sum + totalArea(a.loss), 0);
    const remainingArea = remaining.reduce((sum,n)=>sum+materialArea(n.shape),0);
    const sourceArea = used.size * input.tile.widthMm * input.tile.heightMm;
    const precisionBound = Math.max(areaTolerance,normalizationBound+partitionBound);
    const areaError = sourceArea-installed-remainingArea-lossArea;
    if (Math.abs(sourceArea-representedInstalled-remainingArea-lossArea) > Math.max(areaTolerance,partitionBound) ||
        Math.abs(areaError) > precisionBound) throw Error('材料核算校验未通过，请重新计算。');
    return { used, remaining, installed, lossArea, areaError, precisionBound };
  }

  function calculate(input: MaterialInput, budgetMs = 1200): MaterialEstimate {
    if (![input.tile.widthMm, input.tile.heightMm].every(n => Number.isFinite(n) && n > 0) ||
        !Number.isFinite(input.kerfMm) || input.kerfMm < 0) throw Error('瓷砖尺寸或切缝无效。');
    if (input.pattern) validateMaterialPattern(input.pattern,input.tile.id,input.tiles.map(t=>t.id));
    const started = Date.now();
    const demands = demandsFor(input);
    if (new Set(demands.map(d => d.id)).size !== demands.length || demands.some(d => d.area <= 0)) throw Error('构件身份或面积无效。');
    const full = demands.filter(d => d.full), cut = demands.filter(d => !d.full);
    const strategy = (order: readonly Demand[], reuse: boolean, deadline: number) => {
      const state: State = { available: [], allocations: [], count: 0 };
      for (const demand of [...full, ...order]) {
        if (reuse && Date.now() > deadline) return undefined;
        const available = reuse && !demand.full ? [...state.available].sort((a, b) => materialArea(a.shape)-materialArea(b.shape) || a.id.localeCompare(b.id)) : [];
        let found = false;
        for (const source of available) {
          const placement = options(source, demand, input, 1)[0];
          if (placement) { consume(state, source, demand, placement, input, false); found = true; break; }
        }
        if (!found) {
          const source = original(input, state.count, demand.faceId);
          const placement = options(source, demand, input, 1)[0];
          if (!placement) throw Error(input.pattern ? '需求构件无法在已确认花纹及旋转约束下放入原砖。' : '需求构件无法放入声明规格的原砖。');
          consume(state, source, demand, placement, input, true);
        }
      }
      return state;
    };
    // Complete baseline first; never return a half-assigned count when optional search expires.
    const baseline = strategy(cut, false, Infinity)!;
    let best = baseline;
    const deadline = started + Math.max(0, budgetMs);
    const orders = [[...cut].sort((a,b) => b.area-a.area || a.id.localeCompare(b.id)), [...cut], [...cut].sort((a,b) => a.area-b.area || a.id.localeCompare(b.id))];
    for (const order of orders) {
      if (Date.now() > deadline) break;
      const trial = strategy(order, true, deadline);
      if (trial && trial.count < best.count) best = trial;
    }
    // Bounded joint allocation across small cut-piece sets. Keeps alternate sources/placements,
    // rather than committing the first fitting remnant as the final global choice.
    if (cut.length > 1 && cut.length <= 24 && Date.now() < deadline) {
      const base = strategy([], false, Infinity)!;
      let beam = [base];
      for (const demand of orders[0]) {
        if (Date.now() > deadline) { beam = []; break; }
        const next: State[] = [];
        for (const state of beam) {
          const sources = [...state.available, original(input, state.count, demand.faceId)];
          for (const source of sources) {
            if (Date.now() > deadline) break;
            for (const placement of options(source, demand, input, 2)) {
              const trial: State = { count: state.count, available: [...state.available], allocations: [...state.allocations] };
              consume(trial, source, demand, placement, input, source.id === `stock-${state.count}`);
              if (trial.count <= best.count) next.push(trial);
            }
          }
        }
        beam = next.sort((a,b) => a.count-b.count || a.available.length-b.available.length).slice(0,8);
      }
      for (const trial of beam) if (trial.allocations.length === demands.length && trial.count < best.count) best = trial;
    }
    let receipt: ReturnType<typeof verify>;
    try { receipt = verify(input,best.allocations); }
    catch (error) {
      if (best === baseline) throw error;
      // A failed optional optimization cannot suppress a complete verified baseline.
      best = baseline;
      receipt = verify(input,baseline.allocations);
    }
    const fullTileCount = full.length;
    const lower = Math.ceil(Math.max(0, receipt.installed-receipt.precisionBound) / (input.tile.widthMm * input.tile.heightMm));
    return { inputKey: materialInputKey(input), status: 'geometric-feasible', stockCount: receipt.used.size,
      fullTileCount, cutPieceCount: cut.length, cutStockCount: receipt.used.size-fullTileCount,
      reusedPieceCount: best.allocations.filter(a => a.sourceId !== a.rootId).length,
      areaLowerBound: lower, installedAreaMm2: receipt.installed,
      remainingAreaMm2: receipt.remaining.reduce((sum,n) => sum+materialArea(n.shape),0), kerfAreaMm2: receipt.lossArea,
      numericalAreaErrorMm2: receipt.areaError, numericalAreaToleranceMm2: receipt.precisionBound,
      allocations: best.allocations, remaining: receipt.remaining,
      elapsedMs: Date.now()-started, optimalCountProved: lower === receipt.used.size,
      searchLimited: Date.now() > deadline };
  }
  return { calculate, verify };
}
