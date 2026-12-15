export type Id = string;
export type ModelRevision = string;
export type Point = readonly [x: number, y: number];
export type Ring = readonly Point[]; // Implicit closing edge.
export interface Polygon { readonly outer: Ring; readonly holes: readonly Ring[] }
export type MultiPolygon = readonly Polygon[];

export interface Frame {
  readonly unit: 'mm';
  readonly origin: Point;
  readonly axes: 'x-right-y-up';
  readonly angle: 'degrees-counterclockwise';
}
export type WallBoundaryRef =
  | {
      readonly kind: 'rectangular-wall-axes';
      readonly wallIds: readonly [south: Id, east: Id, north: Id, west: Id];
    }
  | {
      readonly kind: 'wall-loop';
      readonly wallIds: readonly Id[];
    };

export interface Room {
  readonly id: Id;
  readonly name?: string;
  readonly boundary: Polygon;
  readonly wallBoundary?: WallBoundaryRef;
}
export interface Wall { readonly id: Id; readonly axis: readonly [Point, Point]; readonly thickness: number }
export interface Opening { readonly id: Id; readonly wallId: Id; readonly spanMm: readonly [number, number] }
export interface ArchitecturalElement {
  readonly id: Id;
  readonly kind?: 'column';
  readonly footprint: Polygon;
  readonly role: 'reference' | 'confirmed-exclusion';
}
export interface SpatialConnection {
  readonly openingId: Id;
  readonly rooms: readonly [Id, Id | null];
  readonly threshold: Polygon;
}
export interface WallWindow extends Opening {
  readonly sillMm: number;
  readonly heightMm: number;
}

export interface FloorPlan {
  readonly windows?: readonly WallWindow[];
  readonly id: Id;
  readonly revision: ModelRevision;
  readonly frame: Frame;
  readonly rooms: readonly Room[];
  readonly walls: readonly Wall[];
  readonly openings: readonly Opening[];
  readonly elements: readonly ArchitecturalElement[];
  readonly connections: readonly SpatialConnection[];
}
export interface Project { readonly id: Id; readonly plans: readonly FloorPlan[] }

export interface TileSpec { readonly id: Id; readonly widthMm: number; readonly heightMm: number }
export interface TilingZone {
  /** Independent mode only: local delta from each room's net lower-left plus layout.offsetMm (world mm). */
  readonly roomOffsetsMm?: Readonly<Record<Id, Point>>;
  readonly id: Id;
  readonly name?: string;
  readonly roomIds: readonly Id[];
  readonly boundary?: Polygon;
  readonly connectionIds?: readonly Id[];
  readonly tileId: Id;
  readonly mode: 'independent' | 'coordinated' | 'continuous';
}
export interface DomainInput {
  readonly plan: FloorPlan;
  readonly zone: TilingZone;
  readonly designRevision: ModelRevision;
  readonly policyId: Id;
}
export interface EffectiveTilingDomain {
  readonly planId: Id;
  readonly spaceRevision: ModelRevision;
  readonly designRevision: ModelRevision;
  readonly zoneId: Id;
  readonly policyId: Id;
  readonly surface: MultiPolygon;
}
export interface LayoutParameters {
  readonly pattern: 'straight' | 'staggered';
  /** Cumulative row displacement as a fraction of physical tile width; default .5 for staggered. */
  readonly staggerRatio?: number;
  readonly angleDegrees: number;
  readonly offsetMm: Point;
  readonly jointMm: number;
}
export interface GeometryInput {
  readonly domain: EffectiveTilingDomain;
  readonly tile: TileSpec;
  readonly layout: LayoutParameters;
}
export interface InstalledComponent { readonly id: Id; readonly shape: Polygon }
export interface TileInstance {
  readonly id: Id;
  readonly grid: readonly [column: number, row: number];
  readonly tileId: Id;
  readonly localOrigin: Point;
  readonly angleDegrees: number;
  readonly nominal: Polygon;
  readonly components: readonly InstalledComponent[];
}
export interface LayoutResult {
  readonly id: Id;
  readonly input: GeometryInput;
  readonly engineVersion: string;
  readonly tiles: readonly TileInstance[];
  readonly joints: readonly (readonly [Point, Point])[];
  readonly installedAreaMm2: number;
}

export type DesignScope = { readonly kind: 'local' | 'room' | 'zone' | 'plan'; readonly id: Id };
export interface DesignObjective { readonly metricId: Id; readonly direction: 'min' | 'max' }
export interface DesignConstraint {
  readonly kind: 'hard' | 'preference';
  readonly metricId: Id;
  readonly relation: 'at-most' | 'at-least';
  readonly value: number;
  readonly unit: string;
}
export interface DesignIntent {
  readonly id: Id;
  readonly scope: DesignScope;
  readonly referenceIds: readonly Id[];
  readonly objectives: readonly DesignObjective[];
  readonly constraints: readonly DesignConstraint[];
}
export interface DesignSnapshot {
  readonly id: Id;
  readonly projectId: Id;
  readonly planId: Id;
  readonly spaceRevision: ModelRevision;
  readonly designRevision: ModelRevision;
  readonly zones: readonly TilingZone[];
  readonly intents: readonly DesignIntent[];
}
export interface EvidenceRef {
  readonly layoutId: Id;
  readonly kind: 'room' | 'opening' | 'tile' | 'component' | 'joint';
  readonly objectId: Id;
}
export type MetricValue = { readonly state: 'measured'; readonly value: number }
  | { readonly state: 'missing' | 'not-applicable' | 'invalid' | 'failed'; readonly reason: string };
export interface EvaluationResult {
  readonly layoutId: Id;
  readonly revision: ModelRevision;
  readonly scope: DesignScope;
  readonly metricId: Id;
  readonly unit: string;
  readonly value: MetricValue;
  readonly evidence: readonly EvidenceRef[];
}
export interface CandidateSolution {
  readonly id: Id;
  readonly snapshotId: Id;
  readonly layouts: readonly LayoutResult[];
  readonly evaluations: readonly EvaluationResult[];
  readonly objectiveSetId: Id;
}

export interface Issue { readonly code: string; readonly path: string; readonly message: string }
export type ValidationResult<T> = { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly Issue[] };
export type EngineResult<T> = { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly kind: 'invalid' | 'unsupported' | 'failed' | 'cancelled'; readonly issues: readonly Issue[] };
export type CalculationStatus = 'idle' | 'running' | 'ready' | 'failed' | 'cancelled';
export interface RequestVersion {
  readonly requestId: Id;
  readonly snapshotId: Id;
  readonly spaceRevision: ModelRevision;
  readonly designRevision: ModelRevision;
}
export interface CalculationRequest<T> { readonly version: RequestVersion; readonly input: T }
export interface CalculationResponse<T> { readonly version: RequestVersion; readonly result: EngineResult<T> }
export function isCurrentResponse(expected: RequestVersion, actual: RequestVersion): boolean {
  return expected.requestId === actual.requestId && expected.snapshotId === actual.snapshotId
    && expected.spaceRevision === actual.spaceRevision && expected.designRevision === actual.designRevision;
}

export type ToolPermission = 'L1-read' | 'L2-analyze' | 'L3-propose' | 'L4-apply' | 'L5-external';
export interface ToolDefinition<I, O> {
  readonly name: string;
  readonly permission: ToolPermission;
  readonly validate: (input: unknown) => ValidationResult<I>;
  readonly invoke: (request: CalculationRequest<I>) => Promise<CalculationResponse<O>>;
}
