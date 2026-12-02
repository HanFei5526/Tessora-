import { createStudioAdapter, studioPolicy } from '@tessora/geometry-adapter';
import { createMaterialCalculator } from '@tessora/geometry';
import type { MaterialInput } from '@tessora/geometry';

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<MaterialInput>) => void) | null;
  postMessage: (value: unknown) => void;
};
scope.onmessage = event => {
  void (async () => {
    try {
      const adapter = await createStudioAdapter(async url => {
        const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw Error('几何内核加载失败。');
        return response.arrayBuffer();
      });
      const result = createMaterialCalculator(adapter, studioPolicy).calculate(event.data);
      scope.postMessage({ ok: true, result });
    } catch (error) {
      scope.postMessage({ ok: false, message: error instanceof Error ? error.message : '材料核算失败。' });
    }
  })();
};
