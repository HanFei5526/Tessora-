/** Research-only deterministic guillotine model. No production imports of this module. */
import type {Polygon, MultiPolygon, TileInstance} from '../../core/contracts/src/model';
import type {GeometryAdapter} from '../../core/geometry-adapter/src/port';
export interface Material {spec:string; thickness:number; batch:string; surface:string}
export interface Rect {x:number;y:number;width:number;height:number}
export interface Stock {id:string;rootId:string;parentId?:string;shape:Rect;material:Material;factory:readonly string[]}
export interface Demand {id:string;spaceId:string;width:number;height:number;material:Material;rotations:readonly (0|90)[];factory:readonly string[]}
export interface Policy {kerf:number;minWidth:number;minHeight:number;allowCrossSpace:boolean}
export interface Operation {id:string;sourceId:string;rootId:string;demandId:string;spaceId:string;rotation:0|90;piece:Rect;remainingIds:readonly string[];cuts:number;kerf:readonly Rect[];kerfArea:number;feasibility:'theoretical-guillotine'}
export const polygon=(r:Rect):Polygon=>({outer:[[r.x,r.y],[r.x+r.width,r.y],[r.x+r.width,r.y+r.height],[r.x,r.y+r.height]],holes:[]});
const rectArea=(r:Rect)=>r.width*r.height;
const compatible=(a:Material,b:Material)=>a.spec===b.spec&&a.thickness===b.thickness&&a.batch===b.batch&&a.surface===b.surface;
export function realRemainder(adapter:GeometryAdapter,policyId:string,stock:Polygon,pieces:MultiPolygon,kerf:MultiPolygon=[]):MultiPolygon {
 const cuts=adapter.boolean({policyId,operation:'union',subject:pieces,clip:kerf});
 if(!cuts.ok)throw Error(JSON.stringify(cuts.issues));
 const difference=adapter.boolean({policyId,operation:'difference',subject:[stock],clip:cuts.value});
 if(!difference.ok)throw Error(JSON.stringify(difference.issues));
 return difference.value;
}
export function planRectangles(originals:readonly Stock[],demands:readonly Demand[],policy:Policy){
 if(![policy.kerf,policy.minWidth,policy.minHeight].every(n=>Number.isFinite(n)&&n>=0))throw Error('Invalid process policy');
 const ids=new Set<string>();
 for(const object of [...originals,...demands]){if(!object.id||ids.has(object.id))throw Error('Duplicate identity');ids.add(object.id);}
 for(const stock of originals){if(stock.id!==stock.rootId||stock.parentId)throw Error('Expected original stock');if(![stock.shape.width,stock.shape.height].every(n=>Number.isFinite(n)&&n>0))throw Error('Invalid stock');}
 let pool=originals.map(s=>({...s,shape:{...s.shape},owner:undefined as string|undefined}));
 const operations:Operation[]=[],waste:Stock[]=[],consumed=new Set<string>();
 const unsatisfied:string[]=[];
 const inventory:Stock[]=[...originals];
 let sequence=0;
 for(const demand of demands){
  if(![demand.width,demand.height].every(n=>Number.isFinite(n)&&n>0))throw Error('Invalid demand');
  if(!demand.rotations.length||demand.rotations.some(a=>a!==0&&a!==90))throw Error('Invalid rotation');
  let placement:{index:number;rotation:0|90;w:number;h:number}|undefined;
  for(let index=0;index<pool.length&&!placement;index++){
   const stock=pool[index],r=stock.shape;
   if(!compatible(stock.material,demand.material)||(!policy.allowCrossSpace&&stock.owner&&stock.owner!==demand.spaceId))continue;
   for(const rotation of demand.rotations){
    // Factory side requirements are expressed in original material axes, not installed axes.
    const w=rotation===90?demand.height:demand.width,h=rotation===90?demand.width:demand.height;
    const available=stock.factory.filter(side=>side==='left'||side==='bottom'||(side==='right'&&w===r.width)||(side==='top'&&h===r.height));
    if(w>r.width||h>r.height||demand.factory.some(side=>!available.includes(side)))continue;
    const dx=r.width-w,dy=r.height-h;
    if((dx>0&&dx<policy.kerf)||(dy>0&&dy<policy.kerf))continue;
    if(w<policy.minWidth||h<policy.minHeight)continue;
    placement={index,rotation,w,h};break;
   }
  }
  if(!placement){unsatisfied.push(demand.id);continue;}
  const source=pool.splice(placement.index,1)[0];
  if(consumed.has(source.id))throw Error('Double allocation');consumed.add(source.id);
  const r=source.shape,{w,h,rotation}=placement,k=policy.kerf;
  const dx=r.width-w,dy=r.height-h;
  const children:Stock[]=[];
  const make=(shape:Rect,factory:readonly string[])=>{const child={id:`offcut-${++sequence}`,rootId:source.rootId,parentId:source.id,shape,material:source.material,factory};if(ids.has(child.id))throw Error('Identity collision');ids.add(child.id);inventory.push(child);children.push(child);};
  // Cut vertical across full source height, then horizontal across left strip width.
  if(dx>k)make({x:r.x+w+k,y:r.y,width:dx-k,height:r.height},source.factory.filter(s=>s!=='left'));
  if(dy>k)make({x:r.x,y:r.y+h+k,width:w,height:dy-k},source.factory.filter(s=>s!=='bottom'&&(s!=='right'||w===r.width)));
  const kerf:Rect[]=[];
  if(dx>0&&k>0)kerf.push({x:r.x+w,y:r.y,width:k,height:r.height});
  if(dy>0&&k>0)kerf.push({x:r.x,y:r.y+h,width:w,height:k});
  const kerfArea=kerf.reduce((sum,r)=>sum+rectArea(r),0);
  const piece={x:r.x,y:r.y,width:w,height:h};
  if(Math.abs(rectArea(r)-rectArea(piece)-children.reduce((s,c)=>s+rectArea(c.shape),0)-kerfArea)>1e-6)throw Error('Area conservation failure');
  operations.push({id:`cut-${operations.length+1}`,sourceId:source.id,rootId:source.rootId,demandId:demand.id,spaceId:demand.spaceId,rotation,piece,remainingIds:children.map(c=>c.id),cuts:Number(dx>0)+Number(dy>0),kerf,kerfArea,feasibility:'theoretical-guillotine'});
  for(const child of children){if(child.shape.width<policy.minWidth||child.shape.height<policy.minHeight)waste.push(child);else pool.push({...child,owner:source.owner??demand.spaceId});}
 }
 const usedRoots=new Set(operations.map(o=>o.rootId));
 return {operations,inventory,consumed:[...consumed],reusable:pool.filter(s=>usedRoots.has(s.rootId)),waste,unsatisfied,originalCount:usedRoots.size,
 installedArea:operations.reduce((s,o)=>s+rectArea(o.piece),0),kerfArea:operations.reduce((s,o)=>s+o.kerfArea,0),
 baselineNoReuse:demands.length,feasibility:'theoretical-guillotine' as const};
}

/** Only axis-aligned rectangular installed components are admitted at Level 1. */
export function extractRectangularDemands(layoutId:string,spaceId:string,tiles:readonly TileInstance[],material:Material,rotations:readonly (0|90)[]) {
 const demands:Demand[]=[],unsupported:string[]=[];
 for(const tile of tiles)for(const component of tile.components){
  const shape=component.shape,id=JSON.stringify([layoutId,component.id]);
  const xs=[...new Set(shape.outer.map(p=>p[0]))],ys=[...new Set(shape.outer.map(p=>p[1]))];
  const axisAligned=shape.outer.every((a,i)=>{const b=shape.outer[(i+1)%shape.outer.length];return (a[0]===b[0])!==(a[1]===b[1]);});
  if(shape.holes.length||shape.outer.length!==4||xs.length!==2||ys.length!==2||!axisAligned){unsupported.push(id);continue;}
  demands.push({id,spaceId,width:Math.max(...xs)-Math.min(...xs),height:Math.max(...ys)-Math.min(...ys),material,rotations,factory:[]});
 }
 return {demands,unsupported};
}
