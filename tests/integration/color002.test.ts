import {expect,it} from 'vitest'
import {fixtures} from '@tessora/fixtures'
import type {FloorPlan,Point,Room} from '@tessora/contracts'
import {archetypes,generatePlan} from '@tessora/floorplan-gen'
import {compose,inspectFraming,recommend,sightline,verticalFov} from '../../apps/web/src/composition'
import {furnishFloorPlan} from '../../apps/web/src/floorplan-furnish'
import {horizontal,dimensions,footprint,valid} from '../../apps/web/src/lens'
function floor(a=0){
 const outer:Point[]=[[0,0],[4600,0],[4600,5300],[0,5300]].map(([x,y])=>[x*Math.cos(a)-y*Math.sin(a),x*Math.sin(a)+y*Math.cos(a)])
 const room:Room={id:'test',boundary:{outer,holes:[]}}
 const p:FloorPlan={...fixtures[0].input.plan,rooms:[room],walls:[],openings:[],windows:[],elements:[],connections:[]}
 return {room,p}
}
it.each([0,.45,1.9])('uses actual room normals and keeps the verticals upright after rotation %s',a=>{
 const {p,room}=floor(a)
 const best=recommend(p,[],{}).get(room.id)![0]
 const {lens:l}=best
 expect(valid(l,p,[],{})).toBe(true)
 expect(Math.sin((l.yaw-a)*2)).toBeCloseTo(0)
 expect(best.axis).toBeCloseTo(1)
 expect(l.pitch).toBe(0)
 expect(best.rearGap).toBeCloseTo(150)
 expect(best.wallWidth).toBeLessThan(.7)
 expect(best.wallHeight).toBeLessThan(.8)
 expect(best.sides).toBeGreaterThan(0)
 expect(sightline(room,l,l.ratio).depth).toBeCloseTo(best.depth)
 expect(compose(p,room,[],{})).toEqual(recommend(p,[],{}).get(room.id))
})
it('converts the horizontal 75 degree reference without confusing the vertical FOV',()=>{
 const fov=verticalFov(75,16/9)
 expect(horizontal(fov,16/9)*180/Math.PI).toBeCloseTo(75)
 expect(fov).toBeLessThan(50)
})
it('keeps the saved lens untouched when a new cabinet blocks it',()=>{
 const {p,room}=floor()
 const old=compose(p,room,[],{})[0].lens
 const copy=structuredClone(old)
 const items=[{id:'123',asset:'case',x:old.x,y:old.y,angle:0,scale:1}]
 expect(valid(old,p,items,{})).toBe(false)
 expect(valid(compose(p,room,items,{})[0].lens,p,items,{})).toBe(true)
 expect(old).toEqual(copy)
 expect(compose({...p,elements:[{id:'block',footprint:room.boundary,role:'reference'}]},room,[],{})).toEqual([])
})
it('matches independent local scales with rotated plan extents',()=>{
 const t={id:'t',asset:'coffee',x:0,y:0,angle:90,scale:1,factors:[1.3,.9,1.1] as [number,number,number]}
 const size=dimensions(t),box=footprint(t).outer
 expect(size.w).toBeCloseTo(1430)
 expect(Math.max(...box.map(q=>q[1]))*2).toBeCloseTo(size.w)
 expect(Math.max(...box.map(q=>q[0]))*2).toBeCloseTo(size.d)
})

