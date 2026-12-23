import type { FloorPlan, Polygon } from './model';

export type RoomRole = 'living' | 'bedroom' | 'bathroom' | 'study' | 'kitchen' | 'hall' | 'utility' | 'dining' | 'stair';
export type LifestyleTrait =
  | 'courtyard'
  | 'multi-generational'
  | 'sightline-order'
  | 'open-kitchen'
  | 'heavy-cooking'
  | 'elderly-accessible'
  | 'work-from-home'
  | 'frequent-hosting';
export type BuildingType = 'detached' | 'apartment';
export type PlanShape = 'rectangular' | 'l-shape' | 'u-shape';
export type SpatialConceptId =
  | 'island-core'
  | 'axial-gallery'
  | 'service-poche'
  | 'light-slit'
  | 'z-meander'
  | 'courtyard-pavilion';
export type CirculationPatternId =
  | 'ring-loop'
  | 'linear-axis'
  | 'l-bend'
  | 'z-meander'
  | 'cross-slit';
export interface SpatialIntent {
  readonly primaryConcept: SpatialConceptId;
  readonly alternateConcepts: readonly SpatialConceptId[];
  readonly circulationPattern?: CirculationPatternId;
  readonly arrivalExperience: string;
  readonly sightlineAxis: string;
  readonly spatialDelight: string;
  readonly preferredCoreStyle: 'island' | 'poche-spine' | 'split-wings' | 'courtyard-wrap';
  readonly thresholdPrivacy: 'buffered-turn' | 'gallery-axis' | 'direct-open';
}
export interface RealLayerDirectives {
  readonly profile?: 'standard' | 'accessible_aging_in_place';
  readonly corridorClearWidthMinMm?: number;
  readonly entryDoorClearWidthMinMm?: number;
  readonly bedroomDoorClearWidthMinMm?: number;
  readonly bathDoorClearWidthMinMm?: number;
  readonly wheelchairTurnDiameterMm?: number;
  readonly humanHalfWidthMm?: number;
  readonly bedSideClearMinMm?: number;
  readonly counterDepthMm?: number;
  readonly minKitchenAisleMm: number;
  readonly minLivingWidthMm: number;
  readonly minDiningClearMm: number;
  readonly requireQuietBedroomFromStair: boolean;
  readonly requireStaggeredKitchenBath: boolean;
  readonly requireDirectCourtyardAccess: boolean;
  readonly preferRingCirculation: boolean;
  readonly preferSingleDoorKitchen: boolean;
  readonly guidanceNotes: readonly string[];
}
export type RoomBudgetKey = 'master' | 'living' | 'dining' | 'kitchen' | 'secondaryBedroom' | 'study' | 'bathroom';
export type FacadeDirection = 'north' | 'south' | 'east' | 'west';
export type TopologyZone = 'public' | 'private' | 'service' | 'circulation' | 'outdoor';
export type TopologyGroup = 'master-suite' | 'service-core' | 'public-hall' | 'bedroom-wing' | 'courtyard';
export type TopologyEdgeKind = 'door' | 'portal' | 'open' | 'ring' | 'entry';
export interface TopologyNode {
  readonly id: string;
  readonly role: RoomRole;
  readonly name: string;
  readonly zone: TopologyZone;
  readonly group?: TopologyGroup;
  readonly targetAreaM2: number;
  readonly daylight: 'required' | 'preferred' | 'none';
  readonly preferredFacades?: readonly FacadeDirection[];
  readonly aspectMax?: number;
}
export interface TopologyEdge {
  readonly from: string;
  readonly to: string | 'exterior';
  readonly kind: TopologyEdgeKind;
  readonly facade?: FacadeDirection;
  readonly weight?: number;
}
export interface SpatialTopologyGraph {
  readonly entryFacade: FacadeDirection;
  readonly envelope: PlanShape;
  readonly nodes: readonly TopologyNode[];
  readonly edges: readonly TopologyEdge[];
  readonly circulationLoops?: readonly (readonly string[])[];
}
export interface TopologyAuditReport {
  readonly ok: boolean;
  readonly issues: readonly { code: string; message: string; nodeIds?: readonly string[] }[];
  readonly metrics: {
    ringLoopCount: number;
    privateBuffered: boolean;
    masterSuiteEnclosed: boolean;
    serviceCoreConsolidated: boolean;
    stairPresent: boolean;
    masterPrivacyDepth?: number;
    servedAreaShare?: number;
    livingLeafClean?: boolean;
  };
}
export interface TopologyGedResult {
  readonly ged: number;
  readonly normalizedGed: number;
  readonly matchedPrecedentId: string;
  readonly matchedWork: string;
  readonly breakdown: {
    nodeInsert: number; nodeDelete: number; nodeRelabel: number;
    edgeInsert: number; edgeDelete: number; edgeRelabel: number;
  };
}
export interface SpatialGrid {
  /** North-to-South rows of room IDs ('L','G','A','B','C','F','W','K','S','D','R','T','ST','OUT'). */
  readonly cells: readonly (readonly string[])[];
  readonly colWeights?: readonly number[];
  readonly rowWeights?: readonly number[];
}
export interface ResidentialProgram {
  /** Explicit single-level brief. Existing multi-level detached projects keep their stair. */
  readonly singleStorey?: boolean;
  /** Absent for legacy proportion hints. Fit derives net area, limit also enforces an explicit net target. */
  readonly footprintMode?: 'fit' | 'limit';
  readonly entryFacade?: FacadeDirection;
  readonly topologyGraph?: SpatialTopologyGraph;
  readonly spatialGrid?: SpatialGrid;
  readonly spatialIntent?: SpatialIntent;
  readonly planShape?: PlanShape;
  readonly footprintM?: { readonly widthM: number; readonly depthM: number };
  readonly preferredStrategy?: 'detached-l-garden' | 'detached-u-courtyard' | 'detached-compact-villa'
    | 'apt-balanced-through' | 'apt-compact-home';
  readonly designReasoning?: {
    readonly spatialSimulation?: readonly string[];
    readonly summary: string;
    readonly circulationPlan: string;
    readonly referencedPrecedents: readonly string[];
    /** Net targets per room, not totals across repeated rooms. */
    readonly roomBudgetsM2: Partial<Record<RoomBudgetKey, number>>;
  };
  /** Target sum of interior room areas, excluding wall thickness. */
  readonly areaM2: number;
  readonly bedrooms: number;
  readonly bathrooms: number;
  readonly traits: readonly LifestyleTrait[];
  readonly buildingType: BuildingType;
}
export type WingBox = readonly [x0: number, y0: number, x1: number, y1: number];
export interface ArchetypeRoom {
  readonly id: string;
  readonly role: RoomRole;
  readonly name: string;
  /** Non-overlapping wall-axis boxes in mm, south-west origin. */
  readonly boxes: readonly WingBox[];
}
export interface MutablePartition {
  readonly between: readonly [string, string];
  readonly removeFor: LifestyleTrait;
}
export interface ArchetypeOpening {
  readonly id: string;
  readonly between: readonly [string, string | null];
  readonly anchor?: 'start' | 'end' | 'center';
  readonly alignAxisId?: string;
}
export interface PlanArchetype {
  readonly entryFacade?: FacadeDirection;
  readonly id: string;
  readonly name: string;
  readonly buildingType: BuildingType;
  readonly strategy: string;
  readonly precedents: readonly string[];
  readonly bedroomRange: readonly [number, number];
  readonly bathroomRange: readonly [number, number];
  readonly gardens: readonly Polygon[];
  readonly rangeM2: readonly [number, number];
  readonly moduleMm: 50 | 100 | 300;
  readonly rooms: readonly ArchetypeRoom[];
  readonly corridorBoxes?: readonly WingBox[];
  readonly partitions: readonly MutablePartition[];
  readonly openings: readonly ArchetypeOpening[];
  readonly affinity: readonly LifestyleTrait[];
}
export interface FloorPlanMetrics {
  readonly courtyardAreaM2: number;
  readonly grossAreaM2: number;
  readonly netAreaM2: number;
  readonly corridorRatio: number;
  /** Fraction of net area belonging to rooms with an external window. */
  readonly daylightRatio: number;
  readonly sightAxes: readonly { readonly openingIds: readonly string[]; readonly lengthMm: number }[];
  readonly rooms: readonly {
    readonly id: string;
    readonly role: RoomRole;
    readonly areaM2: number;
    readonly widthMm: number;
    readonly depthMm: number;
    readonly windowIds: readonly string[];
  }[];
}
export type AxiomId = 'AX-1' | 'AX-2' | 'AX-3' | 'AX-4' | 'AX-5' | 'AX-6' | 'AX-7' | 'AX-8';
export interface ProgramRequirement {
  readonly key: Exclude<keyof ResidentialProgram, 'traits' | 'preferredStrategy' | 'designReasoning' | 'planShape' | 'footprintM'> | LifestyleTrait;
  readonly label: string;
}
export interface ProgramDecomposition {
  readonly program: ResidentialProgram;
  readonly requirements: readonly ProgramRequirement[];
}
export interface AxiomMatchPlan extends ProgramDecomposition {
  readonly axioms: readonly {
    readonly id: AxiomId;
    readonly name: string;
    readonly level: 'priority' | 'standard';
    readonly requirements: readonly ProgramRequirement['key'][];
    readonly directives: readonly string[];
    readonly precedents: readonly string[];
  }[];
  readonly constraints: {
    readonly courtyard: boolean;
    readonly accessible: boolean;
    readonly kitchen: 'open' | 'closed' | 'default';
    readonly study: boolean;
    readonly splitSuites: boolean;
    readonly hosting: boolean;
    readonly gallery: boolean;
  };
}
export interface Courtyard {
  readonly name: string;
  readonly boundary: Polygon;
  readonly areaM2: number;
}
export interface CirculationSummary {
  readonly public: readonly string[];
  readonly domestic: readonly string[];
  readonly private: readonly (readonly string[])[];
  readonly connected: boolean;
}
export interface ArchitecturalAudit {
  readonly clearanceFailures?: readonly { rule:string; room:string; actual_mm:number; required_mm:number }[];
  readonly checks: Readonly<Record<'site' | 'suite' | 'sleep' | 'day' | 'traffic' | 'privacy' | 'doors' | 'windows' | 'area' | 'routes', boolean>>;
  readonly bedroomDoors: Readonly<Record<string, number>>;
  readonly entranceBuffered: boolean;
  /** Planning allowance only. No fixture or new wall is committed. */
  readonly showerReserve?: WingBox;
  readonly swingCollisions: number;
  readonly fragmentedWindows: number;
  readonly furnitureFeasible: boolean;
  readonly circulationSummary: CirculationSummary;
}
export interface FloorPlanProposal {
  readonly topologyGraph?: SpatialTopologyGraph;
  readonly topologyAudit?: TopologyAuditReport;
  readonly topologyGed?: TopologyGedResult;
  readonly spatialGrid?: SpatialGrid;
  readonly spatialConcept?: SpatialConceptId;
  readonly circulationPattern?: CirculationPatternId;
  readonly conceptLabel?: string;
  readonly spatialIntent?: SpatialIntent;
  readonly realLayerDirectives?: RealLayerDirectives;
  readonly requirements: readonly ProgramRequirement[];
  readonly axiomPlan: AxiomMatchPlan;
  readonly audit: ArchitecturalAudit;
  readonly strategy: string;
  readonly courtyards: readonly Courtyard[];
  readonly circulationSummary: CirculationSummary;
  readonly architecturalRationale: {
    readonly zoning: string;
    readonly precedents: readonly string[];
    readonly circulation: CirculationSummary;
    readonly daylight: string;
    readonly furniture: string;
  };
  readonly archetype: PlanArchetype;
  readonly plan: FloorPlan;
  readonly details: Readonly<
    Record<
      string,
      Readonly<{
        height?: number;
        base?: number;
        flip?: boolean;
        reverse?: boolean;
        frame?: number;
      }>
    >
  >;
  readonly metrics: FloorPlanMetrics;
  readonly changes: readonly string[];
}
export interface ProgramFeasibilityResult {
  readonly feasible: boolean;
  readonly suggestions: readonly string[];
}
