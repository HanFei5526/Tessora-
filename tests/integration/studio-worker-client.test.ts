import { afterEach, expect, it, vi } from 'vitest';
import { fixtures } from '@tessora/fixtures';
afterEach(()=>{vi.unstubAllGlobals();vi.resetModules();});
it('keeps only the latest queued calculation and ignores mismatched worker responses',async()=>{
  const sent: {id:number}[]=[];
  let instance: Fake;
  class Fake {
    onmessage?: (event:{data:unknown})=>void;
    onerror?: ()=>void;
    constructor(){instance=this;}
    postMessage(value:{id:number}){sent.push(value);}
    terminate(){}
  }
  vi.stubGlobal('Worker',Fake);
  const {findTilingRoomIds}=await import('../../apps/web/src/studio-client');
  const f=fixtures[0].input;
  const first=findTilingRoomIds(f.plan,f.plan.rooms[0].boundary);
  const replaced=findTilingRoomIds(f.plan,f.plan.rooms[0].boundary).catch(error=>error.message);
  const latest=findTilingRoomIds(f.plan,f.plan.rooms[0].boundary);
  expect(sent).toHaveLength(1);
  expect(await replaced).toContain('替代');
  instance!.onmessage!({data:{id:-1,ok:true,value:['wrong']}});
  instance!.onmessage!({data:{id:sent[0].id,ok:true,value:['first']}});
  expect(await first).toEqual(['first']);
  expect(sent).toHaveLength(2);
  instance!.onmessage!({data:{id:sent[1].id,ok:true,value:['latest']}});
  expect(await latest).toEqual(['latest']);
});
