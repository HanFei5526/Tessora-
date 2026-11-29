import studioWasmUrl from 'clipper2-wasm/dist/es/clipper2z.wasm?url';
import { createSpikeAdapter } from './studio-adapter';
export { spikePolicy as studioPolicy } from './studio-adapter';

export async function createStudioAdapter(loadBinary: (url: string) => Promise<ArrayBuffer>) {
  try {
    const binary = await loadBinary(studioWasmUrl);
    return await createSpikeAdapter(studioWasmUrl, binary);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error('几何引擎加载失败，请刷新本地工作台后重试。详情：' + detail, { cause: error });
  }
}
