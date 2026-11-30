import {beforeAll,expect,it} from 'vitest';
import {createSpikeAdapter,spikePolicy} from '../../core/geometry-adapter/src/studio-adapter';
import type {GeometryAdapter} from '../../core/geometry-adapter/src/port';
import {polygonArea} from '../../core/spatial/src/polygon';
import {planRectangles,realRemainder,polygon,extractRectangularDemands} from './prototype';
import type {Stock,Demand,Policy} from './prototype';
let adapter:GeometryAdapter;beforeAll(async()=>{adapter=await createSpikeAdapter();});
const material={spec:'600',thickness:10,batch:'a',surface:'plain'};
const stock=(id='s',width=600,height=600):Stock=>({id,rootId:id,shape:{x:0,y:0,width,height},material,factory:['left','bottom','right','top']});
const need=(id='p',width=200,height=600,spaceId='room1'):Demand=>({id,width,height,spaceId,material,rotations:[0],factory:[]});
const policy:Policy={kerf:0,minWidth:1,minHeight:1,allowCrossSpace:true};
const plan=(demands:Demand[],p:Policy=policy,stocks:Stock[]=[stock()])=>planRectangles(stocks,demands,p);
const area=(surfaces:ReturnType<typeof realRemainder>)=>surfaces.reduce((s,p)=>s+polygonArea(p),0);
it('01 full tile direct use has no cut',()=>{const r=plan([need('p',600)]);expect(r.operations[0].cuts).toBe(0);expect(r.kerfArea).toBe(0);});
it('02 rectangular cut records exact remainder',()=>{const r=plan([need()]);expect(r.reusable[0].shape.width).toBe(400);expect(area(realRemainder(adapter,spikePolicy,polygon(stock().shape),[polygon(r.operations[0].piece)]))).toBe(240000);});
it('03 one original yields two pieces',()=>{const r=plan([need('a',300),need('b',300)]);expect(r.originalCount).toBe(1);expect(r.operations).toHaveLength(2);});
it('04 repeated offcut cutting retains ancestry',()=>{const r=plan([need('a'),need('b'),need('c')]);expect(r.operations).toHaveLength(3);expect(r.operations[2].sourceId).toBe(r.operations[1].remainingIds[0]);expect(new Set(r.operations.map(o=>o.rootId)).size).toBe(1);});
it('05 equal area does not imply fit',()=>{expect(plan([need('a',500,200)],policy,[stock('s',300,400)]).unsatisfied).toEqual(['a']);});
it('06 slanted triangle difference preserves real vertices',()=>{const triangle={outer:[[0,0],[600,0],[0,600]] as const,holes:[]};const r=realRemainder(adapter,spikePolicy,polygon(stock().shape),[triangle]);expect(area(r)).toBe(180000);expect(r[0].outer.length).toBe(3);});
it('07 L shaped removal leaves actual corner rectangle',()=>{const l={outer:[[0,0],[600,0],[600,200],[200,200],[200,600],[0,600]] as const,holes:[]};const r=realRemainder(adapter,spikePolicy,polygon(stock().shape),[l]);expect(area(r)).toBe(160000);expect(r[0].outer).toHaveLength(4);});
it('08 positive kerf prevents impossible reuse',()=>{const r=plan([need('a',300),need('b',300)],{...policy,kerf:3});expect(r.unsatisfied).toEqual(['b']);expect(r.kerfArea).toBe(1800);});
it('09 rotation requires explicit permission',()=>{const n=need('a',400,200);expect(plan([n],policy,[stock('s',200,400)]).unsatisfied).toHaveLength(1);expect(plan([{...n,rotations:[0,90]}],policy,[stock('s',200,400)]).operations[0].rotation).toBe(90);});
it('10 factory edge requirement rejects a cut edge',()=>{const r=plan([need('a',200),{...need('b',200),factory:['left']}]);expect(r.unsatisfied).toEqual(['b']);});
it('11 cross space reuse is controlled',()=>{const n=[need('a',300,600,'r1'),need('b',300,600,'r2')];expect(plan(n).operations).toHaveLength(2);expect(plan(n,{...policy,allowCrossSpace:false}).unsatisfied).toEqual(['b']);});
it('12 incompatible batch cannot share stock',()=>{expect(plan([{...need(),material:{...material,batch:'b'}}]).unsatisfied).toEqual(['p']);});
it('13 identities and allocations are unique',()=>{expect(()=>plan([need('a'),need('a')])).toThrow('Duplicate');const r=plan([need('a'),need('b'),need('c')]);expect(new Set(r.consumed).size).toBe(r.consumed.length);});
it('14 area is conserved including kerf and discarded slivers',()=>{const r=plan([need('a',200,250),need('b',100,100)],{...policy,kerf:3,minWidth:20,minHeight:20});const remainder=[...r.reusable,...r.waste].reduce((s,o)=>s+o.shape.width*o.shape.height,0);expect(r.installedArea+r.kerfArea+remainder).toBe(360000);});
it('15 reuse saves one original against feasible no-reuse baseline',()=>{const r=plan([need('a',300),need('b',300)]);expect(r.baselineNoReuse-r.originalCount).toBe(1);expect(r.unsatisfied).toEqual([]);});
it('16 original installation demands are immutable',()=>{const n=[need('a'),need('b')],before=JSON.stringify(n);plan(n);expect(JSON.stringify(n)).toBe(before);});
it('17 benchmark 1000 demands is deterministic and completely assigned',()=>{const n=Array.from({length:1000},(_,i)=>need(`p${i}`,300));const stocks=Array.from({length:500},(_,i)=>stock(`s${i}`));const start=performance.now();const r=plan(n,policy,stocks);expect(r.operations).toHaveLength(1000);expect(r.originalCount).toBe(500);expect(r.unsatisfied).toEqual([]);console.log(JSON.stringify({scenario:17,demands:1000,originals:r.originalCount,elapsedMs:performance.now()-start}));});

