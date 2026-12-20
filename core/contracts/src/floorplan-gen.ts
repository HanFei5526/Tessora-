import type { FloorPlan, Point } from './model';

export type RoomRole = 'living' | 'bedroom' | 'bathroom' | 'study' | 'kitchen' | 'hall' | 'utility' | 'dining';
export type LifestyleTrait =
  | 'open-kitchen'
  | 'heavy-cooking'
  | 'elderly-accessible'
  | 'work-from-home'
  | 'frequent-hosting';
export type PlanFamily = 'CN' | 'CH' | 'DE';
export interface ResidentialProgram {
  /** Target sum of interior room areas, excluding wall thickness. */
  readonly areaM2: number;
  readonly bedrooms: number;
  readonly bathrooms: number;
  readonly traits: readonly LifestyleTrait[];
  readonly family?: PlanFamily;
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
  readonly alignAxisId?: string;
}
export interface PlanArchetype {
  readonly id: string;
  readonly name: string;
  readonly family: PlanFamily;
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
export interface FloorPlanProposal {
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
