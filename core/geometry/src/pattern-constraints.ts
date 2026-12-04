import type { MaterialPatternContext, PatternConstraintRecord, Polygon, QuarterTurn } from '@tessora/contracts';
import { validatePolygon } from '@tessora/contracts';

const axis=(n:number)=>((n%180)+180)%180;
export function validateMaterialPattern(context:MaterialPatternContext,tileSpecId:string,tileIds:readonly string[]) {
 if(!context.revision.trim()||!context.faces.length||context.faces.length>256||context.constraints.length>256)throw Error('花纹版本、砖面或约束数量无效。');
 const faces=new Map(context.faces.map(f=>[f.faceId,f]));
 if(faces.size!==context.faces.length||!faces.has(context.defaultFaceId))throw Error('砖面标识重复或默认砖面不存在。');
 for(const f of context.faces){if(!f.faceId||f.tileSpecId!==tileSpecId||!f.resourceId)throw Error('砖面与真实瓷砖规格不兼容。');
  if(f.declaredDirection&&(!Number.isFinite(f.declaredDirection.directionDeg)||typeof f.declaredDirection.confirmed!=='boolean'||!['user-confirmed','manufacturer'].includes(f.declaredDirection.source)))throw Error('砖面方向声明无效。');}
 const assignments=new Set<string>();
 for(const a of context.assignments??[]){if(assignments.has(a.tileInstanceId)||!tileIds.includes(a.tileInstanceId)||!faces.has(a.faceId))throw Error('砖面分配重复或引用了未知实例。');assignments.add(a.tileInstanceId);}
 const ids=new Set<string>();
 for(const c of context.constraints){
  if(!c.id||ids.has(c.id)||!['hard','soft'].includes(c.strength)||!['image-inferred','user-confirmed','manufacturer'].includes(c.source))throw Error('花纹约束标识或来源无效。');ids.add(c.id);
  if(c.tileInstanceIds&&(c.tileInstanceIds.length===0||c.tileInstanceIds.some(id=>!tileIds.includes(id))))throw Error('花纹约束引用了未知铺贴实例。');
  if(c.strength==='hard'&&(c.confirmed!==true||c.source==='image-inferred'))throw Error('图像推断或未确认的花纹属性不能直接作为硬约束。');
  const r=c.rule;
  if(r.kind==='face'){if(!faces.has(r.faceId))throw Error('指定砖面不存在。');}
  else if(r.kind==='rotation'){if(!r.allowedRotationsDeg.length||r.allowedRotationsDeg.some(a=>!Number.isFinite(a)||a<0||a>=360)||new Set(r.allowedRotationsDeg).size!==r.allowedRotationsDeg.length)throw Error('允许安装方向必须为0至360度之间不重复的有限角度。');}
  else if(r.kind==='direction'){if(!Number.isFinite(r.directionDeg)||!Number.isFinite(r.toleranceDeg)||r.toleranceDeg<0||r.toleranceDeg>90)throw Error('花纹方向与容差无效。');}
  else if(r.kind==='source-region'){if(!validatePolygon(r.region).ok)throw Error('原砖花纹位置区域无效。');}
  else if(r.kind==='continuous-pair'){if(c.strength==='hard')throw Error('当前材料求解器尚不能验证连续拼接硬约束，请提供并验证厂家拼接方案后再计算。');}
  else throw Error('未知花纹约束类型。');
 }
}
export function constraintsFor(context:MaterialPatternContext,tileInstanceId:string):readonly PatternConstraintRecord[] {
 return context.constraints.filter(c=>!c.tileInstanceIds||c.tileInstanceIds.includes(tileInstanceId));
}
export function faceForDemand(context:MaterialPatternContext,tileInstanceId:string):string {
 const assigned=context.assignments?.find(a=>a.tileInstanceId===tileInstanceId)?.faceId;
 const hard=constraintsFor(context,tileInstanceId).filter(c=>c.strength==='hard'&&c.rule.kind==='face').map(c=>c.rule.kind==='face'?c.rule.faceId:'');
 if(new Set(hard).size>1||(assigned&&hard.some(face=>face!==assigned)))throw Error('砖面指定与已确认的硬约束冲突。');
 return hard[0]??assigned??context.defaultFaceId;
}
export function checkPatternPlacement(context:MaterialPatternContext,tileInstanceId:string,faceId:string,rotation:number,piece:Polygon,
 contains:(region:Polygon,piece:Polygon)=>boolean):{allowed:boolean;softViolations:readonly string[]} {
 const face=context.faces.find(f=>f.faceId===faceId);
 if(!face)return {allowed:false,softViolations:[]};
 const worldRotation=(((-rotation)%360)+360)%360 as QuarterTurn;
 const violations:string[]=[];let allowed=true;
 for(const c of constraintsFor(context,tileInstanceId)){
  const r=c.rule;
  let satisfied=false;
  if(r.kind==='face')satisfied=faceId===r.faceId;
  else if(r.kind==='rotation')satisfied=r.allowedRotationsDeg.some(a=>Math.abs(((a-worldRotation+540)%360)-180)<1e-7);
  else if(r.kind==='direction'){
   const declaration=face.declaredDirection;
   if(declaration?.confirmed===true){const difference=Math.abs(axis(declaration.directionDeg+worldRotation)-axis(r.directionDeg));satisfied=Math.min(difference,180-difference)<=r.toleranceDeg;}
  } else if(r.kind==='source-region')satisfied=contains(r.region,piece);
  // A soft continuous relation remains unsatisfied/unknown rather than fabricated as continuous.
  if(!satisfied){if(c.strength==='hard')allowed=false;else violations.push(c.id);}
 }
 return {allowed,softViolations:violations};
}
