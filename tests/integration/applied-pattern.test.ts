import {it,expect} from 'vitest';
import {patternSourceKey,restoreAppliedPattern,validAppliedPattern} from '../../apps/web/src/pattern-state';
import {openFixture,workspaceReducer} from '../../apps/web/src/workspace';
import {fixtures} from '@tessora/fixtures';
import type {StudioResult} from '../../apps/web/src/studio-engine';
it('preserves chosen assignments through JSON and undo, rejects invalidated source versions',()=>{
 const w=openFixture(fixtures[0]),d=w.draft,z=d.zones![0],design=d.zoneDesigns![z.id];
 const value={surfaceRevision:'s',strategy:'balanced' as const,assignments:[],metrics:[],values:{'material-count':3},unavailableObjectives:[],materialOptions:{kerfMm:3,allowRotation:false}};
 const selected={...design,appliedPattern:{sourceKey:patternSourceKey(d.plan,z,design,d.surfaces),value}};
 expect(validAppliedPattern(JSON.parse(JSON.stringify(selected.appliedPattern)))).toBe(true);
 const result={tiles:[]} as unknown as StudioResult;
 expect(restoreAppliedPattern(result,d.plan,z,selected,d.surfaces).pattern).toEqual(value);
 expect(restoreAppliedPattern(result,{...d.plan,revision:'changed'},z,selected,d.surfaces).pattern).toBeUndefined();
 const edited=workspaceReducer(w,{type:'edit',draft:{...d,zoneDesigns:{...d.zoneDesigns,[z.id]:selected}}});
 const back=workspaceReducer(edited,{type:'undo'});const redo=workspaceReducer(back,{type:'redo'});
 expect(redo.draft.zoneDesigns![z.id].appliedPattern).toEqual(selected.appliedPattern);
});
it('rejects duplicate references and unverified saved material receipts',()=>{
 const value={surfaceRevision:'s',strategy:'balanced',assignments:[{tileInstanceId:'t',faceId:'f'},{tileInstanceId:'t',faceId:'f'}],metrics:[],values:{},unavailableObjectives:[]};
 expect(validAppliedPattern({sourceKey:'k',value})).toBe(false);
 expect(validAppliedPattern({sourceKey:'k',value:{...value,assignments:[],material:{stockCount:0}}})).toBe(false);
});
