import type { PatternAffine, PatternTextureMapping, Point, Polygon, TileInstance, TileSpec } from '@tessora/contracts';
import type { MaterialAllocation } from './materials';
const turn=(angle:number):PatternAffine=>{
 const normalized=((angle%360)+360)%360;
 if(normalized===0)return [1,0,0,1,0,0];if(normalized===90)return [0,1,-1,0,0,0];
 if(normalized===180)return [-1,0,0,-1,0,0];if(normalized===270)return [0,-1,1,0,0,0];
 if(!Number.isFinite(angle))throw Error('纹理方向必须是有限角度。');
 const radians=normalized*Math.PI/180,c=Math.cos(radians),s=Math.sin(radians);return [c,s,-s,c,0,0];
};
export function applyPatternAffine(matrix:PatternAffine,[x,y]:Point):Point {
 return [matrix[0]*x+matrix[2]*y+matrix[4],matrix[1]*x+matrix[3]*y+matrix[5]];
}
function mapPolygon(p:Polygon,matrix:PatternAffine):Polygon {return {outer:p.outer.map(p=>applyPatternAffine(matrix,p)),holes:p.holes.map(r=>r.map(p=>applyPatternAffine(matrix,p)))};}
function inverse(matrix:PatternAffine):PatternAffine {
 const [a,b,c,d,e,f]=matrix,det=a*d-b*c;
 if(Math.abs(det-1)>1e-10)throw Error('原砖映射不得包含镜像或缩放。');
 return [d/det,-b/det,-c/det,a/det,(c*f-d*e)/det,(b*e-a*f)/det];
}
function mapping(matrix:PatternAffine,source:Polygon,tile:TileSpec,rootId?:string,faceId?:string):PatternTextureMapping {
 if(![tile.widthMm,tile.heightMm].every(n=>Number.isFinite(n)&&n>0))throw Error('真实瓷砖规格无效。');
 const points=[source.outer,...source.holes].flat();
 if(points.some(p=>!p.every(Number.isFinite)||p[0]<-1e-3||p[1]<-1e-3||p[0]>tile.widthMm+1e-3||p[1]>tile.heightMm+1e-3))throw Error('纹理来源超出真实原砖范围。');
 const [a,b,c,d,e,f]=matrix;
 const uv=(p:Point):Point=>[p[0]/tile.widthMm,1-p[1]/tile.heightMm];
 return {origin:'original-tile-mm-bottom-left',uvOrigin:'image-top-left',rootId,faceId,widthMm:tile.widthMm,heightMm:tile.heightMm,
  sourceToWorld:matrix,imageToWorld:[a,b,-c,-d,e+c*tile.heightMm,f+d*tile.heightMm],sourceRegion:source,
  sourceUV:{outer:source.outer.map(uv),holes:source.holes.map(r=>r.map(uv))}};
}
/** Use the whole original image rectangle and clip by the actual installed components. */
export function textureMappingForTile(tile:TileInstance,spec:TileSpec,componentShape?:Polygon):PatternTextureMapping {
 if(tile.tileId!==spec.id)throw Error('砖面规格与铺贴实例不一致。');
 const r=turn(tile.angleDegrees),matrix:PatternAffine=[r[0],r[1],r[2],r[3],tile.localOrigin[0],tile.localOrigin[1]];
 // Verifies supplied nominal coordinates instead of stretching an image over an arbitrary component.
 const nominal=mapPolygon(tile.nominal,inverse(matrix));
 const xs=nominal.outer.map(p=>p[0]),ys=nominal.outer.map(p=>p[1]);
 if(Math.abs(Math.min(...xs))>1e-3||Math.abs(Math.min(...ys))>1e-3||Math.abs(Math.max(...xs)-spec.widthMm)>1e-3||Math.abs(Math.max(...ys)-spec.heightMm)>1e-3)throw Error('原砖几何与纹理尺寸基准不一致。');
 return mapping(matrix,mapPolygon(componentShape??tile.nominal,inverse(matrix)),spec);
}
/** The material solver's placement maps normalized demand -> root material; invert it for rendering. */
export function textureMappingForAllocation(allocation:MaterialAllocation,installedShape:Polygon,spec:TileSpec):PatternTextureMapping {
 if(!installedShape.outer.length)throw Error('缺少安装构件。');
 const x=Math.min(...installedShape.outer.map(p=>p[0])),y=Math.min(...installedShape.outer.map(p=>p[1]));
 const r=turn(-allocation.rotation),offset=applyPatternAffine(r,allocation.translation);
 const local:PatternAffine=[r[0],r[1],r[2],r[3],-offset[0],-offset[1]];
 const w=allocation.demandToWorld;
 const matrix:PatternAffine=w?[w[0]*local[0]+w[2]*local[1],w[1]*local[0]+w[3]*local[1],w[0]*local[2]+w[2]*local[3],w[1]*local[2]+w[3]*local[3],w[0]*local[4]+w[2]*local[5]+w[4],w[1]*local[4]+w[3]*local[5]+w[5]]:[r[0],r[1],r[2],r[3],x-offset[0],y-offset[1]];
 const mapped=mapPolygon(allocation.piece,matrix);
 // Existing clipping adapter may reorder loops; compare vertex sets, not enumeration order.
 const close=(a:Point,b:Point)=>Math.hypot(a[0]-b[0],a[1]-b[1])<=.001;
 if(mapped.outer.length!==installedShape.outer.length||!mapped.outer.every(p=>installedShape.outer.some(q=>close(p,q)))
  ||mapped.holes.length!==installedShape.holes.length||mapped.holes.some(h=>!installedShape.holes.some(g=>g.length===h.length&&h.every(p=>g.some(q=>close(p,q))))))throw Error('裁切来源与安装几何不一致，请重新核算材料。');
 return mapping(matrix,allocation.piece,spec,allocation.rootId,allocation.faceId);
}
