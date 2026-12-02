import { expect, it } from 'vitest';
import { planMaterialCuts } from '../../apps/web/src/material-cutting';
import type { CuttingRect } from '../../apps/web/src/material-cutting';
import type { StudioResult } from '../../apps/web/src/studio-engine';
import type { Polygon, TileInstance } from '@tessora/contracts';
const shape=(x:number,y:number,w:number,h:number):Polygon=>({outer:[[x,y],[x+w,y],[x+w,y+h],[x,y+h]],holes:[]});
const tile={id:'tile',widthMm:600,heightMm:600};
const instance=(id:string,w:number,h:number):TileInstance=>({id,tileId:tile.id,grid:[0,0],localOrigin:[0,0],angleDegrees:0,nominal:shape(0,0,600,600),components:[{id:id+'-c',shape:shape(100,200,w,h)}]});
const result=(tiles:TileInstance[]):StudioResult=>({tile,id:'frozen',zoneId:'z',layout:{pattern:'straight',jointMm:3,angleDegrees:0,offsetMm:[0,0]},domain:{planId:'p',spaceRevision:'s',designRevision:'d',zoneId:'z',policyId:'policy',surface:[shape(0,0,1000,1000)]},tiles,areaMm2:0,evaluations:[]});
const options={kerfMm:0,allowRotation:false,minPieceMm:1};
it('reuses one real original for two components and preserves frozen demand',()=>{
 const input=result([instance('a',300,600),instance('b',300,600)]),before=JSON.stringify(input);
 const plan=planMaterialCuts(input,tile,options);
 expect(plan).toMatchObject({state:'complete',originalCount:1,reusedPieceCount:1,savedOriginalCount:1,supportedCount:2,installedAreaMm2:360000});
 expect(new Set(plan.operations.map(o=>o.sourceId)).size).toBe(2);
 expect(JSON.stringify(input)).toBe(before);
 expect(plan.offcuts.filter(o=>o.state==='available')).toHaveLength(0);
});
it('applies actual kerf and conserves every consumed original',()=>{
 const p=planMaterialCuts(result([instance('a',300,600),instance('b',300,600)]),tile,{...options,kerfMm:3});
 expect(p.originalCount).toBe(2);expect(p.kerfAreaMm2).toBe(3600);expect(p.savedOriginalCount).toBe(0);
 expect(p.installedAreaMm2+p.kerfAreaMm2+p.reusableAreaMm2+p.wasteAreaMm2).toBe(2*360000);
});
it('reports unsupported holes and triangles without making a whole-layout count',()=>{
 const triangle={...instance('triangle',300,300),components:[{id:'t',shape:{outer:[[0,0],[300,0],[0,300]] as const,holes:[]}}]};
 const hole={...instance('hole',300,300),components:[{id:'h',shape:{...shape(0,0,300,300),holes:[shape(100,100,50,50).outer]}}]};
 const p=planMaterialCuts(result([instance('full',600,600),triangle,hole]),tile,options);
 expect(p).toMatchObject({state:'partial',unsupportedCount:2,supportedCount:1,originalCount:1});
});
it('keeps source-to-installed rigid transforms for rotated stock placement',()=>{
 const p=planMaterialCuts(result([instance('a',400,200)]),{...tile,widthMm:200,heightMm:400},{...options,allowRotation:true});
 expect(p.operations[0].rotation).toBe(90);
 const op=p.operations[0],m=op.sourceToInstalled;
 const corners=(r:CuttingRect)=>[[r.x,r.y],[r.x+r.width,r.y],[r.x+r.width,r.y+r.height],[r.x,r.y+r.height]];
 const mapped=corners(op.piece).map(([x,y])=>[m[0]*x+m[2]*y+m[4],m[1]*x+m[3]*y+m[5]].join(',')).sort();
 expect(mapped).toEqual(op.installedShape.outer.map(p=>p.join(',')).sort());
});
it('honors original material axes for a 90 degree installed tile',()=>{
 const t={...instance('a',300,600),angleDegrees:90};
 const p=planMaterialCuts(result([t]),{...tile,widthMm:600,heightMm:300},options);
 expect(p.state).toBe('complete');expect(p.operations[0].rotation).toBe(0);expect(p.operations[0].cuts).toBe(0);
});
it('rejects unsafe identities, budgets and invalid inputs before allocation',()=>{
 expect(()=>planMaterialCuts(result([instance('a',300,600),instance('a',300,600)]),tile,options)).toThrow('重复');
 expect(()=>planMaterialCuts(result([instance('a',300,600),instance('b',300,600)]),tile,{...options,maxComponents:1})).toThrow('预算');
 expect(()=>planMaterialCuts(result([]),tile,{...options,kerfMm:-1})).toThrow('检查');
 const p=planMaterialCuts(result([instance('a',10,600)]),tile,{...options,minPieceMm:20});
 expect(p.unsupportedCount).toBe(1);expect(p.originalCount).toBe(0);
});

it('tracks repeated descendants and separately accounts for unusable offcuts',()=>{
 const repeated=planMaterialCuts(result([instance('a',200,600),instance('b',200,600),instance('c',200,600)]),tile,options);
 expect(repeated.originalCount).toBe(1);expect(repeated.reusedPieceCount).toBe(2);
 expect(new Set(repeated.operations.map(o=>o.sourceId)).size).toBe(3);
 const trimmed=planMaterialCuts(result([instance('a',590,600)]),tile,{...options,kerfMm:3,minPieceMm:20});
 expect(trimmed.wasteAreaMm2).toBe(4200);expect(trimmed.kerfAreaMm2).toBe(1800);expect(trimmed.reusableAreaMm2).toBe(0);
});
it('maps original coordinates to installed coordinates at every right angle',()=>{
 for(const angleDegrees of [0,90,180,270]){
  const t={...instance('a',300,600),angleDegrees};
  const p=planMaterialCuts(result([t]),tile,{...options,allowRotation:true});
  const op=p.operations[0],m=op.sourceToInstalled,r=op.piece;
  const mapped=[[r.x,r.y],[r.x+r.width,r.y],[r.x+r.width,r.y+r.height],[r.x,r.y+r.height]].map(([x,y])=>[m[0]*x+m[2]*y+m[4],m[1]*x+m[3]*y+m[5]].join(',')).sort();
  expect(mapped).toEqual(op.installedShape.outer.map(p=>p.join(',')).sort());
 }
});
