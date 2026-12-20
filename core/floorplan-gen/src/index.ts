import type { FloorPlanProposal, PlanArchetype, ResidentialProgram } from '@tessora/contracts';
import { checkProgramFeasibility } from './feasibility';
import { adaptArchetype, matchArchetypes } from './matcher';
import { accessible, solveGrid } from './solver';
import { compilePlan } from './compiler';
import { measurePlan } from './metrics';

export { archetypes } from './archetypes';
export { matchArchetypes, checkProgramFeasibility };
export { parseResidentialProgram, traitLabels } from './program-parser';

export function generatePlan(seed: PlanArchetype, p: ResidentialProgram): FloorPlanProposal {
  if (
    !checkProgramFeasibility(p).feasible ||
    p.areaM2 < seed.rangeM2[0] ||
    p.areaM2 > seed.rangeM2[1] ||
    (p.family && p.family !== seed.family)
  )
    throw Error('需求与原型不匹配');
  const { archetype, changes } = adaptArchetype(seed, p);
  const grid = solveGrid(archetype, p);
  const { plan, details } = compilePlan(archetype, grid, accessible(archetype, p));
  const metrics = measurePlan(plan, archetype, grid.grossAreaM2);
  if (Math.abs(metrics.netAreaM2 - grid.netAreaM2) > 1e-6) throw Error('?????????????');
  return { archetype, changes, plan, details, metrics };
}

export function generatePlanCandidates(p: ResidentialProgram) {
  const seeds = matchArchetypes(p);
  const proposals = seeds.map((a) => generatePlan(a, p));
  // At the ends of the supported interval only one family may fit.
  // Compare opposite entrance orientations without leaving the seed's range.
  if (seeds.length === 1) {
    const a = seeds[0];
    const mirrored = generatePlan(
      {
        ...a,
        name: a.name + ' · 东入户',
        columns: [...a.columns].reverse(),
        rooms: a.rooms.map((r) => ({
          ...r,
          cells: r.cells.map(([i, j]) => [a.columns.length - 1 - i, j] as const),
        })),
      },
      p,
    );
    proposals.push({
      ...mirrored,
      plan: { ...mirrored.plan, id: a.id + '-east' },
      changes: ['东西镜像入户', ...mirrored.changes],
    });
  }
  return proposals;
}
