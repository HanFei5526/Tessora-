import type { FloorPlan, Point, Polygon } from './model';

export type RoomRole = 'living' | 'bedroom' | 'bathroom' | 'study' | 'kitchen' | 'hall' | 'utility' | 'dining';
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
export interface ResidentialProgram {
  /** Target sum of interior room areas, excluding wall thickness. */
  readonly areaM2: number;
  readonly bedrooms: number;
  readonly bathrooms: number;
  readonly traits: readonly LifestyleTrait[];
  readonly buildingType: BuildingType;
}
export interface GridTrack {
  readonly minMm: number;
  readonly preferredMm: number;
  readonly maxMm: number;
}
export interface ArchetypeRoom {
  readonly id: string;
  readonly role: RoomRole;
  readonly name: string;
  /** Zero-based grid cells, starting in the south-west. */
  readonly cells: readonly Point[];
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
  readonly id: string;
  readonly name: string;
  readonly buildingType: BuildingType;
  readonly strategy: string;
  readonly precedents: readonly string[];
  readonly voidCells: readonly Point[];
  readonly rangeM2: readonly [number, number];
  readonly moduleMm: 50 | 100 | 300;
  readonly columns: readonly GridTrack[];
  readonly rows: readonly GridTrack[];
  readonly rooms: readonly ArchetypeRoom[];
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
  readonly key: Exclude<keyof ResidentialProgram, 'traits'> | LifestyleTrait;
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
    readonly level: 'hard' | 'priority' | 'standard';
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
  readonly checks: Readonly<Record<AxiomId, boolean>>;
  readonly bedroomDoors: Readonly<Record<string, number>>;
  readonly entranceBuffered: boolean;
  readonly swingCollisions: number;
  readonly fragmentedWindows: number;
  readonly furnitureFeasible: boolean;
  readonly circulationSummary: CirculationSummary;
}
export interface FloorPlanProposal {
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
