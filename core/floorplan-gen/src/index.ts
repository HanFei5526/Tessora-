import type { AxiomMatchPlan, Courtyard, FloorPlanProposal, PlanArchetype, ResidentialProgram } from '@tessora/contracts';
import { polygonArea } from '@tessora/spatial';
import { adaptArchetype, rankSeeds } from './matcher';
import { accessible, solveGrid } from './solver';
import { compilePlan } from './compiler';
import { measurePlan } from './metrics';
import { auditArchitecturalPlan } from './audit';
import { matchDesignAxioms } from './design-knowledge';
import { decomposeResidentialProgram } from './program-parser';

export { archetypes } from './archetypes';
export { matchArchetypes } from './matcher';
export { checkProgramFeasibility } from './feasibility';
export { parseResidentialProgram, traitLabels, decomposeResidentialProgram } from './program-parser';
export { matchDesignAxioms, designAxioms } from './design-knowledge';
export { auditArchitecturalPlan, clearRectangles } from './audit';

function gardens(a: PlanArchetype, { x, y }: ReturnType<typeof solveGrid>): Courtyard[] {
  const pending = new Set(a.voidCells.map(([i, j]) => i + ',' + j));
  const result: Courtyard[] = [];
  // Tile contiguous voids into disjoint rectangles. Slits remain separate.
  for (const [i, j] of a.voidCells) {
    if (!pending.has(i + ',' + j)) continue;
    let right = i, bottom = j;
    while (pending.has(right + ',' + j)) right++;
    const full = (row: number) => {
      for (let k = i; k < right; k++) if (!pending.has(k + ',' + row)) return false;
      return true;
    };
    while (full(bottom - 1)) bottom--;
    for (let k = i; k < right; k++)
      for (let l = bottom; l <= j; l++) pending.delete(k + ',' + l);
    const boundary: Courtyard['boundary'] = {
      outer: [[x[i], y[bottom]], [x[right], y[bottom]], [x[right], y[j + 1]], [x[i], y[j + 1]]], holes: [],
    };
    const name = a.id.endsWith('pavilion-core') ? '檐廊' : a.id.endsWith('l-courtyard') ? '花园' : '庭院';
    result.push({ name, boundary, areaM2: polygonArea(boundary) / 1e6 });
  }
  return result;
}

function synthesize(seed: PlanArchetype, axiomPlan: AxiomMatchPlan): FloorPlanProposal {
  const { archetype, changes } = adaptArchetype(seed, axiomPlan);
  const grid = solveGrid(archetype, axiomPlan);
  const wide = accessible(archetype, axiomPlan.constraints);
  const { plan, details } = compilePlan(archetype, grid, wide);
  const courtyards = gardens(archetype, grid);
  const metrics = measurePlan(plan, archetype, grid.grossAreaM2, courtyards.reduce((s, r) => s + r.areaM2, 0));
  if (Math.abs(metrics.netAreaM2 - grid.netAreaM2) > 1e-6) throw Error('轴网与室内净面扣减不一致');
  const evidence = { archetype, plan, details, metrics, courtyards, axiomPlan };
  const audit = auditArchitecturalPlan(evidence);
  const failed = Object.entries(audit.checks).filter(([, ok]) => !ok);
  if (failed.length) throw new RangeError(seed.id + ' 未通过 ' + failed.map(([id]) => id).join('、'));
  const { circulationSummary } = audit;
  const { strategy, precedents } = archetype;
  const { requirements } = axiomPlan;
  if (wide) changes.push('采用 1000 mm 门洞与 1500 mm 回转尺度');
  changes.push('求解 ' + archetype.columns.length + ' 列 × ' + archetype.rows.length + ' 行轴网，墙体扣减 ' +
    (grid.grossAreaM2 - metrics.netAreaM2).toFixed(1) + ' ㎡');
  const architecturalRationale = {
    zoning: strategy, precedents, circulation: circulationSummary,
    daylight: (seed.buildingType === 'apartment' ? '东西分户墙不开窗' :
      courtyards.length ? '沿外缘与庭院择长墙开窗' : '沿外缘择长墙开窗') +
      '，共设 ' + (plan.windows?.length ?? 0) + ' 扇整窗。',
    furniture: '参考 DIN 18011 的布置思路，卧室净矩形至少 2.5 × 2.7 m，卧室和书房均留 1.8 m 实墙。' +
      (wide ? '前厅与卫浴校核 1.5 m 净空，未计洁具。' : ''),
  };
  return { ...evidence, requirements, audit, changes, strategy, circulationSummary, architecturalRationale };
}

export function generatePlan(seed: PlanArchetype, p: ResidentialProgram) {
  const match = matchDesignAxioms(decomposeResidentialProgram(p));
  if (!rankSeeds(match).some((a) => a.id === seed.id)) throw Error('需求与原型不匹配');
  return synthesize(seed, match);
}

export function expandAndSynthesizePlans(match: AxiomMatchPlan) {
  const proposals: FloorPlanProposal[] = [];
  for (const seed of rankSeeds(match)) {
    try {
      proposals.push(synthesize(seed, match));
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
    if (proposals.length === 3) break;
  }
  return proposals;
}

export function generatePlanCandidates(p: ResidentialProgram) {
  return expandAndSynthesizePlans(matchDesignAxioms(decomposeResidentialProgram(p)));
}
