import {beforeAll,it,expect} from 'vitest';
import {createSpikeAdapter,spikePolicy} from '@tessora/geometry-adapter/experimental';
import type {GeometryAdapter} from '@tessora/geometry-adapter';
import type {GeometryInput,Polygon} from '@tessora/contracts';
import {validateLayoutParameters} from '@tessora/contracts';
import {createStraightCoverageEngine} from '../../core/geometry/src/coverage';
import {fixtures} from '@tessora/fixtures';
let adapter:GeometryAdapter;
beforeAll(async()=>{adapter=await createSpikeAdapter();});
const request=(shape:Polygon,angleDegrees=0,pattern:'straight'|'staggered'='straight',staggerRatio=.5):GeometryInput=>({
 domain:{planId:'p',spaceRevision:'s',designRevision:'d',zoneId:'z',policyId:spikePolicy,surface:[shape]},
 tile:{id:'t',widthMm:600,heightMm:300},layout:{...fixtures[0].layout,offsetMm:[-133.25,42.5],jointMm:0,angleDegrees,pattern,staggerRatio},
});
const shape:Polygon={outer:[[-1200,-900],[1200,-900],[1200,900],[-1200,900]],holes:[]};
it('keeps real staggered placement on negative rows and entity-width row offsets with positive joints',async()=>{
 const input=request(shape,0,'staggered');const layout={...input.layout,jointMm:3,offsetMm:[0,0] as const};
 const result=await createStraightCoverageEngine(adapter).calculateCoverage({...input,layout});
 if(!result.ok)throw Error(JSON.stringify(result));
 for(const row of [-2,-1,0,1,2]){
  const tile=result.value.tiles.find(t=>t.grid[1]===row)!;
  const raw=(row*600*.5)%603,shift=raw<0?raw+603:raw;
  expect(tile.localOrigin[0]).toBe(tile.grid[0]*603+shift);
 }
 expect(result.value.tiles.some(t=>t.grid[1]<0)).toBe(true);
});
it('covers concave and holed spaces at arbitrary angles and stagger ratios without duplicates',async()=>{
 const concave:Polygon={outer:[[-1200,-900],[1200,-900],[1200,0],[0,0],[0,900],[-1200,900]],holes:[]};
 const hole:Polygon={...shape,holes:[[[-200,-100],[200,-100],[200,100],[-200,100]]]};
 for(const [surface,expected] of [[concave,3240000],[hole,4240000]] as const)for(const angle of [17.5,45,-32.5,405])for(const ratio of [.5,1/3]){
  const input=request(surface,angle,'staggered',ratio),engine=createStraightCoverageEngine(adapter);
  const r=await engine.calculateCoverage(input);if(!r.ok)throw Error(JSON.stringify(r));
  expect(Math.abs(r.value.installedAreaMm2-expected)).toBeLessThan(.1);
  expect(new Set(r.value.tiles.map(t=>t.id)).size).toBe(r.value.tiles.length);
  expect(await engine.calculateCoverage(input)).toEqual(r);
  for(const tile of r.value.tiles){expect(tile.angleDegrees).toBe(((angle%360)+360)%360);}
 }
});
it('preserves no-overlap and actual positive joints after diagonal staggering',async()=>{
 const input=request(shape,33,'staggered',1/3);const r=await createStraightCoverageEngine(adapter).calculateCoverage({...input,layout:{...input.layout,jointMm:3}});
 if(!r.ok)throw Error(JSON.stringify(r));expect(r.value.installedAreaMm2).toBeLessThan(4320000);
 for(let i=0;i<Math.min(20,r.value.tiles.length-1);i++){
  const a=r.value.tiles[i],b=r.value.tiles[i+1];const overlap=adapter.boolean({policyId:spikePolicy,operation:'intersection',subject:a.components.map(p=>p.shape),clip:b.components.map(p=>p.shape)});
  expect(overlap.ok&&overlap.value.length===0).toBe(true);
 }
});
it('validates ratios and guards budgets, including many disconnected components',async()=>{
 const input=request(shape,45,'staggered');
 expect(validateLayoutParameters({...input.layout,staggerRatio:0}).ok).toBe(false);
 expect(validateLayoutParameters({...input.layout,staggerRatio:1}).ok).toBe(false);
 expect(validateLayoutParameters({...input.layout,staggerRatio:NaN}).ok).toBe(false);
 expect(validateLayoutParameters({...input.layout,staggerRatio:undefined}).ok).toBe(true);
 expect((await createStraightCoverageEngine(adapter,2).calculateCoverage(input)).ok).toBe(false);
 const r=await createStraightCoverageEngine(adapter).calculateCoverage({...input,domain:{...input.domain,surface:[shape, {outer:[[2400,-900],[3600,-900],[3600,900],[2400,900]],holes:[]}]}});
 if(!r.ok)throw Error(JSON.stringify(r));expect(r.value.tiles.some(t=>t.localOrigin[0]>2000)).toBe(true);
});
