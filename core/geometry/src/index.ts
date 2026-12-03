import type { EngineResult, GeometryInput, LayoutResult } from '@tessora/contracts';

export interface TileGeometryEngine {
  calculate(input: GeometryInput): Promise<EngineResult<LayoutResult>>;
}

export { createStraightCoverageEngine } from './coverage';
export type { StraightCoverage, StraightCoverageEngine } from './coverage';
export { createMaterialCalculator, materialInputKey, materialArea } from './materials';
export type { MaterialInput, MaterialEstimate, MaterialAllocation, MaterialEntity } from './materials';

export { analyzePatternPixels, comparePatternEdges, rotatedPatternEdge, patternDirectionInMaterial, patternAnalysisVersion } from './pattern';
export type { PatternPixelImage } from './pattern';
export { textureMappingForTile, textureMappingForAllocation, applyPatternAffine } from './pattern-mapping';
