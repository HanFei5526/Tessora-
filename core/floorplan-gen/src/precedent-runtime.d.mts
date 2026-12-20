export const precedentCorpus: readonly import('./precedent-corpus').FloorplanPrecedent[];
export function selectRelevantPrecedents(text: string, limit?: number): typeof precedentCorpus;
export function validDesignGuidance(program: object): boolean;
