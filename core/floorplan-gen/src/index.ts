import type {
  AxiomMatchPlan,
  Courtyard,
  FloorPlanProposal,
  PlanArchetype,
  ResidentialProgram,
} from '@tessora/contracts';
import { polygonArea } from '@tessora/spatial';
import { solveTopologyGrid } from './topology-solver';
import { extractSpatialGrid, solveFromBubbleGrids } from './grid-solver';
import { evaluateTopologyAgainstPrecedents, topologyGed } from './topology-eval';
import { validateTopologyGraph, extractPlanTopology, synthesizeProgramTopology } from './topology';
import { rankSeeds } from './matcher';
import { budgetFit, sizeWings } from './solver';
import { compilePlan } from './compiler';
import { measurePlan } from './metrics';
import { auditArchitecturalPlan } from './audit';
import { matchDesignAxioms } from './design-knowledge';
import { decomposeResidentialProgram } from './program-parser';

export * from './precedent-corpus';
export * from './topology';
export * from './topology-eval';
export * from './grid-solver';
export { validSpatialGrid } from './topology-runtime.mjs';
export { archetypes } from './archetypes';
export { matchArchetypes } from './matcher';
export { checkProgramFeasibility } from './feasibility';
export { parseResidentialProgram, traitLabels, decomposeResidentialProgram } from './program-parser';
export { matchDesignAxioms, designAxioms } from './design-knowledge';
export { auditArchitecturalPlan, clearRectangles } from './audit';

function synthesize(seed: PlanArchetype, axiomPlan: AxiomMatchPlan): FloorPlanProposal {
  const baseline = solve(seed, axiomPlan, {});
  if (!axiomPlan.program.designReasoning) return baseline;
  const { bias, error } = budgetFit(baseline);
  if (!error) return baseline;
  // Never lose an otherwise viable seed to a budget. Compare only audited
  // candidates, shrinking the offset if clearances or shared walls bind.
  let best = baseline;
  let residual = error;
  for (const weight of [1, 0.5]) {
    const offsets = Object.fromEntries(Object.entries(bias).map(([id, n]) => [id, n * weight]));
    try {
      const proposal = solve(seed, axiomPlan, offsets);
      const fit = budgetFit(proposal);
      if (fit.error < residual) {
        best = proposal;
        residual = fit.error;
      }
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
    }
  }
  return {
    ...best, changes: [...best.changes, best === baseline
      ? '房间预算受净空和共墙限制，保留原分翼尺度'
      : '按功能预算微调分翼，复核套内净面积与门窗净空']
  };
}

function solve(seed: PlanArchetype, axiomPlan: AxiomMatchPlan, bias: Record<string, number>): FloorPlanProposal {
  const sizeAt = (scale: number, dayScale = scale) => sizeWings(seed, axiomPlan, scale, dayScale, bias);
  const target = axiomPlan.program.areaM2;
  let low = 0.55,
    high = 1.8;
  for (let i = 0; i < 12; i++) {
    const scale = (low + high) / 2;
    if (sizeAt(scale).estimate < target) low = scale;
    else high = scale;
  }
  // The cheap wall allowance only brackets a solution. Correct the day
  // wing independently from actual net polygons, keeping both suites fixed.
  let failure;
  for (const delta of [0, 0.005, -0.005, 0.01, -0.01, 0.015, -0.015, 0.02, -0.02]) {
    const size = sizeAt(high + delta);
    if (Math.abs(size.estimate / target - 1) > 0.055) continue;
    try {
      const first = evaluate(size, axiomPlan);
      const error = target - first.metrics.netAreaM2;
      if (Math.abs(error) < 0.4) return first;
      const day = first.metrics.rooms
        .filter((r) => ['L', 'K'].includes(r.id))
        .reduce((n, r) => n + r.areaM2, 0);
      const adjusted = (high + delta) * Math.sqrt(1 + error / day);
      try {
        const next = evaluate(sizeAt(high + delta, adjusted), axiomPlan);
        return Math.abs(target - next.metrics.netAreaM2) < Math.abs(error) ? next : first;
      } catch (e) {
        if (!(e instanceof RangeError)) throw e;
        return first;
      }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      failure ??= error;
    }
  }
  throw failure ?? new RangeError(seed.id + ' 无法满足净面积与房间尺度');
}

