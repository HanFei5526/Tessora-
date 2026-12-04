import { expect, it, vi } from 'vitest';
import type { FloorPlan, TilingZone, LayoutParameters } from '@tessora/contracts';
import { fixtures } from '@tessora/fixtures';
import { metricIds } from '@tessora/design';

// Only bypass the browser URL/fetch boundary; all geometry below uses real WASM.
vi.mock('@tessora/geometry-adapter', async () => {
  const { createSpikeAdapter, spikePolicy } = await import('@tessora/geometry-adapter/experimental');
  return { createStudioAdapter: () => createSpikeAdapter(), studioPolicy: spikePolicy };
});
import { runZoneStudio } from '../../apps/web/src/studio-engine';
const plan: FloorPlan = {...fixtures[0].input.plan,id:'studio-real-test',walls:[],openings:[],connections:[],elements:[],
  rooms:[{id:'room',boundary:{outer:[[0,0],[550,0],[550,380],[0,380]],holes:[]}}]};
const tile={id:'brick',widthMm:200,heightMm:100};
const zone: TilingZone={id:'zone',roomIds:['room'],tileId:tile.id,mode:'independent'};
const layout: LayoutParameters={pattern:'straight',angleDegrees:0,offsetMm:[0,0],jointMm:3};
it.each([0,90,180,270,-90])('renders a real right-angle layout at %s degrees while preserving unavailable reference metrics',async angleDegrees=>{
  const {current}=await runZoneStudio(plan,zone,tile,{...layout,angleDegrees},false);
  expect(current.tiles.length).toBeGreaterThan(0);
  expect(current.tiles.every(t=>t.angleDegrees===((angleDegrees%360)+360)%360)).toBe(true);
  expect(current.evaluations.find(m=>m.metricId===metricIds.envelope)?.value.state).toBe('measured');
  expect(current.evaluations.find(m=>m.metricId===metricIds.symmetry)?.value.state).toBe('missing');
  expect(current.evaluations.find(m=>m.metricId===metricIds.alignment)?.value.state).toBe('missing');
  expect(current.evaluations.find(m=>m.metricId===metricIds.focus)?.value.state).toBe('measured');
});
it('supports a real oblique layout and rejects nonfinite angles',async()=>{
  const {current}=await runZoneStudio(plan,zone,tile,{...layout,angleDegrees:37},false);
  expect(current.tiles.length).toBeGreaterThan(0);
  expect(current.tiles.every(t=>t.angleDegrees===37)).toBe(true);
  await expect(runZoneStudio(plan,zone,tile,{...layout,angleDegrees:NaN},true)).rejects.toThrow('有限数值');
});
it('keeps staggered pattern and fractional phase while optimizing an oblique layout',async()=>{
  const requested:LayoutParameters={...layout,pattern:'staggered',staggerRatio:1/3,angleDegrees:37,offsetMm:[-53,-71]};
  const {current,candidates}=await runZoneStudio(plan,zone,tile,requested,true);
  expect(current.tiles.length).toBeGreaterThan(0);
  for(const candidate of [current,...candidates]){
    expect(candidate.layout.pattern).toBe('staggered');expect(candidate.layout.staggerRatio).toBe(1/3);expect(candidate.layout.angleDegrees).toBe(37);
  }
});
it('returns visual integrity/edge Pareto candidates from real geometry without altering the supplied design',async()=>{
  const before=JSON.stringify({plan,zone,tile,layout});
  const {candidates}=await runZoneStudio(plan,zone,tile,layout,true);
  expect(candidates.length).toBeGreaterThan(0);
  expect(candidates.length).toBeLessThanOrEqual(16);
  for(const c of candidates) {
    expect(c.evaluations.find(m=>m.metricId===metricIds.focus)?.value.state).toBe('measured');
    expect(c.evaluations.find(m=>m.metricId===metricIds.envelope)?.value.state).toBe('measured');
  }
  const vector=(candidate:typeof candidates[number])=>[metricIds.focus,metricIds.envelope].map(id=>{
    const value=candidate.evaluations.find(m=>m.metricId===id)!.value;
    if(value.state!=='measured')throw Error('Expected comparable candidate');
    return value.value;
  });
  expect(candidates.some(a=>candidates.some(b=>vector(b).every((v,i)=>v>=vector(a)[i])&&vector(b).some((v,i)=>v>vector(a)[i])))).toBe(false);
  expect(JSON.stringify({plan,zone,tile,layout})).toBe(before);
});
it('keeps a fully intact initial layout instead of recommending cuts solely because cut width is not applicable',async()=>{
  const rectPlan={...plan,rooms:[{id:'room',boundary:{outer:[[0,0],[400,0],[400,300],[0,300]] as const,holes:[]}}]};
  const {current,candidates}=await runZoneStudio(rectPlan,zone,tile,{...layout,jointMm:0},true);
  expect(current.areaMm2).toBe(120000);
  expect(current.evaluations.find(m=>m.metricId===metricIds.focus)?.value).toEqual({state:'measured',value:1});
  expect(current.evaluations.find(m=>m.metricId===metricIds.envelope)?.value.state).toBe('not-applicable');
  expect(candidates.some(c=>c.id===current.id)).toBe(true);
});

it('searches a quarter-turn layout with a canonical supported direction',async()=>{
  const {current,candidates}=await runZoneStudio(plan,zone,tile,{...layout,angleDegrees:-90},true);
  expect(current.layout.angleDegrees).toBe(270);
  expect(candidates.length).toBeGreaterThan(0);
  expect(candidates.every(candidate=>candidate.layout.angleDegrees===270)).toBe(true);
});
