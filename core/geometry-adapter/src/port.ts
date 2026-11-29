import type { EngineResult, Id, MultiPolygon } from '@tessora/contracts';

export interface GeometryAdapter {
  boolean(input: {
    policyId: Id;
    operation: 'intersection' | 'union' | 'difference';
    subject: MultiPolygon;
    clip: MultiPolygon;
  }): EngineResult<MultiPolygon>;
  offset(input: { policyId: Id; surface: MultiPolygon; distanceMm: number }): EngineResult<MultiPolygon>;
}