it('avoids half-cropping furniture in living rooms and bedrooms across furnished AI floorplans',()=>{
 // 1. Standalone furnished living room (modern sofa + coffee + TV + floor lamp)
 const {p,room}=floor()
 const livingItems=[
  {id:'sofa',asset:'sofa_line',x:2300,y:950,angle:180,scale:1},
  {id:'coffee',asset:'coffee_line',x:2300,y:2150,angle:180,scale:1},
  {id:'tv',asset:'tvunit_line',x:2300,y:4950,angle:0,scale:1},
  {id:'lamp',asset:'lamp_line',x:850,y:950,angle:0,scale:1},
 ]
 const livingBest=compose(p,room,livingItems,{})[0]
 expect(livingBest).toBeDefined()
 expect(livingBest.lens.pitch).toBe(0)
 expect(livingBest.lens.shift).toBe(0)
 expect(livingBest.lens.height).toBe(1400)
 expect(livingBest.axis).toBeCloseTo(1)
 expect(livingBest.cropped).toBe(0)
 expect(livingBest.heroComplete).toBeGreaterThanOrEqual(1)
 expect(livingBest.fovHorizontal).toBeGreaterThanOrEqual(55)
 expect(livingBest.fovHorizontal).toBeLessThanOrEqual(82)
 const livingReport=inspectFraming(room,livingBest.lens,livingItems,{})
 expect(livingReport.filter(f=>f.status==='cropped')).toHaveLength(0)
 // Frontal long-sofa midpoint sits dead-center horizontally (ndcX ≈ 0) with exact 50/50 ceiling & floor!
 const sDx=livingItems[0].x-livingBest.lens.x,sDy=livingItems[0].y-livingBest.lens.y
 const sZf=sDx*Math.cos(livingBest.lens.yaw)+sDy*Math.sin(livingBest.lens.yaw)
 const sXr=sDx*Math.sin(livingBest.lens.yaw)-sDy*Math.cos(livingBest.lens.yaw)
 const tanH=Math.tan(horizontal(livingBest.lens.fov,livingBest.lens.ratio)/2)
 expect(Math.abs(sXr/(sZf*tanH))).toBeLessThan(0.08)

 // 2. Real AI-generated self-built houses (10x10m square, 6x15m narrow-deep, 155m2 L-garden)
 const scenarios=[
  {id:'detached-compact-villa',areaM2:100,bedrooms:2,bathrooms:1,planShape:'rectangular' as const,footprintM:{widthM:10,depthM:10}},
  {id:'detached-compact-villa',areaM2:90,bedrooms:2,bathrooms:1,planShape:'rectangular' as const,footprintM:{widthM:6,depthM:15}},
  {id:'detached-l-garden',areaM2:155,bedrooms:3,bathrooms:2,planShape:'l-shape' as const},
 ]
 for(const cfg of scenarios){
  const seed=archetypes.find(a=>a.id===cfg.id)!
  const prop=generatePlan(seed,{buildingType:'detached',...cfg,traits:cfg.planShape==='l-shape'?['courtyard']:[]})
  const items=furnishFloorPlan(prop.plan,prop.details,Object.fromEntries(prop.archetype.rooms.map(r=>[r.id,r.role])))
  const recs=recommend(prop.plan,items,prop.details)
  for(const rm of prop.plan.rooms){
   const top=recs.get(rm.id)?.[0]
   if(!top)continue
   // Strict 50/50 ceiling-and-floor symmetry on EVERY room: eye = height / 2, pitch = 0, shift = 0!
   expect(top.lens.pitch).toBe(0)
   expect(top.lens.shift).toBe(0)
   expect(top.lens.height).toBe(1400)
   expect(valid(top.lens,prop.plan,items,prop.details)).toBe(true)
   const framing=inspectFraming(rm,top.lens,items,prop.details)
   if(rm.id==='L'){
    expect(top.fovHorizontal,`${cfg.id} ${cfg.areaM2} 客餐厅 hfov`).toBeLessThanOrEqual(84)
    expect(framing.filter(f=>f.status==='cropped'&&!f.horizIntact&&f.tier==='hero'),`${cfg.id} ${cfg.areaM2} 客餐厅 sideways-cropped hero`).toHaveLength(0)
    expect(framing.filter(f=>f.status==='cropped'&&f.tier==='major'),`${cfg.id} ${cfg.areaM2} 客餐厅 cropped major`).toHaveLength(0)
    // Camera must stand inside the spacious living-dining pavilion and frame the long sofa (not just the dining table)!
    expect(framing.filter(f=>f.status==='hidden').length,`${cfg.id} ${cfg.areaM2} 客餐厅 hidden count`).toBeLessThanOrEqual(2)
    expect(framing.some(f=>f.horizIntact&&f.asset.startsWith('sofa')),`${cfg.id} ${cfg.areaM2} 客餐厅 sofa visible`).toBe(true)
   }
   if(rm.id==='A'){
    expect(top.fovHorizontal,`${cfg.id} ${cfg.areaM2} 主卧 hfov`).toBeLessThanOrEqual(84)
    // Never slice the bed sideways (left/right edges intact) and always frame the bed rather than a blank wall!
    expect(framing.filter(f=>f.status==='cropped'&&!f.horizIntact&&f.tier==='hero'),`${cfg.id} ${cfg.areaM2} 主卧 sideways-cropped hero`).toHaveLength(0)
    expect(framing.some(f=>f.horizIntact&&f.tier==='hero'),`${cfg.id} ${cfg.areaM2} 主卧 hero visible`).toBe(true)
   }
  }
 }
})
