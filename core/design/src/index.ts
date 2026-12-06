import type { CandidateSolution, DesignSnapshot, EngineResult, EvaluationResult, EvidenceRef, Id, LayoutResult } from '@tessora/contracts';

export interface DesignEngine {
  evaluate(input: { snapshot: DesignSnapshot; layout: LayoutResult }): Promise<EngineResult<readonly EvaluationResult[]>>;
  search(input: { snapshot: DesignSnapshot; maxCandidates: number }): Promise<EngineResult<readonly CandidateSolution[]>>;
  compare(input: { snapshot: DesignSnapshot; objectiveSetId: Id; candidateIds: readonly Id[] }):
    Promise<EngineResult<{ readonly candidates: readonly CandidateSolution[]; readonly evidence: readonly EvidenceRef[] }>>;
  getEvidence(reference: EvidenceRef): Promise<EngineResult<readonly EvidenceRef[]>>;
}

export { evaluateLayout, metricIds, surfaceArea } from './metrics';
export type { EvaluationContext } from './metrics';
export { searchZone } from './search';
export type { CalculateLayout } from './search';
export { doorwaySeedOffsets } from './doorway';

export { evaluateGridContinuity } from './continuity';

export { evaluatePattern, selectDesignCandidates } from './pattern';
export { rankDesignRecommendations } from './recommendations';
export type { PatternFaceInput, PatternAssignment, PatternAdjacency, PatternRule, PatternMetric, PatternEvaluation, DesignStrategy, ComparableDesignCandidate } from './pattern';
