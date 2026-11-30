import { beforeAll, expect, it } from 'vitest';
import { createSpikeAdapter, spikePolicy } from '@tessora/geometry-adapter/experimental';
import type { GeometryAdapter } from '@tessora/geometry-adapter';
import type { EngineResult, GeometryInput, Polygon } from '@tessora/contracts';
import { createStraightCoverageEngine } from '@tessora/geometry';
import { installedArea, pieceWidth, summarizeTiles } from '../../apps/web/src/tile-summary';
let adapter: GeometryAdapter;
beforeAll(async () => { adapter = await createSpikeAdapter(); });
function value<T>(result: EngineResult<T>): T {
  if (!result.ok) throw Error(JSON.stringify(result.issues));
  return result.value;
}
const rect = (x:number,y:number,w:number,h:number): Polygon => ({outer:[[x,y],[x+w,y],[x+w,y+h],[x,y+h]],holes:[]});
function input(surface: readonly Polygon[], zoneId='zone-a'): GeometryInput {
  return {domain:{planId:'app003-audit',spaceRevision:'space-v1',designRevision:'design-v1',zoneId,policyId:spikePolicy,surface},
    tile:{id:'tile-600',widthMm:600,heightMm:600},layout:{pattern:'straight',angleDegrees:0,offsetMm:[0,0],jointMm:0}};
}
it('audits full slots and installed component counts against real clipping',async()=>{
  const result=value(await createStraightCoverageEngine(adapter,4000).calculateCoverage(input([rect(0,0,600,600)])));
  expect(summarizeTiles(result.tiles,50)).toMatchObject({fullCount:1,cutCount:0,pieceCount:1,fullAreaMm2:360000,cutAreaMm2:0});
});
it('shows that two zones can share component IDs without being the same physical stock',async()=>{
  const engine=createStraightCoverageEngine(adapter,4000);
  const a=value(await engine.calculateCoverage(input([rect(0,0,300,600)],'zone-a')));
  const b=value(await engine.calculateCoverage(input([rect(0,0,300,600)],'zone-b')));
  expect(a.id).not.toBe(b.id);
  expect(a.tiles[0].components[0].id).toBe(b.tiles[0].components[0].id);
  expect(summarizeTiles([...a.tiles,...b.tiles],50)).toMatchObject({fullCount:0,cutCount:2,pieceCount:2,cutAreaMm2:360000});
  expect(Object.hasOwn(a.tiles[0],'originalTileId')).toBe(false);
  // This is an audit of absent stock provenance, not a solver claiming one reusable stock.
});
it('keeps two installed fragments in one slot and subtracts holes from installed area',async()=>{
  const engine=createStraightCoverageEngine(adapter,4000);
  const split=value(await engine.calculateCoverage(input([rect(0,0,100,600),rect(500,0,100,600)])));
  expect(summarizeTiles(split.tiles,50)).toMatchObject({fullCount:0,cutCount:1,pieceCount:2,cutAreaMm2:120000});
  const holed={...rect(0,0,600,600),holes:[rect(100,100,200,200).outer]};
  const cut=value(await engine.calculateCoverage(input([holed])));
  expect(cut.installedAreaMm2).toBe(320000);
  expect(installedArea(cut.tiles[0].components[0].shape)).toBe(320000);
});
it('exposes that convex-hull width is not the local arm width of an L piece',()=>{
  const l: Polygon={outer:[[0,0],[600,0],[600,100],[100,100],[100,600],[0,600]],holes:[]};
  expect(pieceWidth(l)).toBeGreaterThan(100);
});
it('reproduces the application grid guard and reports bounded Node timings without a speed acceptance threshold',async()=>{
  const engine=createStraightCoverageEngine(adapter,4000);
  const samples=[];
  for(const [columns,rows] of [[10,10],[40,25],[80,50]]) {
    const begin=performance.now();
    const result=value(await engine.calculateCoverage(input([rect(0,0,columns*600,rows*600)])));
    const ms=performance.now()-begin;
    expect(result.tiles).toHaveLength(columns*rows);
    samples.push({gridSlots:columns*rows,installedComponents:result.tiles.reduce((n,t)=>n+t.components.length,0),elapsedMs:Number(ms.toFixed(2))});
  }
  const over=await engine.calculateCoverage(input([rect(0,0,81*600,50*600)]));
  expect(over).toMatchObject({ok:false,kind:'unsupported',issues:[{code:'coverage-limit'}]});
  console.log('APP003_NODE_AUDIT '+JSON.stringify({samples,rejectedGridSlots:4050,environment:'Node; single warm-process samples; not browser or nesting benchmarks'}));
});