function evaluate(
  { archetype, grossAreaM2, spatialGrid }: ReturnType<typeof sizeWings> & { spatialGrid?: import('@tessora/contracts').SpatialGrid },
  axiomPlan: AxiomMatchPlan,
): FloorPlanProposal {
  const wide = axiomPlan.constraints.accessible;
  const { plan, details } = compilePlan(archetype, wide);
  const courtyards: Courtyard[] = archetype.gardens.map((boundary) => {
    return { name: '花园', boundary, areaM2: polygonArea(boundary) / 1e6 };
  });
  const metrics = measurePlan(
    plan,
    archetype,
    grossAreaM2,
    courtyards.reduce((s, r) => s + r.areaM2, 0),
  );
  const changes = [
    axiomPlan.constraints.kitchen === 'open' ? '客餐厨与门厅一体敞开，靠家具分区' : '门厅与客餐厅一体敞开，独立明厨紧邻用餐区',
    '按 50 mm 模数调整各翼，扣除墙体 ' + (grossAreaM2 - metrics.netAreaM2).toFixed(1) + ' ㎡',
  ];
  const evidence = { archetype, plan, details, metrics, courtyards, axiomPlan };
  const audit = auditArchitecturalPlan(evidence);
  const failed = Object.entries(audit.checks).filter(([, ok]) => !ok);
  if (failed.length) throw new RangeError(archetype.id + ' 未通过 ' + failed.map(([id]) => id).join('、'));
  const { circulationSummary } = audit;
  const { strategy, precedents } = archetype;
  const { requirements } = axiomPlan;
  for (const r of archetype.rooms.filter((r) => ['W', 'N', 'P', 'R'].includes(r.id)))
    changes.push('分翼布置' + r.name);
  if (audit.showerReserve) changes.push('客卫东侧预留 850 mm 无门槛淋浴带，与门扇错开。回转校核按空房净面计算');
  if (wide) changes.push('采用 1000 mm 门洞与 1500 mm 回转尺度');
  const architecturalRationale = {
    zoning: strategy,
    precedents,
    circulation: circulationSummary,
    daylight:
      (archetype.buildingType === 'apartment'
        ? '东西分户墙不开窗'
        : courtyards.length
          ? '沿外缘与庭院择长墙开窗'
          : '沿外缘择长墙开窗') +
      '，共设 ' +
      (plan.windows?.length ?? 0) +
      ' 扇整窗。',
    furniture:
      '南向主卧为最大卧室，次卧净矩形至少 2.9 × 3.0 m，卧室和书房均留 1.8 m 实墙。' +
      (wide ? '前厅与卫浴校核 1.5 m 净空，未计洁具。' : ''),
  };
  const topologyGraph = extractPlanTopology(evidence);
  const topologyAudit = validateTopologyGraph(topologyGraph, axiomPlan.program);
  const topologyGed = evaluateTopologyAgainstPrecedents(topologyGraph, archetype.buildingType);
  const resolvedGrid = spatialGrid ?? extractSpatialGrid(archetype);
  return {
    ...evidence, requirements, audit, changes, strategy, circulationSummary, architecturalRationale,
    topologyGraph, topologyAudit, topologyGed,
    ...(resolvedGrid ? { spatialGrid: resolvedGrid } : {}),
  };

}

export function generatePlan(seed: PlanArchetype, p: ResidentialProgram) {
  const match = matchDesignAxioms(decomposeResidentialProgram(p));
  if (!rankSeeds(match).some((a) => a.id === seed.id)) throw Error('需求与原型不匹配');
  // Preserve the calibrated, explicitly selected catalogue samples. Directional,
  // wide-site and graph requests always use the audited candidate competition.
  if (!p.entryFacade && !p.topologyGraph && !p.spatialGrid && (!p.footprintM || p.footprintM.widthM / p.footprintM.depthM <= 1.45))
    return synthesize(seed, match);
  const result = choose(seed, match);
  if (!result) throw new RangeError('找不到满足拓扑与净空的方案');
  return result;
}

