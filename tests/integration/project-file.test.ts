import { expect, it } from 'vitest';
import { fixtures } from '@tessora/fixtures';
import { openFixture } from '../../apps/web/src/workspace';
import { parseProjectFile } from '../../apps/web/src/project-file';
const draft = openFixture(fixtures[4]).draft;
const file = {version:3,fixtureId:'F05',draft,calibrateDistanceMm:3200,underlay:{url:'data:image/png;base64,aGVsbG8=',origin:[-100,200],widthMm:4200,heightMm:3200,opacity:.4,visible:true}};
it('roundtrips every region and calibrated underlay, and explicitly migrates legacy v2',()=>{
  expect(parseProjectFile(JSON.parse(JSON.stringify(file)))).toEqual(file);
  const legacy = parseProjectFile({version:2,fixtureId:'F05',draft});
  expect(legacy.version).toBe(3);
  expect(legacy.draft).toEqual(draft);
  expect(legacy.underlay).toBeUndefined();
});
it('rejects unknown versions, malformed facts, lost references and invalid calibration before application',()=>{
  for(const invalid of [
    {...file,version:99}, {...file,draft:{...draft,plan:{...draft.plan,walls:null}}},
    {...file,draft:{...draft,activeZoneId:'missing'}},
    {...file,draft:{...draft,zones:[{...draft.zones![0],roomIds:['missing']}]}},
    {...file,underlay:{...file.underlay,widthMm:-1}},
    {...file,underlay:{...file.underlay,url:'https://external.invalid/floor.png'}},
    {...file,calibrateDistanceMm:0},
  ]) expect(()=>parseProjectFile(invalid)).toThrow();
});