it('verifies every guillotine remainder with actual polygon difference and no overlap',()=>{
 const r=plan([need('a',210,250),need('b',190,190),need('c',100,100)],{...policy,kerf:3});
 for(const op of r.operations){
  const source=r.inventory.find(s=>s.id===op.sourceId)!;
  const rem=realRemainder(adapter,spikePolicy,polygon(source.shape),[polygon(op.piece)],op.kerf.map(polygon));
  const children=r.inventory.filter(s=>op.remainingIds.includes(s.id));
  expect(area(rem)).toBe(children.reduce((sum,c)=>sum+c.shape.width*c.shape.height,0));
  const overlap=adapter.boolean({policyId:spikePolicy,operation:'intersection',subject:[polygon(op.piece)],clip:rem});
  expect(overlap.ok&&area(overlap.value)).toBe(0);
 }
});

it('extracts installed demand identity without treating a nominal tile slot as stock',()=>{
 const rect=polygon({x:500,y:200,width:100,height:300});
 const tiles=[{id:'slot',grid:[0,0] as const,tileId:'t',localOrigin:[0,0] as const,angleDegrees:0,nominal:polygon(stock().shape),components:[{id:'component',shape:rect}]}];
 const before=JSON.stringify(tiles);
 const result=extractRectangularDemands('layout','space',tiles,material,[0]);
 expect(result.demands[0]).toMatchObject({id:JSON.stringify(['layout','component']),width:100,height:300});
 expect(result.unsupported).toEqual([]);expect(JSON.stringify(tiles)).toBe(before);
});
it('preserves disjoint components and holes in real remainder',()=>{
 const split=realRemainder(adapter,spikePolicy,polygon(stock().shape),[polygon({x:200,y:0,width:200,height:600})]);
 expect(split).toHaveLength(2);expect(area(split)).toBe(240000);
 const hole=realRemainder(adapter,spikePolicy,polygon(stock().shape),[polygon({x:200,y:200,width:200,height:200})]);
 expect(hole[0].holes).toHaveLength(1);expect(area(hole)).toBe(320000);
});
