import {it,expect} from 'vitest';
import {materialConditionsFor,validMaterialConditions} from '../../apps/web/src/material-conditions';
it('uses one compatible default for estimates and recommendation requests',()=>{
 expect(materialConditionsFor({})).toEqual({kerfMm:0,allowRotation:true});
 expect(materialConditionsFor({appliedPattern:{value:{materialOptions:{kerfMm:3,allowRotation:false}}}})).toEqual({kerfMm:3,allowRotation:false});
 expect(materialConditionsFor({materialConditions:{kerfMm:0,allowRotation:false},appliedPattern:{value:{materialOptions:{kerfMm:3,allowRotation:true}}}})).toEqual({kerfMm:0,allowRotation:false});
});
it('accepts explicit zero and rejects invalid persisted process conditions',()=>{
 expect(validMaterialConditions({kerfMm:0,allowRotation:false})).toBe(true);
 for(const value of [{kerfMm:-1,allowRotation:true},{kerfMm:NaN,allowRotation:true},{kerfMm:Infinity,allowRotation:false},{kerfMm:3,allowRotation:'yes'}])expect(validMaterialConditions(value)).toBe(false);
});
