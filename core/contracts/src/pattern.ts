import type { Point, Polygon } from './model';

export type QuarterTurn = 0 | 90 | 180 | 270;
export type PatternEdge = 'top' | 'right' | 'bottom' | 'left';
export type PatternRGB = readonly [number, number, number];
export type PatternInformationSource = 'image-inferred' | 'user-confirmed' | 'manufacturer';
/** Derived visual evidence, never automatically a material or installation constraint. */
export interface PatternFaceFeatures {
  readonly faceId: string;
  readonly analysisVersion: string;
  readonly widthPx: number;
  readonly heightPx: number;
  /** Axis angle in pixel X-right/Y-down coordinates, not a physical installation angle. */
  readonly dominantDirectionDeg: number | null;
  readonly directionStrength: number;
  readonly gradientEnergy: number;
  /** Algorithmic evidence strength; not a calibrated probability of correct material classification. */
  readonly confidence: number;
  readonly source: 'image-inferred';
  readonly edgeSamples: Readonly<Record<PatternEdge, readonly PatternRGB[]>>;
  readonly rotationSimilarity: Readonly<Record<QuarterTurn, number>>;
  readonly continuity: 'unknown';
}
export interface DeclaredPatternDirection {
  readonly directionDeg: number;
  readonly source: 'user-confirmed' | 'manufacturer';
  readonly confirmed: boolean;
}
export interface PatternMaterialFace {
  readonly faceId: string;
  readonly tileSpecId: string;
  readonly resourceId: string;
  readonly features?: PatternFaceFeatures;
  /** Angle in original material X-right/Y-up coordinates. Image inference is stored separately. */
  readonly declaredDirection?: DeclaredPatternDirection;
}
export type PatternConstraintRule =
  | { readonly kind: 'face'; readonly faceId: string }
  | { readonly kind: 'rotation'; readonly allowedRotationsDeg: readonly QuarterTurn[] }
  | { readonly kind: 'direction'; readonly directionDeg: number; readonly toleranceDeg: number }
  | { readonly kind: 'source-region'; readonly region: Polygon }
  | { readonly kind: 'continuous-pair'; readonly otherTileInstanceId: string; readonly relationId: string };
export interface PatternConstraintRecord {
  readonly id: string;
  readonly strength: 'hard' | 'soft';
  readonly source: PatternInformationSource;
  readonly confirmed: boolean;
  readonly tileInstanceIds?: readonly string[];
  readonly rule: PatternConstraintRule;
}
export interface PatternSeamRelation {
  readonly id: string;
  readonly firstFaceId: string;
  readonly firstEdge: PatternEdge;
  readonly secondFaceId: string;
  readonly secondEdge: PatternEdge;
  readonly source: 'user-confirmed' | 'manufacturer';
  readonly confirmed: boolean;
}
export interface MaterialPatternContext {
  readonly revision: string;
  readonly faces: readonly PatternMaterialFace[];
  readonly defaultFaceId: string;
  readonly assignments?: readonly { readonly tileInstanceId: string; readonly faceId: string }[];
  readonly constraints: readonly PatternConstraintRecord[];
  readonly seamRelations?: readonly PatternSeamRelation[];
}
export type PatternAffine = readonly [number, number, number, number, number, number];
export interface PatternTextureMapping {
  readonly origin: 'original-tile-mm-bottom-left';
  readonly uvOrigin: 'image-top-left';
  readonly rootId?: string;
  readonly faceId?: string;
  readonly widthMm: number;
  readonly heightMm: number;
  /** Material mm, Y-up -> world mm, Y-up. No reflection. */
  readonly sourceToWorld: PatternAffine;
  /** Image drawn at (0,0,widthMm,heightMm), Y-down -> world mm, Y-up. */
  readonly imageToWorld: PatternAffine;
  readonly sourceRegion: Polygon;
  readonly sourceUV: { readonly outer: readonly Point[]; readonly holes: readonly (readonly Point[])[] };
}