function choose(seed: PlanArchetype, match: AxiomMatchPlan) {
  const p = match.program;
  const graph = p.topologyGraph ?? synthesizeProgramTopology(p, match.constraints);
  if (!validateTopologyGraph(graph, p).ok) return;
  let best: FloorPlanProposal | undefined;
  let min = Infinity;
  function consider(build: () => FloorPlanProposal) {
    try {
      const proposal = build();
      const { metrics: m, topologyGed: ged, topologyGraph: actual, topologyAudit: report } = proposal;
      if (!report?.ok || !ged || !actual || actual.entryFacade !== graph.entryFacade) return;
      if (p.buildingType === 'detached' && !m.rooms.some(r => r.role === 'stair' && r.windowIds.length)) return;
      if (match.constraints.kitchen !== 'open' && !report.metrics.ringLoopCount) return;
      const axes = proposal.plan.walls.flatMap(w => w.axis);
      const maxX = Math.max(...axes.map(v => v[0])), maxY = Math.max(...axes.map(v => v[1]));
      const ratio = maxX / maxY;
      const shapeError = p.footprintM ? Math.abs(Math.log(ratio * p.footprintM.depthM / p.footprintM.widthM)) : 0;
      const facadePenalty = graph.nodes.reduce((sum, n) => {
        if (!n.preferredFacades?.length) return sum;
        const room = proposal.archetype.rooms.find(r => r.id === n.id);
        if (!room) return sum;
        const hits = n.preferredFacades.some(f => room.boxes.some(([x, y, u, v]) =>
          ({ north: v === maxY, south: y === 0, east: u === maxX, west: x === 0 })[f]));
        return sum + (hits ? 0 : 1.5);
      }, 0);
      const corrSet = new Set((proposal.archetype.corridorBoxes ?? []).map(b => b.join()));
      const lOnly = proposal.archetype.rooms[0].boxes.filter(b => !corrSet.has(b.join()));
      const lArea = lOnly.reduce((s, [x, y, u, v]) => s + (u - x) * (v - y), 0);
      const lBox = lOnly.length
        ? (Math.max(...lOnly.map(b => b[2])) - Math.min(...lOnly.map(b => b[0])))
          * (Math.max(...lOnly.map(b => b[3])) - Math.min(...lOnly.map(b => b[1])))
        : 1;
      const wastePenalty = (1 - lArea / Math.max(1, lBox)) * 2.5;
      // Resident Laws 2 & 5: reward high served-space ratio, tightly packed auxiliary core, and staggered K/S doors!
      const servedNet = m.rooms
        .filter(r => ['living', 'bedroom', 'study', 'dining'].includes(r.role))
        .reduce((s, r) => s + r.areaM2, 0);
      const servedPenalty = Math.max(0, 0.72 - servedNet / Math.max(1, m.netAreaM2)) * 4;
      const ksDoorPenalty = (() => {
        const mid = (oid: string) => {
          const o = proposal.plan.openings.find(v => v.id === oid);
          const w = o && proposal.plan.walls.find(v => v.id === o.wallId);
          if (!o || !w) return undefined;
          const c = (o.spanMm[0] + o.spanMm[1]) / 2;
          return w.axis[0][0] === w.axis[1][0] ? [w.axis[0][0], w.axis[0][1] + c] : [w.axis[0][0] + c, w.axis[0][1]];
        };
        const kDoors = proposal.plan.connections.filter(c => c.rooms.includes('K')).map(c => mid(c.openingId)).filter(Boolean) as number[][];
        const sDoors = proposal.plan.connections.filter(c => c.rooms.includes('S')).map(c => mid(c.openingId)).filter(Boolean) as number[][];
        for (const [kx, ky] of kDoors) for (const [sx, sy] of sDoors)
          if (Math.hypot(kx - sx, ky - sy) < 1350) return 1.2;
        return 0;
      })();
      const score = 5 * shapeError + Math.abs(m.netAreaM2 / p.areaM2 - 1) * 10 + m.corridorRatio * 2 + wastePenalty + servedPenalty + ksDoorPenalty + facadePenalty + ged.normalizedGed
        + topologyGed(actual, graph).normalizedGed + (actual.envelope === graph.envelope ? 0 : 1)
        + (p.designReasoning ? budgetFit(proposal).error : 0);
      if (score < min) { min = score; best = proposal; }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  const oriented = p.entryFacade ? match : { ...match, program: { ...p, entryFacade: graph.entryFacade } };
  // 1) Try template-free bubble-to-grid solver FIRST (DeepSeek's custom spatialGrid + local zero-waste bubble grids).
  let gridHits = 0;
  for (const size of solveFromBubbleGrids(seed, match, graph)) {
    const prev = best;
    consider(() => evaluate(size, match));
    if (best !== prev) gridHits++;
    if (gridHits >= 4) break;
  }
  // 2) Compete with calibrated legacy/axial candidates so courtyard & edge cases never regress.
  consider(() => synthesize(seed, oriented));
  let count = 0;
  for (const size of solveTopologyGrid(seed, match, graph)) {
    consider(() => evaluate(size, match));
    if (best && ++count >= 3) break;
  }
  return best;
}

export function expandAndSynthesizePlans(match: AxiomMatchPlan) {
  const proposals: FloorPlanProposal[] = [];
  for (const seed of rankSeeds(match)) {
    try {
      const candidate = choose(seed, match);
      if (candidate) proposals.push(candidate);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
    if (proposals.length === 3) break;
  }
  const requested = match.program.topologyGraph;
  if (requested) proposals.sort((a, b) => {
    const distance = (q: FloorPlanProposal) => Number(q.archetype.id !== match.program.preferredStrategy) * 2
      + Number(q.topologyGraph!.envelope !== requested.envelope)
      + topologyGed(q.topologyGraph!, requested).normalizedGed;
    return distance(a) - distance(b);
  });
  return proposals;
}

export function generatePlanCandidates(p: ResidentialProgram) {
  return expandAndSynthesizePlans(matchDesignAxioms(decomposeResidentialProgram(p)));
}
