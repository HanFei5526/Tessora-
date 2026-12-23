import type {
  SpatialConceptId,
  TopologyAuditReport,
  ArchitecturalAudit,
  ProgramFeasibilityResult,
} from '@tessora/contracts';
export const realLayerConfig: typeof import('./real-layer-directives.json');
export interface KnowledgeCard {
  id: string;
  code: string;
  title: string;
  triggerTags: readonly string[];
  triggerScene: string;
  spatialTension: string;
  topologyGuidance: string;
  motifHints: readonly SpatialConceptId[];
}
export const spatialPrototypes: readonly { id: string; concept: SpatialConceptId; guidance: string }[];
export const knowledgeCards: readonly KnowledgeCard[];
export function selectRelevantKnowledgeCards(
  text: string,
  limit?: number,
  options?: { weights?: Record<string, number> },
): KnowledgeCard[];
export interface FailedRule {
  rule: string;
  room?: string;
  actual_mm?: number;
  required_mm?: number;
  hint?: string;
}
export function formatRepairDiagnostics(input?: {
  topology?: Pick<TopologyAuditReport, 'issues'>;
  audit?: Pick<ArchitecturalAudit, 'checks' | 'clearanceFailures'>;
  feasibility?: ProgramFeasibilityResult;
  walks?: readonly { name: string; points: readonly unknown[] }[];
  failed_rules?: readonly FailedRule[];
}): { failed_rules: FailedRule[] };
