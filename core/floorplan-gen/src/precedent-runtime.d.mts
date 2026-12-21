export const precedentCorpus: readonly import('./precedent-corpus').FloorplanPrecedent[];
export function selectRelevantPrecedents(text: string, limit?: number): readonly (Omit<typeof precedentCorpus[number], 'topology'> & {
  bubbleGrid?: readonly (readonly string[])[];
  topology: Omit<typeof precedentCorpus[number]['topology'], 'nodes' | 'edges'> & {
    nodes: string[][]; edges: string[][];
  };
})[];
export { validFacade, validTopologyShape, validSpatialGrid } from './topology-runtime.mjs';
export function validDesignGuidance(program: object): boolean;
