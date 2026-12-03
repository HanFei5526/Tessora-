import type { recommendStudio as recommend } from './pattern-studio';
import type { runZoneStudio as calculate, findTilingRoomIds as identify } from './studio-engine';
export type StudioRequest = {id:number;kind:'recommend';args:Parameters<typeof recommend>} | {id:number;kind:'layout';args:Parameters<typeof calculate>} | {id:number;kind:'rooms';args:Parameters<typeof identify>};
export type StudioResponse = {id:number;ok:true;value:Awaited<ReturnType<typeof calculate>> | string[]} | {id:number;ok:false;message:string};
let worker: Worker | undefined;
let serial = 0;
interface Job {request:StudioRequest;resolve:(value: unknown)=>void;reject:(error:Error)=>void}
let active: Job | undefined;
let queued: Job | undefined;
function start(job: Job) {
  if (!worker) {
    worker = new Worker(new URL('./studio-worker.ts',import.meta.url),{type:'module'});
    worker.onmessage = (event: MessageEvent<StudioResponse>) => {
      const response = event.data;
      if (!active || active.request.id !== response.id) return;
      if (response.ok) active.resolve(response.value); else active.reject(Error(response.message));
      active = undefined;
      const next = queued; queued = undefined;
      if (next) start(next);
    };
    worker.onerror = () => {
      active?.reject(Error('计算线程异常，请重试。'));
      queued?.reject(Error('计算线程异常，请重试。'));
      active = queued = undefined;
      worker?.terminate(); worker = undefined;
    };
  }
  active = job;
  worker.postMessage(job.request);
}
function request(kind: StudioRequest['kind'], args: StudioRequest['args']): Promise<unknown> {
  return new Promise((resolve,reject) => {
    const job = {request:{id:++serial,kind,args} as StudioRequest,resolve,reject};
    if (!active) start(job);
    else { queued?.reject(Error('计算已被较新的请求替代。')); queued = job; }
  });
}
/** At most one active computation and one latest queued request. No main-thread geometry fallback. */
export async function runZoneStudio(...args: Parameters<typeof calculate>): ReturnType<typeof calculate> {
  return await request('layout',args) as Awaited<ReturnType<typeof calculate>>;
}
export async function findTilingRoomIds(...args: Parameters<typeof identify>): ReturnType<typeof identify> {
  return await request('rooms',args) as Awaited<ReturnType<typeof identify>>;
}

export async function recommendStudio(...args:Parameters<typeof recommend>):ReturnType<typeof recommend>{return await request('recommend',args) as Awaited<ReturnType<typeof recommend>>;}
