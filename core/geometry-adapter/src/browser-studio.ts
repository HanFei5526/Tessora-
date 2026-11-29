import studioWasmUrl from 'clipper2-wasm/dist/es/clipper2z.wasm?url';
import { createSpikeAdapter } from './studio-adapter';
export { spikePolicy as studioPolicy } from './studio-adapter';

export function createStudioAdapter() {
  return createSpikeAdapter(studioWasmUrl);
}
