import {expect,it} from 'vitest';
import {addWallSegment,polygonArea,deriveRoomBoundary} from '../../core/spatial/src';
import {fixtures} from '@tessora/fixtures';
import type {FloorPlan,Point} from '@tessora/contracts';
const blank:FloorPlan={...fixtures[0].input.plan,rooms:[],walls:[],openings:[],connections:[],elements:[]};
function draw(plan:FloorPlan,points:readonly Point[],thickness=100){
 let n=0;const id=()=>`segment-${plan.walls.length}-${++n}`;
 for(let i=0;i<points.length;i++){
  const result=addWallSegment(plan,{start:points[i],end:points[(i+1)%points.length],thickness},id(),id);
  if(!result.ok)throw Error(JSON.stringify(result.issues));plan=result.value;
 }
 return plan;
}
it('recognizes a room whose straight side was drawn as multiple collinear walls',()=>{
 const plan=draw(blank,[[0,0],[2000,0],[4000,0],[4000,3000],[0,3000]]);
 expect(plan.rooms).toHaveLength(1);expect(polygonArea(plan.rooms[0].boundary)).toBe(3900*2900);
 expect(plan.rooms[0].wallBoundary?.wallIds).toHaveLength(5);
});
it('retains both a segmented curved-outline room and a separate rectangular room',()=>{
 const arc:Point[]=Array.from({length:13},(_,i)=>{const angle=-Math.PI/2+i*Math.PI/12;return [Math.round(3000+2000*Math.cos(angle)),Math.round(3000+2000*Math.sin(angle))];});
 const points:Point[]=[...arc,[3000,3000]]; // closing diameter is intentionally two collinear walls.
 let plan=draw(blank,points);
 plan=draw(plan,[[7000,0],[10000,0],[10000,3000],[7000,3000]]);
 expect(plan.rooms).toHaveLength(2);
 const curved=plan.rooms.find(r=>r.wallBoundary!.wallIds.length>4)!;
 expect(curved).toBeDefined();expect(polygonArea(curved.boundary)).toBeGreaterThan(5_000_000);
 expect(deriveRoomBoundary(curved,plan.walls).ok).toBe(true);
});
