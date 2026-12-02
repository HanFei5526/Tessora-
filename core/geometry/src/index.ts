import type { EngineResult, GeometryInput, LayoutResult } from '@tessora/contracts';

export interface TileGeometryEngine {
  calculate(input: GeometryInput): Promise<EngineResult<LayoutResult>>;
}

export { createStraightCoverageEngine } from './coverage';
export type { StraightCoverage, StraightCoverageEngine } from './coverage';
export { createMaterialCalculator, materialInputKey, materialArea } from './materials';
export type { MaterialInput, MaterialEstimate, MaterialAllocation, MaterialEntity } from './materials';
