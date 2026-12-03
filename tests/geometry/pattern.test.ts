import { beforeAll, expect, it } from 'vitest';
import { createSpikeAdapter, spikePolicy } from '@tessora/geometry-adapter/experimental';
import { analyzePatternPixels, comparePatternEdges, patternDirectionInMaterial, textureMappingForTile, textureMappingForAllocation, applyPatternAffine, createMaterialCalculator } from '@tessora/geometry';
import type { MaterialInput } from '@tessora/geometry';
import type { MaterialPatternContext, PatternConstraintRecord, Polygon, TileInstance } from '@tessora/contracts';
const spec={id:'tile',widthMm:600,heightMm:600};
const rect=(w:number,h:number,x=0,y=0):Polygon=>({outer:[[x,y],[x+w,y],[x+w,y+h],[x,y+h]],holes:[]});
const image=(faceId:string,fn:(x:number,y:number)=>number)=>({faceId,width:64,height:64,data:Uint8ClampedArray.from(Array.from({length:64*64},(_,i)=>{const v=fn(i%64,Math.floor(i/64));return [v,v,v,255];}).flat())});
const t=(id:string,shape:Polygon):TileInstance=>({id,tileId:spec.id,grid:[0,0],localOrigin:[0,0],angleDegrees:0,nominal:rect(600,600),components:[{id:id+'-piece',shape}]});
const hard=(rule:PatternConstraintRecord['rule']):PatternConstraintRecord=>({id:'hard',strength:'hard',source:'user-confirmed',confirmed:true,rule});
const context=(constraints:readonly PatternConstraintRecord[]=[]):MaterialPatternContext=>({revision:'pattern1',faces:[{faceId:'a',resourceId:'resource-a',tileSpecId:spec.id,declaredDirection:{directionDeg:0,source:'user-confirmed',confirmed:true}},{faceId:'b',resourceId:'resource-b',tileSpecId:spec.id}],defaultFaceId:'a',constraints});
let calculator:ReturnType<typeof createMaterialCalculator>;
beforeAll(async()=>{calculator=createMaterialCalculator(await createSpikeAdapter(),spikePolicy);});
const input=(shapes:Polygon[],pattern?:MaterialPatternContext):MaterialInput=>({tile:spec,tiles:shapes.map((p,i)=>t(String(i),p)),kerfMm:0,allowRotation:true,pattern});
it('P01 uniform image has no direction and adds no inferred constraint',()=>{
 const f=analyzePatternPixels(image('uniform',()=>120));expect(f.dominantDirectionDeg).toBeNull();expect(f.gradientEnergy).toBe(0);expect(f.confidence).toBe(0);expect(f.continuity).toBe('unknown');
 expect(calculator.calculate(input([rect(300,600),rect(300,600)],context())).stockCount).toBe(calculator.calculate(input([rect(300,600),rect(300,600)])).stockCount);
});
it('P02 synthetic wood-like stripes identify horizontal and vertical image axes',()=>{
 const horizontal=analyzePatternPixels(image('wood-synthetic',(_,y)=>128+100*Math.sin(y*Math.PI/8)));
 const vertical=analyzePatternPixels(image('wood-synthetic',x=>128+100*Math.sin(x*Math.PI/8)));
 expect(horizontal.dominantDirectionDeg).toBeCloseTo(0);expect(vertical.dominantDirectionDeg).toBeCloseTo(90);expect(horizontal.directionStrength).toBeCloseTo(1);
 expect(patternDirectionInMaterial(vertical,spec)).toBeCloseTo(90);
});
it('P03/P04 measured rotation similarity is based on actual pixels, not material class names',()=>{
 const f=analyzePatternPixels(image('directional',(_,y)=>128+100*Math.sin(y*Math.PI/8)));
 expect(f.rotationSimilarity[0]).toBe(1);expect(f.rotationSimilarity[90]).toBeLessThan(1);
 const equal=comparePatternEdges(f,0,'right',f,0,'left');expect(equal.similarity).toBeCloseTo(1);expect(equal.relationship).toBe('unknown');
});
it('P05/P10 a single supplied face never establishes a factory seamless relationship',()=>{
 const f=analyzePatternPixels(image('single',x=>x*4));expect(f.continuity).toBe('unknown');
 expect(()=>calculator.calculate(input([rect(100,100)],context([hard({kind:'continuous-pair',otherTileInstanceId:'other',relationId:'invented'})])))).toThrow('尚不能验证');
});
it('P06 arbitrary clipped polygons retain correct UV instead of stretching the complete face',()=>{
 const triangle:Polygon={outer:[[100,200],[400,200],[100,500]],holes:[]};
 const tile=t('triangle',triangle),m=textureMappingForTile(tile,spec,triangle);
 expect(m.sourceUV.outer[0][0]).toBeCloseTo(1/6);expect(m.sourceUV.outer[0][1]).toBeCloseTo(2/3);
 expect(applyPatternAffine(m.imageToWorld,[0,0])).toEqual([0,600]);
 expect(m.sourceToWorld).toEqual([1,0,0,1,0,0]);
});
it('P07 material-reused pieces retain one original face with distinct source regions',()=>{
 const data=input([rect(300,600,1000,2000),rect(300,600,3000,2000)],context());
 const estimate=calculator.calculate(data);expect(estimate.stockCount).toBe(1);
 const maps=estimate.allocations.map(a=>{const tile=data.tiles.find(t=>JSON.stringify([t.id,t.components[0].id])===a.demandId)!;return textureMappingForAllocation(a,tile.components[0].shape,spec);});
 expect(maps[0].rootId).toBe(maps[1].rootId);expect(maps[0].faceId).toBe('a');expect(maps[0].sourceRegion).not.toEqual(maps[1].sourceRegion);
 expect(maps[0].sourceUV.outer).not.toEqual(maps[1].sourceUV.outer);
});
it('P08 geometry-fit reuse that violates confirmed direction is forbidden',()=>{
 const shapes=[rect(400,600),rect(600,200)];
 expect(calculator.calculate(input(shapes)).stockCount).toBe(1);
 const pattern=context([hard({kind:'rotation',allowedRotationsDeg:[0]})]);
 const constrained=calculator.calculate(input(shapes,pattern));expect(constrained.stockCount).toBe(2);
 expect(constrained.allocations.every(a=>a.rotation===0)).toBe(true);
});
it('P08/P09 explicit world-direction constraints apply to every targeted instance',()=>{
 const data=input([rect(100,200),rect(200,100)],context([hard({kind:'direction',directionDeg:90,toleranceDeg:0})]));
 const r=calculator.calculate(data);expect(r.allocations.every(a=>a.rotation===90||a.rotation===270)).toBe(true);
 const invalid=structuredClone(r.allocations);invalid[0].rotation=0;expect(()=>calculator.verify(data,invalid)).toThrow();
});
it('P10 image inference or unconfirmed attributes cannot become hard constraints',()=>{
 const rule=hard({kind:'rotation',allowedRotationsDeg:[0]});
 expect(()=>calculator.calculate(input([rect(100,100)],context([{...rule,source:'image-inferred'}])))).toThrow('不能');
 expect(()=>calculator.calculate(input([rect(100,100)],context([{...rule,confirmed:false}])))).toThrow('不能');
});
it('soft pattern preferences are recorded as tradeoffs, not silently promoted to hard constraints',()=>{
 const c={...hard({kind:'rotation',allowedRotationsDeg:[0]}),strength:'soft' as const};
 const r=calculator.calculate(input([rect(400,600),rect(600,200)],context([c])));
 expect(r.stockCount).toBe(1);expect(r.allocations.some(a=>a.patternSoftViolations?.includes(c.id))).toBe(true);
});
it('different assigned faces cannot falsely share one original material surface',()=>{
 const pattern={...context(),assignments:[{tileInstanceId:'0',faceId:'a'},{tileInstanceId:'1',faceId:'b'}]};
 const data=input([rect(300,600),rect(300,600)],pattern),r=calculator.calculate(data);
 expect(r.stockCount).toBe(2);expect(new Set(r.allocations.map(a=>a.faceId)).size).toBe(2);
});
it('source-position hard constraints inspect actual root material geometry',()=>{
 const pattern=context([hard({kind:'source-region',region:rect(300,600)})]);
 expect(calculator.calculate(input([rect(300,600),rect(300,600)],pattern)).stockCount).toBe(2);
});
it('image validation rejects unsafe dimensions and invalid pixels without a DOM',()=>{
 expect(()=>analyzePatternPixels({faceId:'bad',width:9000,height:9000,data:[]})).toThrow();
 const im=image('bad',()=>100);im.data[0]=255;expect(analyzePatternPixels(im).source).toBe('image-inferred');
});

