import { materialInputKey } from '@tessora/geometry';
import type { MaterialEstimate, MaterialInput } from '@tessora/geometry';
import type { MaterialConditions } from './material-conditions';
import type { StudioResult } from './studio-engine';
import { materialPatternContext } from './tile-surfaces';
import type { SurfaceProject } from './tile-surfaces';

export function materialInputFor(result: StudioResult, surfaces?: SurfaceProject, conditions?: MaterialConditions): MaterialInput {
  const options = conditions ?? result.pattern?.materialOptions ?? { kerfMm: 0, allowRotation: true };
  return {
    tile: result.tile, tiles: result.tiles, kerfMm: options.kerfMm, allowRotation: options.allowRotation,
    pattern: materialPatternContext(surfaces, result.tile, result.tiles, result.pattern?.assignments, result.zoneId),
  };
}

export async function calculateZoneMaterial(input: MaterialInput, signal: AbortSignal): Promise<MaterialEstimate> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(Error('材料核算已取消。')); return; }
    const worker = new Worker(new URL('./material-worker.ts', import.meta.url), { type: 'module' });
    const timeout = setTimeout(() => fail('本次核算超时，请重试或缩小铺贴区域。'), 20000);
    function cleanup() {
      clearTimeout(timeout);
      worker.terminate();
      signal.removeEventListener('abort', abort);
    }
    function fail(message: string) { cleanup(); reject(Error(message)); }
    function abort() { fail('材料核算已取消。'); }
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = () => fail('材料计算线程异常，请重试。');
    worker.onmessage = (event: MessageEvent<{ ok: true; result: MaterialEstimate } | { ok: false; message: string }>) => {
      const response = event.data;
      if (!response.ok) { fail(response.message); return; }
      if (response.result.inputKey !== materialInputKey(input)) { fail('材料核算版本不一致，请重新核算。'); return; }
      cleanup();
      resolve(response.result);
    };
    try {
      worker.postMessage(input);
    } catch {
      fail('材料计算暂不可用，请重试。');
    }
  });
}
