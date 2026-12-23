export const precedentCorpus: readonly import('./precedent-corpus').FloorplanPrecedent[];
export function selectRelevantPrecedents(text: string, limit?: number, options?: {weights?:Record<string,number>;tagWeight?:number;categoryWeight?:number;aspectWeight?:number}): readonly (Omit<typeof precedentCorpus[number], 'topology'> & {
  bubbleGrid?: readonly (readonly string[])[];
  topology: Omit<typeof precedentCorpus[number]['topology'], 'nodes' | 'edges'> & {
    nodes: string[][]; edges: string[][];
  };
})[];
export { validFacade, validTopologyShape, validSpatialGrid, validSpatialIntent } from './topology-runtime.mjs';
export function validDesignGuidance(program: object): boolean;
