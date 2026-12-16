import {expect,it} from 'vitest'
import {fixtures} from '@tessora/fixtures'
import type {FloorPlan,Point,Room} from '@tessora/contracts'
import {compose,recommend,sightline,verticalFov} from '../../apps/web/src/composition'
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
