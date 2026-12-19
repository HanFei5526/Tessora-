// Millimetres, Y up, positive Z faces the viewer. Bake one indexed primitive per finish.
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync } from 'node:fs';

function word(n, big = false) {
  const b = Buffer.alloc(4);
  if (big) b.writeUInt32BE(n); else b.writeUInt32LE(n);
  return b;
}
function chunk(type, data) {
  const bytes = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([word(data.length,true), bytes, word(crc32(bytes),true)]);
}
// Seamless tonal grain and weave. Tinted by the slot's linear base colour.
function textile(wood) {
  const size = 256, data = Buffer.alloc(size*(size+1));
  let seed = 28;
  for(let j=0;j<size;j++) for(let i=0;i<size;i++){
    const x=i*Math.PI/128, y=j*Math.PI/128;
    seed = Math.imul(seed,1664525)+1013904223 >>> 0;
    const f = y*22+2*Math.sin(x+Math.sin(3*y)) + .6*Math.cos(x*3+5*y);
    const shade = wood ? 232+8*Math.sin(f)+5*Math.cos(3*f)+4*Math.sin(6*y+x) :
      232+7*Math.sin(x*64)*Math.cos(y*64)+4*Math.sin(y*85);
    data[j*(size+1)+i+1] = Math.min(255,shade+(seed/2**32-.5)*(wood?11:28));
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.concat([word(size,true),word(size,true),Buffer.from([8,0,0,0,0])])),
    chunk('IDAT',deflateSync(data)),chunk('IEND',Buffer.alloc(0))]);
}
const maps = {wood:textile(true),linen:textile(false)};
const vector = p => new T.Vector3(...p);
export function atelier() {
  const parts = new Map();
  function put(mat, g, p, rotation=[0,0,0]) {
    g.applyQuaternion(new T.Quaternion().setFromEuler(new T.Euler(...rotation)));
    g.translate(...p);
    if (!parts.has(mat)) parts.set(mat,[]);
    parts.get(mat).push(g.index ? g : mergeVertices(g));
  }
  function box(m,p,size,r=5,rot,bulge=0) {
    if (!bulge) {
      put(m,new RoundedBoxGeometry(...size,r>30?5:r>9?3:1,r),p,rot);
      return;
    }
    // Subdivide the broad panels too. Project onto a filleted core, then inflate
    // the faces, keeping a shared normal at the seams between the six UV charts.
    const g=new T.BoxGeometry(1,1,1,16,16,16);
    const {position,normal,uv}=g.attributes;
    const radius=Math.min(r,...size.map(v=>v*.49));
    const half=vector(size).multiplyScalar(.5);
    const core=half.clone().subScalar(radius);
    for(let i=0;i<position.count;i++){
      const cube=new T.Vector3().fromBufferAttribute(position,i).multiplyScalar(2);
      const a=vector(cube.toArray().map((t,j)=>{
        const c=size[j]/2-radius;
        return Math.sign(t)*(Math.min(1,Math.abs(t)*2)*c+Math.max(0,Math.abs(t)*2-1)*radius);
      }));
      const n=a.clone().clamp(core.clone().negate(),core);
      const dir=a.sub(n).normalize();
      n.addScaledVector(dir,radius);
      const v=n.clone().divide(half).toArray();
      const face=new T.Vector3().fromBufferAttribute(normal,i);
      const axes=face.x?[2,1]:face.y?[0,2]:[0,1];
      uv.setXY(i,...axes.map(j=>v[j]*.5+.5));
      const w=v.map((_,j)=>(1-v[(j+1)%3]**2)*(1-v[(j+2)%3]**2));
      const weights=dir.clone().multiply(dir);
      n.addScaledVector(dir,bulge*vector(w).dot(weights));
      const slope=vector(v.map((t,j)=>4*bulge*t/size[j]*(1-weights.getComponent(j))));
      dir.add(slope).normalize();
      position.setXYZ(i,n.x,n.y,n.z);
      normal.setXYZ(i,dir.x,dir.y,dir.z);
    }
    put(m,g,p,rot);
  }
  function post(m,a,b,r,t=r,sides=20) {
    const dir=vector(b).sub(vector(a));
    const g=new T.CylinderGeometry(t,r,dir.length(),sides);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),dir.normalize()));
    put(m,g,vector(a).lerp(vector(b),.5).toArray());
  }
  function tube(m,path,r,closed=false) {
    const curve=new T.CatmullRomCurve3(path.map(vector),closed);
    put(m,new T.TubeGeometry(curve,path.length*6,r,12,closed),[0,0,0]);
    if(!closed) for(const p of [path[0],path.at(-1)]) ball(m,p,[r,r,r]);
  }
  function ball(m,p,r) {
    put(m,new T.SphereGeometry(1,32,18).scale(...r),p);
  }
  function turn(m,p,profile,scale=1,sides=56) {
    const g=new T.LatheGeometry(profile.map(v=>new T.Vector2(...v)),sides);
    if(m==='top') {
      const r=Math.max(...profile.map(([x])=>x));
      const {position,uv}=g.attributes;
      for(let i=0;i<position.count;i++)
        uv.setXY(i,.5+position.getX(i)/(2*r),.5+position.getZ(i)/(2*r));
    }
    put(m,g.scale(1,1,scale),p);
  }
  function oval(m,p,w,h,d=w,b=6) {
    const r=w/2,l=h/2;
    b=Math.min(b,h*.42,r*.4);
    turn(m,p,[[0,-l],[r-b,-l],[r-b*.28,-l+b*.28],[r,-l+b],[r,l-b],
      [r-b*.28,l-b*.28],[r-b,l],[0,l]],d/w);
  }
  function exportAsset(file,id,colors){
    const bounds=new T.Box3();
    for(const list of parts.values()) for(const g of list) { g.computeBoundingBox(); bounds.union(g.boundingBox); }
    const center=bounds.getCenter(new T.Vector3());
    const {x:w,y:h,z:d}=bounds.getSize(new T.Vector3());
    const primitives=[], chunks=[],slots=[],textures=new Map();
    let length=0,triangles=0;
    const doc={asset:{version:'2.0',generator:'Tessora APP-009'},scene:0,scenes:[{nodes:[0]}],
      nodes:[{mesh:0,name:id}],meshes:[{primitives}],materials:[],bufferViews:[],accessors:[]};
    function view(bytes){
      const v={buffer:0,byteOffset:length,byteLength:bytes.length};
      chunks.push(bytes,Buffer.alloc((-bytes.length)&3));
      length+=(bytes.length+3)&~3;
      return doc.bufferViews.push(v)-1;
    }
    function acc(attribute,type,extra={}){
      const a=attribute.array;
      return doc.accessors.push({bufferView:view(Buffer.from(a.buffer,a.byteOffset,a.byteLength)),
        componentType:a instanceof Float32Array?5126:a instanceof Uint16Array?5123:5125,
        type,count:attribute.count,...extra})-1;
    }
    for(const [key,list] of parts) {
      const g=mergeGeometries(list);
      g.translate(-center.x,-bounds.min.y,-center.z).scale(.001,.001,.001);
      g.computeBoundingBox();
      const {min,max}=g.boundingBox;
      const [color,roughnessFactor=.52,metallicFactor=0,texture]=colors[key];
      const pbr={baseColorFactor:[...new T.Color('#'+color).toArray(),1],roughnessFactor,metallicFactor};
      if(texture) {
        if(!textures.has(texture)) {
          const source=(doc.images??=[]).push({bufferView:view(maps[texture]),mimeType:'image/png'})-1;
          textures.set(texture,(doc.textures??=[]).push({source})-1);
        }
        pbr.baseColorTexture={index:textures.get(texture)};
      }
      const name=id+'__'+key;
      slots.push(name);
      const material=doc.materials.push({name,pbrMetallicRoughness:pbr})-1;
      const {position,normal,uv}=g.attributes;
      const indices=[];
      const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3();
      for(let i=0;i<g.index.count;i+=3){
        const [u,v,t]=g.index.array.subarray(i,i+3);
        a.fromBufferAttribute(position,u); b.fromBufferAttribute(position,v); c.fromBufferAttribute(position,t);
        if(b.sub(a).cross(c.sub(a)).lengthSq()>1e-21) indices.push(u,v,t);
      }
      triangles+=indices.length/3;
      primitives.push({attributes:{POSITION:acc(position,'VEC3',{min:min.toArray(),max:max.toArray()}),
        NORMAL:acc(normal,'VEC3'),TEXCOORD_0:acc(uv,'VEC2')},
        indices:acc(new T.BufferAttribute(new (position.count>65535?Uint32Array:Uint16Array)(indices),1),'SCALAR'),material});
    }
    doc.buffers=[{byteLength:length}];
    const json=Buffer.from(JSON.stringify(doc)), padded=Buffer.concat([json,Buffer.alloc((-json.length)&3,32)]);
    writeFileSync(file,Buffer.concat([Buffer.from('glTF'),word(2),word(28+padded.length+length),
      word(padded.length),Buffer.from('JSON'),padded,word(length),Buffer.from('BIN\0'),...chunks]));
    return {w:+w.toFixed(2),d:+d.toFixed(2),h:+h.toFixed(2),slots,triangles};
  }
  return {box,post,tube,ball,turn,oval,exportAsset};
}