it('checks all quarter-turn UV mappings without mirroring actual material',()=>{
 for(const angle of [0,90,180,270]){
  const rotate=([x,y]:readonly[number,number]):readonly[number,number]=>angle===90?[-y,x]:angle===180?[-x,-y]:angle===270?[y,-x]:[x,y];
  const tile:TileInstance={...t('q',rect(100,200)),angleDegrees:angle,localOrigin:[1000,2000],nominal:{outer:rect(600,600).outer.map(p=>{const q=rotate(p);return [q[0]+1000,q[1]+2000] as const;}),holes:[]}};
  const m=textureMappingForTile(tile,spec),p=applyPatternAffine(m.sourceToWorld,[100,200]),q=rotate([100,200]);
  expect(p).toEqual([q[0]+1000,q[1]+2000]);
  expect(m.sourceToWorld[0]*m.sourceToWorld[3]-m.sourceToWorld[1]*m.sourceToWorld[2]).toBe(1);
 }
});
it('independent material verification rejects tampered face identities and soft receipts',()=>{
 const data=input([rect(300,600),rect(300,600)],context()),receipt=calculator.calculate(data);
 const bad=structuredClone(receipt.allocations);bad[0].faceId='b';expect(()=>calculator.verify(data,bad)).toThrow();
 const soft=structuredClone(receipt.allocations);soft[0].patternSoftViolations=['fake'];expect(()=>calculator.verify(data,soft)).toThrow();
});
it('invalid transparent images are not interpreted as verified face textures',()=>{
 const im=image('transparent',()=>100);im.data[3]=0;expect(()=>analyzePatternPixels(im)).toThrow('透明');
});
