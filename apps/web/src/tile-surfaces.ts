import type { TileSpec, PatternFaceFeatures, MaterialPatternContext, TileInstance } from '@tessora/contracts';

export interface SurfaceCrop { readonly x:number; readonly y:number; readonly width:number; readonly height:number }
export interface ConfirmedSurfaceProperties {
  readonly source:'user-confirmed';
  readonly kind:'uniform'|'random'|'directional'|'stone'|'geometric'|'numbered'|'unknown';
  readonly allowedRotations:readonly number[];
  readonly rotationRestricted?:boolean;
  readonly number?:string;
  readonly primaryDirectionDegrees?:number;
}
export type SurfaceFeatures = PatternFaceFeatures;
export interface TileSurface {
  readonly id:string;
  readonly name:string;
  readonly tileId:string;
  readonly widthMm:number;
  readonly heightMm:number;
  readonly originalUrl:string;
  readonly imageUrl:string;
  readonly crop:SurfaceCrop;
  readonly rotationDegrees:number;
  readonly imageWidth:number;
  readonly imageHeight:number;
  readonly features?:SurfaceFeatures;
  readonly confirmed?:ConfirmedSurfaceProperties;
  readonly preferred?: boolean;
  readonly zoneId?: string;
}
export interface SurfaceMetadata {readonly faces:readonly Omit<TileSurface,'originalUrl'|'imageUrl'>[];readonly enabled:boolean}
export interface SurfaceProject {readonly faces:readonly TileSurface[];readonly enabled:boolean}
export interface AssistantHistoryEntry {
  readonly mode:'deterministic-simulator'|'deepseek';readonly text:string;readonly summary:string;readonly createdAt:string;
  readonly audit:readonly {readonly tool:string;readonly state:string;readonly detail:string}[];
}
const object=(value:unknown):value is Record<string,unknown>=>typeof value==='object'&&value!==null&&!Array.isArray(value);
const image=(value:unknown)=>typeof value==='string'&&/^data:image\/(png|jpeg|webp);base64,/i.test(value)&&value.length<=16*1024*1024;
export function validSurfaceProject(value:unknown):value is SurfaceProject {
  if(!object(value)||typeof value.enabled!=='boolean'||!Array.isArray(value.faces)||value.faces.length>16)return false;
  const ids=new Set<string>();
  return value.faces.every(face=>{
    if(!object(face)||typeof face.id!=='string'||!face.id||ids.has(face.id)||typeof face.name!=='string'||typeof face.tileId!=='string'
      ||![face.widthMm,face.heightMm,face.imageWidth,face.imageHeight].every(n=>typeof n==='number'&&Number.isFinite(n)&&n>0)
      ||!image(face.originalUrl)||!image(face.imageUrl)||![0,90,180,270].includes(Number(face.rotationDegrees))||!object(face.crop))return false;
    if (face.preferred !== undefined && typeof face.preferred !== 'boolean') return false;
    if (face.zoneId !== undefined && (typeof face.zoneId !== 'string' || !face.zoneId)) return false;
    ids.add(face.id);
    const c=face.crop;
    if(![c.x,c.y,c.width,c.height].every(n=>typeof n==='number'&&Number.isFinite(n))||Number(c.x)<0||Number(c.y)<0||Number(c.width)<=0||Number(c.height)<=0||Number(c.x)+Number(c.width)>1.0000001||Number(c.y)+Number(c.height)>1.0000001)return false;
    if(face.features!==undefined){
      const f=face.features;
      if(!object(f)||f.faceId!==face.id||f.source!=='image-inferred'||f.continuity!=='unknown'||typeof f.analysisVersion!=='string'
        ||![f.widthPx,f.heightPx].every(n=>typeof n==='number'&&Number.isFinite(n)&&n>0)
        ||![f.directionStrength,f.confidence].every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1)
        ||typeof f.gradientEnergy!=='number'||!Number.isFinite(f.gradientEnergy)||f.gradientEnergy<0
        ||!object(f.edgeSamples)||!['top','right','bottom','left'].every(edge=>{
          const samples=(f.edgeSamples as Record<string,unknown>)[edge];
          return Array.isArray(samples)&&samples.length===32&&samples.every(rgb=>Array.isArray(rgb)&&rgb.length===3&&rgb.every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1));
        })||!object(f.rotationSimilarity)||![0,90,180,270].every(angle=>{const n=(f.rotationSimilarity as Record<string,unknown>)[angle];return typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1;})
        ||!(f.dominantDirectionDeg===null||(typeof f.dominantDirectionDeg==='number'&&Number.isFinite(f.dominantDirectionDeg))))return false;
    }
    if(face.confirmed!==undefined){const p=face.confirmed;if(!object(p)||p.source!=='user-confirmed'||(p.rotationRestricted!==undefined&&typeof p.rotationRestricted!=='boolean')||!['uniform','random','directional','stone','geometric','numbered','unknown'].includes(String(p.kind))||!Array.isArray(p.allowedRotations)||!p.allowedRotations.length||!p.allowedRotations.every(a=>typeof a==='number'&&Number.isFinite(a)&&a>=0&&a<360)||new Set(p.allowedRotations).size!==p.allowedRotations.length||!(p.number===undefined||typeof p.number==='string')||!(p.primaryDirectionDegrees===undefined||(typeof p.primaryDirectionDegrees==='number'&&Number.isFinite(p.primaryDirectionDegrees))))return false;}
    return true;
  });
}
export function matchingSurfaces(project:SurfaceProject|undefined,tile:TileSpec,zoneId?:string):readonly TileSurface[]{
  return selectedSurfaces(project?.faces ?? [], tile, zoneId);
}
export function sameSurfaceSpec(face: Pick<TileSurface, 'tileId'|'widthMm'|'heightMm'>, tile: TileSpec): boolean {
  return face.tileId === tile.id && face.widthMm === tile.widthMm && face.heightMm === tile.heightMm;
}
export function selectedSurfaces<T extends SurfaceMetadata['faces'][number]>(faces: readonly T[], tile: TileSpec, zoneId?: string): readonly T[] {
  const matching = faces.filter(face => sameSurfaceSpec(face, tile) && face.confirmed && (face.zoneId === undefined || face.zoneId === zoneId));
  const preferred = matching.find(face => face.preferred);
  return preferred ? [preferred] : matching;
}
export function surfaceRevision(project:SurfaceMetadata|undefined):string{return JSON.stringify(project?.faces.map(face=>[face.id,face.tileId,face.widthMm,face.heightMm,face.crop,face.rotationDegrees,face.features?.analysisVersion,face.confirmed,...(face.preferred||face.zoneId?[face.preferred,face.zoneId]:[])])??[]);}
export function materialPatternContext(project:SurfaceMetadata|undefined,tile:TileSpec,tiles:readonly TileInstance[],assignments?:readonly {tileInstanceId:string;faceId:string}[],zoneId?:string):MaterialPatternContext|undefined{
  const faces=selectedSurfaces(project?.faces??[],tile,zoneId);if(!faces.length)return;
  const assigned=tiles.map((instance,index)=>({tileInstanceId:instance.id,faceId:assignments?.find(item=>item.tileInstanceId===instance.id)?.faceId??faces[index%faces.length].id}));
  return {revision:JSON.stringify(faces.map(face=>[face.id,face.features?.analysisVersion,face.crop,face.rotationDegrees,face.confirmed])),defaultFaceId:faces[0].id,assignments:assigned,
    faces:faces.map(face=>({faceId:face.id,tileSpecId:tile.id,resourceId:face.id,features:face.features,
      ...(face.confirmed?.primaryDirectionDegrees===undefined?{}:{declaredDirection:{directionDeg:face.confirmed.primaryDirectionDegrees,source:'user-confirmed' as const,confirmed:true}})})),
    constraints:faces.filter(face=>face.confirmed?.rotationRestricted===true).map(face=>({id:face.id+':rotation',strength:'hard' as const,source:'user-confirmed' as const,confirmed:true,
      tileInstanceIds:assigned.filter(item=>item.faceId===face.id).map(item=>item.tileInstanceId),rule:{kind:'rotation' as const,allowedRotationsDeg:face.confirmed!.allowedRotations}}))};
}
export function validAssistantHistory(value:unknown):value is readonly AssistantHistoryEntry[]{
  return Array.isArray(value)&&value.length<=20&&value.every(entry=>object(entry)&&(entry.mode==='deterministic-simulator'||entry.mode==='deepseek')&&typeof entry.text==='string'&&typeof entry.summary==='string'&&typeof entry.createdAt==='string'&&Array.isArray(entry.audit)&&entry.audit.length<=100&&entry.audit.every(item=>object(item)&&typeof item.tool==='string'&&typeof item.state==='string'&&typeof item.detail==='string'));
}
export async function decodeSurface(url:string):Promise<HTMLImageElement>{
  return new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(Error('砖面图片无法读取。'));img.src=url;});
}
/** Explicit normalized crop; pixels remain image units and never set physical TileSpec. */
export async function processSurface(url:string,crop:SurfaceCrop,rotationDegrees:number){
  if(![crop.x,crop.y,crop.width,crop.height].every(Number.isFinite)||crop.x<0||crop.y<0||crop.width<=0||crop.height<=0||crop.x+crop.width>1.0000001||crop.y+crop.height>1.0000001||![0,90,180,270].includes(rotationDegrees))throw Error('请检查0–100%的砖面裁剪范围及直角旋转。');
  const image=await decodeSurface(url);
  const sw=image.naturalWidth*crop.width,sh=image.naturalHeight*crop.height,scale=Math.min(1,1024/Math.max(sw,sh));
  const w=Math.max(1,Math.round(sw*scale)),h=Math.max(1,Math.round(sh*scale)),quarter=rotationDegrees%180!==0;
  const canvas=document.createElement('canvas');canvas.width=quarter?h:w;canvas.height=quarter?w:h;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)throw Error('浏览器无法解析砖面图片。');
  ctx.translate(canvas.width/2,canvas.height/2);ctx.rotate(rotationDegrees*Math.PI/180);
  ctx.drawImage(image,image.naturalWidth*crop.x,image.naturalHeight*crop.y,sw,sh,-w/2,-h/2,w,h);
  const sample=document.createElement('canvas');const ratio=Math.min(1,192/Math.max(canvas.width,canvas.height));sample.width=Math.max(1,Math.round(canvas.width*ratio));sample.height=Math.max(1,Math.round(canvas.height*ratio));
  const sampleContext=sample.getContext('2d',{willReadFrequently:true});if(!sampleContext)throw Error('浏览器无法分析砖面。');sampleContext.drawImage(canvas,0,0,sample.width,sample.height);
  return {imageUrl:canvas.toDataURL('image/png'),imageWidth:canvas.width,imageHeight:canvas.height,pixels:sampleContext.getImageData(0,0,sample.width,sample.height)};
}
