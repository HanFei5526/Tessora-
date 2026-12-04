import {createStraightCoverageEngine} from '@tessora/geometry';
import {createSpatialEngine} from '@tessora/spatial';
import {fixtures} from '@tessora/fixtures';
import {beforeAll,it,expect} from 'vitest';
import {createSpikeAdapter,spikePolicy} from '@tessora/geometry-adapter/experimental';
import type {GeometryAdapter} from '@tessora/geometry-adapter';
import type {Polygon,Point,TileInstance} from '@tessora/contracts';
import {createMaterialCalculator,textureMappingForAllocation,textureMappingForTile,applyPatternAffine} from '@tessora/geometry';
let adapter:GeometryAdapter;beforeAll(async()=>{adapter=await createSpikeAdapter();});
const spec={id:'t',widthMm:600,heightMm:300};
function tile(id:string,angle:number,half:boolean):TileInstance {
 const c=Math.cos(angle*Math.PI/180),s=Math.sin(angle*Math.PI/180),origin:Point=[Number(id)*1000,350];
 const rect=(w:number):Polygon=>({outer:([[0,0],[w,0],[w,300],[0,300]] as Point[]).map(([x,y])=>[origin[0]+c*x-s*y,origin[1]+s*x+c*y]),holes:[]});
 return {id,tileId:'t',grid:[0,0],localOrigin:origin,angleDegrees:angle,nominal:rect(600),components:[{id:id+'c',shape:rect(half?300:600)}]};
}
it('rotated whole tiles need one original without requiring material rotation',()=>{
 for(const angle of [15,33,45,-22.5,123]){const t=tile('0',angle,false);const input={tile:spec,tiles:[t],kerfMm:0,allowRotation:false};const calculator=createMaterialCalculator(adapter,spikePolicy),r=calculator.calculate(input);expect(r.stockCount).toBe(1);expect(r.fullTileCount).toBe(1);expect(r.installedAreaMm2).toBeCloseTo(180000,5);calculator.verify(input,r.allocations);const mapped=textureMappingForTile(t,spec);expect(mapped.sourceUV.outer[0][0]).toBeCloseTo(0,9);}
});
it('reuses two rotated half tiles and preserves their actual original UV and installation transform',()=>{
 for(const angle of [17,45,135]){const tiles=[tile('0',angle,true),tile('1',angle,true)];const input={tile:spec,tiles,kerfMm:0,allowRotation:false};const calculator=createMaterialCalculator(adapter,spikePolicy),r=calculator.calculate(input);expect(r.stockCount).toBe(1);expect(r.reusedPieceCount).toBe(1);expect(r.remainingAreaMm2).toBeCloseTo(0,5);
 for(const a of r.allocations){const t=tiles.find(t=>a.demandId.includes(t.components[0].id))!;const m=textureMappingForAllocation(a,t.components[0].shape,spec);for(const p of a.piece.outer){const world=applyPatternAffine(m.sourceToWorld,p);expect(t.components[0].shape.outer.some(q=>Math.hypot(q[0]-world[0],q[1]-world[1])<.001)).toBe(true);}}
 expect(()=>calculator.verify(input,r.allocations.map((a,i)=>i?{...a,demandToWorld:[1,0,0,1,0,0]}:a))).toThrow();}
});

it('keeps real slanted clipped L and holed layouts traceable through material replay',async()=>{
 for(const f of [fixtures[1],fixtures[3]]){
  const domain=await createSpatialEngine(adapter).buildDomain({...f.input,policyId:spikePolicy});if(!domain.ok)throw Error(JSON.stringify(domain.issues));
  const coverage=await createStraightCoverageEngine(adapter).calculateCoverage({domain:domain.value,tile:f.tile,layout:{...f.layout,angleDegrees:37}});if(!coverage.ok)throw Error(JSON.stringify(coverage.issues));
  const input={tile:f.tile,tiles:coverage.value.tiles,kerfMm:3,allowRotation:true};const calc=createMaterialCalculator(adapter,spikePolicy),receipt=calc.calculate(input,0);calc.verify(input,receipt.allocations);
  for(const a of receipt.allocations){const t=input.tiles.find(t=>t.components.some(c=>JSON.stringify([t.id,c.id])===a.demandId))!;const shape=t.components.find(c=>JSON.stringify([t.id,c.id])===a.demandId)!.shape;expect(()=>textureMappingForAllocation(a,shape,input.tile)).not.toThrow();}
 }
});
