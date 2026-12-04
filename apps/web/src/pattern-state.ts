import type { FloorPlan,TilingZone } from '@tessora/contracts';
import type { ZoneDesign,Draft } from './workspace';
import type { StudioResult } from './studio-engine';
import { surfaceRevision } from './tile-surfaces';
export function patternSourceKey(plan:FloorPlan,zone:TilingZone,design:ZoneDesign,surfaces:Draft['surfaces']) {
 return JSON.stringify([plan.revision,zone,design.tile,design.layout,surfaceRevision(surfaces)]);
}
export function restoreAppliedPattern(result:StudioResult,plan:FloorPlan,zone:TilingZone,design:ZoneDesign,surfaces:Draft['surfaces']):StudioResult {
 const saved=design.appliedPattern;
 if(!saved||saved.sourceKey!==patternSourceKey(plan,zone,design,surfaces))return result;
 const ids=new Set(result.tiles.map(t=>t.id)),faces=new Set(surfaces?.faces.filter(f=>f.confirmed).map(f=>f.id));
 if(saved.value.assignments.some(a=>!ids.has(a.tileInstanceId)||!faces.has(a.faceId)))return result;
 return {...result,pattern:saved.value};
}

export function validAppliedPattern(value:unknown):boolean {
 if(!value||typeof value!=='object')return false;
 const x=value as {sourceKey?:unknown;value?:unknown};if(typeof x.sourceKey!=='string'||!x.value||typeof x.value!=='object')return false;
 const p=x.value as Record<string,unknown>;
 if(typeof p.surfaceRevision!=='string'||!['material','visual','balanced'].includes(String(p.strategy))||!Array.isArray(p.assignments)||p.assignments.length>10000||!Array.isArray(p.metrics)||!Array.isArray(p.unavailableObjectives)||!p.values||typeof p.values!=='object')return false;
 const ids=new Set<string>();for(const a of p.assignments){if(!a||typeof a.tileInstanceId!=='string'||typeof a.faceId!=='string'||ids.has(a.tileInstanceId))return false;ids.add(a.tileInstanceId);}
 if(!Object.values(p.values).every(v=>v===null||(typeof v==='number'&&Number.isFinite(v))))return false;
 if(p.materialOptions){const o=p.materialOptions as Record<string,unknown>;if(typeof o.kerfMm!=='number'||!Number.isFinite(o.kerfMm)||o.kerfMm<0||typeof o.allowRotation!=='boolean')return false;}
 return p.material===undefined;
}
