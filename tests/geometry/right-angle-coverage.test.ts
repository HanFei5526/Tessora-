import {beforeAll,expect,it} from 'vitest';
import {createSpikeAdapter,spikePolicy} from '@tessora/geometry-adapter/experimental';
import type {GeometryAdapter} from '@tessora/geometry-adapter';
import {createStraightCoverageEngine} from '../../core/geometry/src/coverage';
import {fixtures} from '@tessora/fixtures';
let adapter: GeometryAdapter;
beforeAll(async()=>{adapter=await createSpikeAdapter();});
it('calculates deterministic right-angle layouts with world offsets and non-square tiles',async()=>{
 const f=fixtures[0];
 const domain={planId:f.input.plan.id,spaceRevision:f.input.plan.revision,designRevision:'d',zoneId:'z',policyId:spikePolicy,surface:[{outer:[[0,0],[1200,0],[1200,600],[0,600]] as const,holes:[]}]};
 const engine=createStraightCoverageEngine(adapter);
 for(const angleDegrees of [0,90,180,270,-90]){
  const input={domain,tile:{...f.tile,widthMm:600,heightMm:300},layout:{...f.layout,angleDegrees,jointMm:0,offsetMm:[0,0] as const}};
  const result=await engine.calculateCoverage(input);
  expect(result.ok).toBe(true);
  if(!result.ok)throw Error('failed');
  expect(result.value.installedAreaMm2).toBe(720000);
  expect(result.value.tiles).toHaveLength(4);
  expect(result.value.tiles.every(t=>t.angleDegrees===((angleDegrees%360)+360)%360)).toBe(true);
  expect(await engine.calculateCoverage(input)).toEqual(result);
 }
 expect((await engine.calculateCoverage({domain,tile:f.tile,layout:{...f.layout,angleDegrees:45}})).ok).toBe(true);
 expect((await engine.calculateCoverage({domain,tile:f.tile,layout:{...f.layout,angleDegrees:NaN}})).ok).toBe(false);
});
