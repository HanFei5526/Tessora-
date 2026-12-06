export interface MaterialConditions {readonly kerfMm:number;readonly allowRotation:boolean}
export interface MaterialConditionSource {readonly materialConditions?:MaterialConditions;readonly appliedPattern?:{readonly value:{readonly materialOptions?:MaterialConditions}}}
/** One shared policy for live estimates and recommendation requests. Legacy default retained. */
export function materialConditionsFor(design:MaterialConditionSource):MaterialConditions {
 return design.materialConditions??design.appliedPattern?.value.materialOptions??{kerfMm:0,allowRotation:true};
}
export function validMaterialConditions(value:unknown):value is MaterialConditions {
 if(!value||typeof value!=='object')return false;
 const v=value as Record<string,unknown>;return typeof v.kerfMm==='number'&&Number.isFinite(v.kerfMm)&&v.kerfMm>=0&&typeof v.allowRotation==='boolean';
}
