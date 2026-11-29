import type { EngineResult, GeometryInput, LayoutResult } from '@tessora/contracts';

export interface TileGeometryEngine {
  calculate(input: GeometryInput): Promise<EngineResult<LayoutResult>>;
}
