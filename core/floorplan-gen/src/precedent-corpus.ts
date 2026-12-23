import type { BuildingType, SpatialTopologyGraph } from '@tessora/contracts';

/** Only builtLogic documents the building. Diagrams and targets normalize it to a single storey. */
export interface FloorplanPrecedent {
  readonly patternRefs: readonly string[];
  readonly topology: SpatialTopologyGraph;
  readonly id: string;
  readonly architect: string;
  readonly work: string;
  readonly category: BuildingType;
  readonly tags: readonly string[];
  readonly source: string;
  readonly builtLogic: string;
  readonly planDiagram: string;
  readonly spatialMetrics: {
    readonly basis: string;
    readonly frontageM: number;
    readonly depthM: number;
    readonly garden: string;
    readonly netPercent: Readonly<Record<'master' | 'living' | 'diningKitchen' | 'circulation', number>>;
  };
  readonly circulationLogic: Readonly<Record<'arrival' | 'domestic' | 'private', string>>;
  readonly designLesson: string;
}

// One dependency-free runtime for the Node gateway and the browser.
export { precedentCorpus, selectRelevantPrecedents, validDesignGuidance } from './precedent-runtime.mjs';
