import {it,expect} from 'vitest'
import * as T from 'three'
import {editor,tag,expandInstances,walls} from '../../apps/web/src/finishes'
import type {FloorPlan} from '@tessora/contracts'
it.each([new T.OrthographicCamera(-1,1,1,-1,.1,50),new T.PerspectiveCamera(60,1,.1,50)])('resolves visible slots after projection',cam=>{
 const scene=new T.Scene(),parent=new T.Group(),material=new T.MeshStandardMaterial()
 scene.add(parent)
 const [front,back]=[2,4].map(z=>{
 const m=new T.Mesh(new T.BoxGeometry(),material)
 m.position.z=-z
 tag(m,String(z),'a','椅','主体')
 parent.add(m)
 return m
 })
 scene.updateMatrixWorld()
 const canvas={getBoundingClientRect:()=>({left:45,top:23,width:500,height:300})} as HTMLCanvasElement
 const api=editor(scene,canvas,()=>cam,()=>{})
 const pick=(alt=false)=>api.pick(295,173,alt)?.id
 expect(pick()).toBe('2')
 front.material.transparent=true
 expect(pick(true)).toBe('4')
 front.visible=false
 expect(pick()).toBe('4')
 front.visible=true
 front.material.clippingPlanes=[new T.Plane(new T.Vector3(1,0,0),-1)]
 expect(pick()).toBe('4')
 parent.visible=false
 expect(pick()).toBeUndefined()
 api.display({[front.userData.slot.key]:0},[],'',false)
 expect(back.material.color.getHex()).toBe(0xffffff)
 expect(front.material.color.getHex()).not.toBe(0xffffff)
})
it('preserves instance transforms and independent keys',()=>{
 const root=new T.Group(),m=new T.InstancedMesh(new T.BoxGeometry(),new T.MeshStandardMaterial(),2)
 root.add(m)
 m.position.x=7
 m.setMatrixAt(1,new T.Matrix4().makeTranslation(3,0,0))
 expandInstances(root)
 const [a,b]=root.children[0].children
 expect(b.getWorldPosition(new T.Vector3()).x).toBe(10)
 expect(a.userData.instanceKey).not.toBe(b.userData.instanceKey)
})
it('separates opposite sides of a single wall',()=>{
 const g=new T.BoxGeometry(1000,100,2800).toNonIndexed()
 const p={walls:[{axis:[[-500,0],[500,0]],id:'wall',thickness:100}],rooms:[]} as unknown as FloorPlan
 const parts=walls(g,p)
 expect(new Set(parts.filter(b=>b.id).map(b=>b.side))).toEqual(new Set(['left','right']))
 expect(parts.flatMap(b=>b.indices)).toHaveLength(36)
})
