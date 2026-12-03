import { recommendStudio } from './pattern-studio';
import { runZoneStudio, findTilingRoomIds } from './studio-engine';
import type { StudioRequest, StudioResponse } from './studio-client';
const workerScope = globalThis as unknown as {onmessage: ((event: MessageEvent<StudioRequest>) => void) | null; postMessage: (value: StudioResponse) => void};
workerScope.onmessage = event => {
  const request = event.data;
  void (async () => {
    try {
      const value = request.kind === 'recommend' ? await recommendStudio(...request.args) : request.kind === 'layout' ? await runZoneStudio(...request.args) : await findTilingRoomIds(...request.args);
      workerScope.postMessage({id:request.id,ok:true,value});
    } catch (error) {
      workerScope.postMessage({id:request.id,ok:false,message:error instanceof Error ? error.message : '计算失败'});
    }
  })();
};
