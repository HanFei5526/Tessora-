import { expect, it } from 'vitest';
import {deriveRoomBoundary,rectangle,updateRectangularRoom} from '@tessora/spatial';
import { fixtures } from '@tessora/fixtures';
import { openFixture } from '../../apps/web/src/workspace';
import { parseProjectFile } from '../../apps/web/src/project-file';
const draft = openFixture(fixtures[4]).draft;
const file = {version:3,fixtureId:'F05',draft,calibrateDistanceMm:3200,underlay:{url:'data:image/png;base64,aGVsbG8=',origin:[-100,200],widthMm:4200,heightMm:3200,opacity:.4,visible:true}};
it('roundtrips every region and calibrated underlay, and explicitly migrates legacy v2',()=>{
  const migrated=parseProjectFile(JSON.parse(JSON.stringify(file)));
  expect(migrated.mechanismVersion).toBe(1);
  expect(migrated.draft.plan).toEqual(draft.plan);
  expect(migrated.underlay).toEqual(file.underlay);
  expect(migrated.fixtureId).toBe(file.fixtureId);
  expect(migrated.calibrateDistanceMm).toBe(file.calibrateDistanceMm);
  expect(parseProjectFile(JSON.parse(JSON.stringify(migrated)))).toEqual(migrated);
  for(const zone of migrated.draft.zones??[])if(zone.mode==='independent')for(const id of zone.roomIds){
    const room=draft.plan.rooms.find(r=>r.id===id)!;
    expect(zone.roomOffsetsMm?.[id]).toEqual([0-Math.min(...room.boundary.outer.map(p=>p[0])),0-Math.min(...room.boundary.outer.map(p=>p[1]))]);
  }
  const legacy = parseProjectFile({version:2,fixtureId:'F05',draft});
  expect(legacy.version).toBe(3);
  expect(legacy.draft).toEqual(migrated.draft);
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

it('migrates a legacy wall-axis room from the derived net origin without moving its world grid',()=>{
  const empty={...draft.plan,rooms:[],walls:[],openings:[],connections:[],elements:[]};
  const made=updateRectangularRoom(empty,{id:'axis-room',origin:[1000,2000],width:4000,height:3000,thickness:200},'axis-rev');
  if(!made.ok)throw Error('fixture');
  // Legacy boundary can store wall axes; consumers derive the authoritative usable face.
  const plan={...made.value,rooms:made.value.rooms.map(r=>({...r,boundary:rectangle([1000,2000],4000,3000)}))};
  const zone={...draft.zones![0],id:'axis-zone',roomIds:['axis-room'],mode:'independent' as const};
  const design={...draft.zoneDesigns![draft.zones![0].id],layout:{...draft.layout,offsetMm:[13,29] as const}};
  const migrated=parseProjectFile({version:3,fixtureId:'legacy-axis',draft:{...draft,plan,zones:[zone],zoneDesigns:{[zone.id]:design},activeZoneId:zone.id}});
  const offset=migrated.draft.zones![0].roomOffsetsMm!['axis-room'];
  expect(offset).toEqual([-1100,-2100]);
  const derived=deriveRoomBoundary(plan.rooms[0],plan.walls);if(!derived.ok)throw Error('boundary');
  expect([Math.min(...derived.value.outer.map(p=>p[0]))+offset[0]+design.layout.offsetMm[0],Math.min(...derived.value.outer.map(p=>p[1]))+offset[1]+design.layout.offsetMm[1]]).toEqual([13,29]);
  expect(parseProjectFile(JSON.parse(JSON.stringify(migrated)))).toEqual(migrated);
});