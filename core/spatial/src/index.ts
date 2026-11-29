import type { DomainInput, EffectiveTilingDomain, EngineResult, FloorPlan, ValidationResult } from '@tessora/contracts';

export interface SpatialEngine {
  validatePlan(input: unknown): ValidationResult<FloorPlan>;
  buildDomain(input: DomainInput): Promise<EngineResult<EffectiveTilingDomain>>;
}
