import * as T from 'three'

export function snapshot(scene:T.Scene,camera:T.Camera) {
  scene.updateMatrixWorld(true)
  camera.updateMatrixWorld(true)
  const meshes:unknown[]=[], lights:unknown[]=[]
  scene.traverseVisible(o=>{
    if(o instanceof T.Light){
      const target=o instanceof T.DirectionalLight||o instanceof T.SpotLight ? o.target.getWorldPosition(new T.Vector3()).toArray():undefined
      lights.push({type:o.type,matrix:o.matrixWorld.elements.slice(),target,color:o.color.toArray(),power:o.intensity,shadow:o.castShadow})
    }
    if(o.userData.helper||o.userData.selection||!(o instanceof T.Mesh)) return
    const g:T.BufferGeometry=o.geometry
    const pos=g.getAttribute('position')
    if(!pos?.count)return
    const indices=g.index?Array.from(g.index.array):Array.from({length:pos.count},(_,i)=>i)
    const groups=Array.isArray(o.material)?g.groups:[{start:0,count:indices.length,materialIndex:0}]
    for(const group of groups){
      const m:T.MeshPhysicalMaterial=Array.isArray(o.material)?o.material[group.materialIndex??0]:o.material
      if(!m.visible)continue
      if(!m.color)throw Error(o.uuid+' 材质不支持 '+m.type)
      meshes.push({id:o.uuid,matrix:o.matrixWorld.elements.slice(),position:Array.from(pos.array),
        indices:indices.slice(group.start,group.start+group.count),
        material:{id:m.uuid,color:m.color.toArray(),metal:m.metalness,rough:m.roughness,alpha:m.opacity}})
    }
  })
  return {version:1,unit:'mm',axis:'Z_UP',sceneId:scene.uuid,meshes,lights,
    camera:{matrix:camera.matrixWorld.elements.slice(),projection:camera.projectionMatrix.elements.slice(),type:camera.type}}
}
