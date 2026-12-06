import {it,expect,vi} from 'vitest';
import {fixtures} from '@tessora/fixtures';
import {validateTilingZone} from '@tessora/contracts';
import type {TilingZone} from '@tessora/contracts';
vi.mock('@tessora/geometry-adapter',async()=>{const {createSpikeAdapter,spikePolicy}=await import('@tessora/geometry-adapter/experimental');return {createStudioAdapter:()=>createSpikeAdapter(),studioPolicy:spikePolicy};});
import {runZoneStudio} from '../../apps/web/src/studio-engine';
const f=fixtures[4],z:TilingZone={id:'multi',tileId:f.tile.id,roomIds:['west','east'],mode:'independent'};
const belongs=(id:string,room:string)=>JSON.parse(id)[0]===room;
it('independent rooms have distinct local origins, editable phases and unambiguous instance identities',async()=>{
 const a=(await runZoneStudio(f.input.plan,z,f.tile,f.layout,false)).current;
 const b=(await runZoneStudio(f.input.plan,{...z,roomOffsetsMm:{east:[100,20]}},f.tile,f.layout,false)).current;
 expect(a.tiles.filter(t=>belongs(t.id,'west'))).toEqual(b.tiles.filter(t=>belongs(t.id,'west')));
 expect(a.tiles.filter(t=>belongs(t.id,'east'))).not.toEqual(b.tiles.filter(t=>belongs(t.id,'east')));
 expect(new Set(b.tiles.map(t=>t.id)).size).toBe(b.tiles.length);
 expect(b.modeEvidence?.roomOffsets).toEqual([{roomId:'west',offsetMm:[0,0]},{roomId:'east',offsetMm:[4300,20]}]);
 const shifted=(await runZoneStudio(f.input.plan,{...z,roomOffsetsMm:{east:[100,20]}},f.tile,{...f.layout,offsetMm:[30,40]},false)).current;
 expect(shifted.modeEvidence?.roomOffsets).toEqual([{roomId:'west',offsetMm:[30,40]},{roomId:'east',offsetMm:[4330,60]}]);
});
it('coordinated shares a verifiable baseline, while continuous additionally includes confirmed thresholds',async()=>{
 const coordinated=(await runZoneStudio(f.input.plan,{...z,mode:'coordinated'},f.tile,f.layout,false)).current;
 const continuous=(await runZoneStudio(f.input.plan,{...z,mode:'continuous'},f.tile,f.layout,false)).current;
 expect(coordinated.modeEvidence?.sharedGrid).toBe(true);
 expect(coordinated.modeEvidence?.phaseDifferences[0].value).toEqual({state:'measured',value:0});
 expect(continuous.areaMm2).toBeGreaterThan(coordinated.areaMm2);
 const changed=(await runZoneStudio(f.input.plan,{...z,mode:'coordinated'},f.tile,{...f.layout,offsetMm:[100,0]},false)).current;
 expect(changed.tiles).not.toEqual(coordinated.tiles);
 await expect(runZoneStudio(f.input.plan,{...z,mode:'continuous',connectionIds:[]},f.tile,f.layout,false)).rejects.toThrow('连续通铺');
 await expect(runZoneStudio({...f.input.plan,connections:[],openings:[]},{...z,mode:'continuous'},f.tile,f.layout,false)).rejects.toThrow('连续通铺');
 await expect(runZoneStudio(f.input.plan,{...z,tileId:'different'},f.tile,f.layout,false)).rejects.toThrow('规格不一致');
});
it('hand-drawn doorway floor has one independent owner and explicit exclusions are respected',async()=>{
 const boundary={outer:[[0,0],[8000,0],[8000,3000],[0,3000]] as const,holes:[]};
 const input={...z,boundary};
 const included=(await runZoneStudio(f.input.plan,input,f.tile,{...f.layout,jointMm:0},false)).current;
 const excluded=(await runZoneStudio(f.input.plan,{...input,connectionIds:[]},f.tile,{...f.layout,jointMm:0},false)).current;
 expect(included.areaMm2-excluded.areaMm2).toBeCloseTo(180000,4);
 expect(included.modeEvidence?.thresholdOwners).toEqual([{openingId:'door',roomId:'west'}]);
 expect(excluded.modeEvidence?.thresholdOwners).toEqual([]);
 expect(validateTilingZone({...z,roomOffsetsMm:{missing:[0,0]}}).ok).toBe(false);
 expect(validateTilingZone({...z,roomOffsetsMm:{east:[NaN,0]}}).ok).toBe(false);
});
it('oblique staggered coordinated and independent layouts preserve mode semantics under local clipping',async()=>{
 const boundary={outer:[[500,500],[7500,500],[7500,2500],[500,2500]] as const,holes:[]};
 const layout={...f.layout,pattern:'staggered' as const,staggerRatio:1/3,angleDegrees:37,offsetMm:[-120,-40] as const};
 for(const mode of ['independent','coordinated','continuous'] as const){
  const result=(await runZoneStudio(f.input.plan,{...z,mode,boundary},f.tile,layout,false)).current;
  expect(result.tiles.length).toBeGreaterThan(0);expect(result.tiles.every(t=>t.angleDegrees===37)).toBe(true);
  expect(result.modeEvidence?.mode).toBe(mode);
  if(mode!=='independent')expect(result.modeEvidence?.phaseDifferences[0].value).toEqual({state:'measured',value:0});
 }
});

it('multi-room continuous rejects partial connectivity and independent search preserves per-room offsets',async()=>{
 const f6=fixtures[5];const zone:TilingZone={id:'three',tileId:f6.tile.id,roomIds:['west','east','hall'],mode:'continuous'};
 await expect(runZoneStudio(f6.input.plan,{...zone,connectionIds:['west-door']},f6.tile,f6.layout,false)).rejects.toThrow('连续通铺');
 const result=(await runZoneStudio(f.input.plan,{...z,roomOffsetsMm:{east:[80,10]}},f.tile,f.layout,true));
 expect(result.candidates.length).toBeGreaterThan(0);
 for(const c of [result.current,...result.candidates]){
  const e=c.modeEvidence!;expect(e.sharedGrid).toBe(false);
  expect(e.roomOffsets[1].offsetMm[0]-e.roomOffsets[0].offsetMm[0]).toBe(4280);
  expect(e.roomOffsets[1].offsetMm[1]-e.roomOffsets[0].offsetMm[1]).toBe(10);
 }
});
