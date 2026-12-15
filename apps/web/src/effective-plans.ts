import type {GeometryAdapter} from '@tessora/geometry-adapter';
import {createStudioAdapter,studioPolicy} from '@tessora/geometry-adapter';
import {createSpatialEngine,wallPieces} from '@tessora/spatial';
import {surfaceArea} from '@tessora/design';
import type {FloorPlan,Polygon,TilingZone} from '@tessora/contracts';
import type {AppliedZonePlan,Draft,PlanOrigin,ZoneDesign} from './workspace';
import type {StudioResult} from './studio-engine';
import {surfaceRevision} from './tile-surfaces';
const box=(p:Polygon)=>[Math.min(...p.outer.map(v=>v[0])),Math.min(...p.outer.map(v=>v[1])),Math.max(...p.outer.map(v=>v[0])),Math.max(...p.outer.map(v=>v[1]))];
const meets=(a:Polygon,b:Polygon)=>{const x=box(a),y=box(b);return x[0]<=y[2]&&x[2]>=y[0]&&x[1]<=y[3]&&x[3]>=y[1];};
/** Semantic dependency identity: an unrelated wall or another zone's input cannot invalidate this zone. */
export function zoneDependencyKey(plan:FloorPlan,zone:TilingZone,design:ZoneDesign,surfaces:Draft['surfaces'], includeRoomNames = true):string {
 const rooms=plan.rooms.filter(r=>zone.roomIds.includes(r.id));
 const wallIds=new Set(rooms.flatMap(r=>r.wallBoundary?.wallIds??[]));
 const connections=plan.connections.filter(c=>c.rooms.some(id=>id!==null&&zone.roomIds.includes(id)));
 const connectionIds=new Set(connections.map(c=>c.openingId));
 const floors=[...rooms.map(room=>room.boundary),...connections.map(connection=>connection.threshold)];
 for(const wall of plan.walls){
  if(wallPieces(wall,plan).some(piece=>floors.some(floor=>meets(piece,floor))))wallIds.add(wall.id);
 }
 return JSON.stringify([plan.id,plan.frame,zone,design.tile,design.layout,design.focus,includeRoomNames ? rooms : rooms.map(({name: _name,...geometry}) => geometry),plan.walls.filter(w=>wallIds.has(w.id)),plan.openings.filter(o=>wallIds.has(o.wallId)||connectionIds.has(o.id)),
  connections,
  plan.elements.filter(e=>e.role==='confirmed-exclusion'&&floors.some(floor=>meets(e.footprint,floor))),surfaceRevision(surfaces?{...surfaces,faces:surfaces.faces.filter(f=>f.tileId===design.tile.id&&f.widthMm===design.tile.widthMm&&f.heightMm===design.tile.heightMm&&(f.zoneId===undefined||f.zoneId===zone.id))}:undefined)]);
}
export function makeAppliedPlan(draft:Draft,zone:TilingZone,design:ZoneDesign,origin?:PlanOrigin):AppliedZonePlan {
 return {sourceKey:zoneDependencyKey(draft.plan,zone,design,draft.surfaces),plan:draft.plan,zone,design,surfaces:draft.surfaces,origin};
}
export function appliedPlanIsCurrent(snapshot:AppliedZonePlan,draft:Draft):boolean {
 const zone=draft.zones?.find(z=>z.id===snapshot.zone.id),design=draft.zoneDesigns?.[snapshot.zone.id];
 if (!zone || !design) return false;
 if (snapshot.sourceKey === zoneDependencyKey(draft.plan,zone,design,draft.surfaces)) return true;
 return snapshot.sourceKey === zoneDependencyKey(snapshot.plan,snapshot.zone,snapshot.design,snapshot.surfaces) &&
  zoneDependencyKey(snapshot.plan,snapshot.zone,snapshot.design,snapshot.surfaces,false) ===
  zoneDependencyKey(draft.plan,zone,design,draft.surfaces,false);
}
export function retainedResults(results:Readonly<Record<string,StudioResult>>,draft:Draft):Readonly<Record<string,StudioResult>> {
 return Object.fromEntries(Object.entries(results).filter(([id])=>draft.zones?.some(z=>z.id===id)));
}
let adapterPromise:ReturnType<typeof createStudioAdapter>|undefined;
function ownershipAdapter() {
 return adapterPromise??=createStudioAdapter(async url=>{
  const response=await fetch(url, {signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('铺贴归属检查内核加载失败');
  return response.arrayBuffer();
 }).catch(error=>{adapterPromise=undefined;throw error;});
}

export async function uncoveredRooms(plan: FloorPlan, covered: readonly Polygon[]): Promise<string[]> {
 const adapter=await ownershipAdapter();
 const spatial=createSpatialEngine(adapter);
 const uncovered:string[]=[];
 for(const [index,room] of plan.rooms.entries()){
  const domain=await spatial.buildDomain({plan,zone:{id:room.id,tileId:'coverage',roomIds:[room.id],mode:'independent'},
   policyId:studioPolicy,designRevision:'coverage'});
  if(!domain.ok){
   if(domain.issues.every(issue=>issue.code==='empty-domain'))continue;
   throw Error('无法核验整户净面，请先检查空间边界。');
  }
  const gap=covered.length?adapter.boolean({operation:'difference',policyId:studioPolicy,subject:domain.value.surface,clip:covered}):{ok:true as const,value:domain.value.surface};
  if(!gap.ok)throw Error('无法计算未覆盖的房间。');
  if(surfaceArea(gap.value)>.1)uncovered.push(room.name??`房间 ${index+1}`);
 }
 return uncovered;
}
/** Exact intersection of actual effective domains. A rejected replacement never removes its previous owner. */
export async function assertUnownedDomain(candidate:StudioResult,draft:Draft,suppliedAdapter?:GeometryAdapter):Promise<void> {
 const other=Object.values(draft.appliedPlans??{}).filter(s=>s.zone.id!==candidate.zoneId&&appliedPlanIsCurrent(s,draft));
 if(!other.length)return;
 const adapter=suppliedAdapter??await ownershipAdapter();
 for(const snapshot of other){
  const domain=await createSpatialEngine(adapter).buildDomain({plan:snapshot.plan,zone:snapshot.zone,policyId:studioPolicy,designRevision:'ownership'});
  if(!domain.ok)throw Error('无法核验区域归属，请检查已应用区域。');
  const intersection=adapter.boolean({operation:'intersection',subject:candidate.domain.surface,clip:domain.value.surface,policyId:studioPolicy});
  if(!intersection.ok)throw Error('区域归属计算失败，请重试。');
  if(surfaceArea(intersection.value)>.1)throw Error(`与已应用区域「${snapshot.zone.name??snapshot.zone.id}」覆盖重叠。请先修改范围或删除该区域；本次未应用，原方案保留。`);
 }
}
