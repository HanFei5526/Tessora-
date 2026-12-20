import type { AxiomMatchPlan, ResidentialProgram } from '@tessora/contracts';
import { archetypes } from './archetypes';
import { checkProgramFeasibility, supports } from './feasibility';
import { matchDesignAxioms } from './design-knowledge';
import { decomposeResidentialProgram } from './program-parser';

export function rankSeeds({ program: p, constraints: c }: AxiomMatchPlan) {
  if (!checkProgramFeasibility(p).feasible) return [];
  const score = (a: (typeof archetypes)[number]) =>
    a.affinity.filter((t) => p.traits.includes(t)).length +
    (c.splitSuites && a.id === 'detached-u-courtyard' ? 3 : 0);
  return archetypes.filter((a) => supports(a, p)).sort((a, b) =>
    Number(b.id === p.preferredStrategy) - Number(a.id === p.preferredStrategy) || score(b) - score(a),
  );
}

export function matchArchetypes(p: ResidentialProgram) {
  return rankSeeds(matchDesignAxioms(decomposeResidentialProgram(p)));
}
