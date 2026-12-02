import { describe, expect, it, vi } from 'vitest';
import type { FloorPlan, MultiPolygon } from '@tessora/contracts';
import type { GeometryAdapter } from '@tessora/geometry-adapter';
import {
  addWallSegment, convertRoomMode, createNetSpatialEngine, createSpatialEngine,
  createWallLoopRoom, deriveRoomBoundary, detectPlanConflicts, openingFootprint, placeOpening,
  polygonArea, updateRectangularRoom, updateWallProperties,
} from '@tessora/spatial';
import { fixtures } from '@tessora/fixtures';
import { findWallHit, pointAtLength, snapPoint } from '../../apps/web/src/snap';

const empty: FloorPlan = { ...fixtures[0].input.plan, rooms: [] };
const input = { id: 'room', origin: [0, 0] as const, width: 4200, height: 3200, thickness: 200,
  southOpening: { offset: 600, width: 900 } };

function requireValue<T>(result: { ok: true; value: T } | { ok: false; issues?: unknown }): T {
  if (!result.ok) throw new Error('Expected a valid model: ' + JSON.stringify(result.issues ?? []));
  return result.value;
}

function makeSeqId(prefix = 'id') {
  let n = 0;
  return () => `${prefix}-${++n}`;
}

describe('rectangular hybrid modeling', () => {
  it('moves and resizes one opening on another wall, and derives its footprint without room connectivity', () => {
    const plan = requireValue(updateRectangularRoom(empty, input, 'walls-v1'));
    const [opening] = plan.openings;
    const east = plan.walls[1];
    const moved = requireValue(placeOpening(plan, { id: opening.id, wallId: east.id, offsetMm: 800, widthMm: 1050 }, 'moved'));
    expect(moved.openings).toEqual([{ ...opening, wallId: east.id, spanMm: [800, 1850] }]);
    expect(moved.connections).toHaveLength(1);
    expect(moved.connections[0].threshold).toEqual(openingFootprint(east, [800, 1850]));

    const withoutRooms = requireValue(placeOpening({ ...plan, rooms: [] }, {
      id: opening.id, wallId: east.id, offsetMm: 200, widthMm: 750,
    }, 'unconnected'));
    expect(withoutRooms.connections).toHaveLength(0);
    expect(polygonArea(openingFootprint(east, withoutRooms.openings[0].spanMm)!)).toBe(150000);
    expect(placeOpening(plan, { id: opening.id, wallId: east.id, offsetMm: 200, widthMm: 0.00001 }, 'collapsed').ok).toBe(false);
  });

  it('derives net faces and the actual clear doorway from wall centerlines', () => {
    const plan = requireValue(updateRectangularRoom(empty, input, 'walls-v1'));
    expect(plan.walls).toHaveLength(4);
    expect(plan.rooms[0].boundary.outer).toEqual([[100, 100], [4100, 100], [4100, 3100], [100, 3100]]);
    expect(plan.openings[0].spanMm).toEqual([600, 1500]);
    expect(plan.connections[0].threshold.outer).toEqual([[600, -100], [1500, -100], [1500, 100], [600, 100]]);
  });

  it('updates dimensions, doorway threshold, revision and net domain without duplicating entities', async () => {
    const first = requireValue(updateRectangularRoom(empty, input, 'walls-v1'));
    const next = requireValue(updateRectangularRoom(first, { ...input, thickness: 300 }, 'walls-v2'));
    expect(next.walls).toHaveLength(4);
    expect(next.openings).toHaveLength(1);
    expect(next.connections[0].threshold.outer[0]).toEqual([600, -150]);

    const boolean = vi.fn<GeometryAdapter['boolean']>(request => ({ ok: true, value: request.subject }));
    const engine = createNetSpatialEngine({ boolean, offset: () => { throw new Error('Unexpected offset'); } });
    const staleCache = { ...next, rooms: [{ ...next.rooms[0], boundary: first.rooms[0].boundary }] };
    const result = requireValue(await engine.buildDomain({
      plan: staleCache, zone: { ...fixtures[0].input.zone, roomIds: [input.id] }, designRevision: 'd1', policyId: 'test',
    }));
    expect(result.spaceRevision).toBe('walls-v2');
    expect(result.surface[0].outer).toEqual([[150, 150], [4050, 150], [4050, 3050], [150, 3050]]);
    expect(boolean).toHaveBeenCalledWith(expect.objectContaining({ subject: result.surface }));
  });

  it('keeps an independent net room beside a wall-derived room and removes prior wall authority on conversion', () => {
    const first = requireValue(updateRectangularRoom(empty, input, 'walls-v1'));
    const mixed = requireValue(updateRectangularRoom(first, { ...input, id: 'net', origin: [6000, 0], thickness: 0 }, 'mixed'));
    expect(mixed.rooms).toHaveLength(2);
    expect(mixed.rooms[1].boundary.outer[0]).toEqual([6000, 0]);
    const pure = requireValue(updateRectangularRoom(mixed, { ...input, thickness: 0 }, 'net'));
    expect(pure.rooms[0].wallBoundary).toBeUndefined();
    expect(pure.walls).toEqual([]);
    expect(pure.openings).toEqual([]);
    expect(pure.connections).toEqual([]);
  });

  it('rejects degenerate thickness, corner openings, and missing walls', () => {
    expect(updateRectangularRoom(empty, { ...input, thickness: 3200 }, 'bad').ok).toBe(false);
    expect(updateRectangularRoom(empty, { ...input, southOpening: { offset: 50, width: 900 } }, 'bad').ok).toBe(false);
    const plan = requireValue(updateRectangularRoom(empty, input, 'walls-v1'));
    expect(deriveRoomBoundary(plan.rooms[0], plan.walls.slice(1)).ok).toBe(false);
  });
});

describe('freeform wall-loop, shared walls, openings, and mode conversion', () => {
  it('derives concave L-shaped and slanted wall-loop net boundaries accurately', () => {
    const makeId = makeSeqId('l');
    const lPlan = requireValue(createWallLoopRoom(empty, {
      id: 'l-room',
      axisPoints: [[0, 0], [5000, 0], [5000, 2000], [3000, 2000], [3000, 4000], [0, 4000]],
      thickness: 200,
    }, 'l-v1', makeId));
    expect(lPlan.rooms).toHaveLength(1);
    expect(lPlan.rooms[0].wallBoundary?.kind).toBe('wall-loop');
    expect(lPlan.rooms[0].boundary.outer).toEqual([
      [100, 100], [4900, 100], [4900, 1900], [2900, 1900], [2900, 3900], [100, 3900],
    ]);

    const trapPlan = requireValue(createWallLoopRoom(empty, {
      id: 'trap',
      axisPoints: [[0, 0], [4000, 0], [3000, 3000], [0, 3000]],
      thickness: 200,
    }, 'trap-v1', makeSeqId('t')));
    expect(trapPlan.rooms).toHaveLength(1);
    expect(trapPlan.rooms[0].boundary.outer[0]).toEqual([100, 100]);
    expect(trapPlan.rooms[0].boundary.outer[3]).toEqual([100, 2900]);
    expect(polygonArea(trapPlan.rooms[0].boundary)).toBeLessThan(10500000);
  });

  it('splits a wall-enclosed room at T-junctions when a divider wall is drawn and connects rooms with an opening', () => {
    const makeId = makeSeqId('split');
    let plan = requireValue(createWallLoopRoom(empty, {
      axisPoints: [[0, 0], [8000, 0], [8000, 3200], [0, 3200]],
      thickness: 200,
    }, 'outer-v1', makeId));
    expect(plan.rooms).toHaveLength(1);

    // Draw a divider wall down the middle at x = 4100.
    plan = requireValue(addWallSegment(plan, { start: [4100, 0], end: [4100, 3200], thickness: 200 }, 'split-v2', makeId));
    expect(plan.rooms).toHaveLength(2);
    const areas = plan.rooms.map(r => polygonArea(r.boundary)).sort((a, b) => a - b);
    expect(areas[0]).toBe(3700 * 3000);
    expect(areas[1]).toBe(3900 * 3000);

    // Find the shared divider wall and place a 900 mm doorway opening on it.
    const divider = plan.walls.find(w => w.axis[0][0] === 4100 && w.axis[1][0] === 4100);
    expect(divider).toBeDefined();
    plan = requireValue(placeOpening(plan, { id: 'mid-door', wallId: divider!.id, offsetMm: 1150, widthMm: 900 }, 'door-v3'));
    expect(plan.connections).toHaveLength(1);
    expect(plan.connections[0].rooms.filter(Boolean)).toHaveLength(2);
    expect(polygonArea(plan.connections[0].threshold)).toBe(900 * 200);

    // Updating the shared divider wall thickness resizes BOTH rooms and the doorway threshold simultaneously.
    plan = requireValue(updateWallProperties(plan, divider!.id, { thickness: 300 }, 'thick-v4'));
    expect(polygonArea(plan.connections[0].threshold)).toBe(900 * 300);
    const resizedAreas = plan.rooms.map(r => polygonArea(r.boundary)).sort((a, b) => a - b);
    expect(resizedAreas[0]).toBe(3650 * 3000);
    expect(resizedAreas[1]).toBe(3850 * 3000);
  });

  it('round-trips a net-boundary room to wall-loop and back without changing net geometry', () => {
    const makeId = makeSeqId('conv');
    const netPlan: FloorPlan = {
      ...empty,
      rooms: [{ id: 'r1', name: '客厅', boundary: { outer: [[100, 100], [4100, 100], [4100, 3100], [100, 3100]], holes: [] } }],
    };
    const asWall = requireValue(convertRoomMode(netPlan, 'r1', { mode: 'wall', thickness: 200 }, 'w1', makeId));
    expect(asWall.walls).toHaveLength(4);
    expect(asWall.rooms[0].wallBoundary?.kind).toBe('wall-loop');
    expect(asWall.rooms[0].boundary.outer).toEqual([[100, 100], [4100, 100], [4100, 3100], [100, 3100]]);

    const backToNet = requireValue(convertRoomMode(asWall, 'r1', { mode: 'net' }, 'n2', makeId));
    expect(backToNet.walls).toHaveLength(0);
    expect(backToNet.rooms[0].wallBoundary).toBeUndefined();
    expect(backToNet.rooms[0].boundary.outer).toEqual([[100, 100], [4100, 100], [4100, 3100], [100, 3100]]);
  });

  it('detects overlapping rooms as spatial conflicts', () => {
    const overlapPlan: FloorPlan = {
      ...empty,
      rooms: [
        { id: 'a', boundary: { outer: [[0, 0], [3000, 0], [3000, 3000], [0, 3000]], holes: [] } },
        { id: 'b', boundary: { outer: [[2000, 0], [5000, 0], [5000, 3000], [2000, 3000]], holes: [] } },
      ],
    };
    expect(detectPlanConflicts(overlapPlan)).toHaveLength(1);
    expect(detectPlanConflicts(overlapPlan)[0].code).toBe('room-overlap');
  });
});

describe('multi-zone and continuous threshold domain building', () => {
  const passthroughAdapter: GeometryAdapter = {
    boolean(req) {
      if (req.operation === 'union') return { ok: true, value: [...req.subject, ...req.clip] as MultiPolygon };
      if (req.operation === 'intersection') return { ok: true, value: req.clip };
      return { ok: true, value: req.subject };
    },
    offset(req) { return { ok: true, value: req.surface }; },
  };

  it('merges connected rooms and doorway thresholds in continuous mode and rejects disconnected rooms', async () => {
    const engine = createSpatialEngine(passthroughAdapter);
    const f05 = fixtures[4].input;
    const continuous = requireValue(await engine.buildDomain({
      ...f05,
      zone: { id: 'z-cont', roomIds: ['west', 'east'], tileId: 'tile-600x300', mode: 'continuous' },
    }));
    // west + east + doorway threshold
    expect(continuous.surface).toHaveLength(3);

    const noDoorPlan: FloorPlan = { ...f05.plan, openings: [], connections: [] };
    const disconnected = await engine.buildDomain({
      ...f05,
      plan: noDoorPlan,
      zone: { id: 'z-cont', roomIds: ['west', 'east'], tileId: 'tile-600x300', mode: 'continuous' },
    });
    expect(disconnected).toMatchObject({ ok: false, kind: 'invalid', issues: [{ code: 'disconnected-continuous-zone' }] });
  });

  it('clips custom drawn tiling zone boundary against the room surface', async () => {
    const engine = createSpatialEngine(passthroughAdapter);
    const f01 = fixtures[0].input;
    const customPoly = { outer: [[0, 0], [2000, 0], [2000, 1500], [0, 1500]] as const, holes: [] };
    const result = requireValue(await engine.buildDomain({
      ...f01,
      zone: { ...f01.zone, boundary: customPoly },
    }));
    expect(result.surface).toEqual([customPoly]);
  });
});

describe('canvas snapping and numeric drafting helpers', () => {
  it('snaps to endpoints, wall edges, orthogonal angles, and computes exact pointAtLength', () => {
    const plan = fixtures[4].input.plan;
    const snapEnd = snapPoint([4008, 2992], plan, [], 40, { endpoint: true, edge: true, ortho: true });
    expect(snapEnd.point).toEqual([4000, 3000]);
    expect(snapEnd.kind).toBe('endpoint');

    const snapOrtho = snapPoint([2500, 1035], plan, [[0, 1000]], 60, { endpoint: false, edge: false, ortho: true });
    expect(snapOrtho.point).toEqual([2500, 1000]);
    expect(snapOrtho.kind).toBe('ortho');

    expect(pointAtLength([0, 0], [100, 0], 4200)).toEqual([4200, 0]);
    const hit = findWallHit([4110, 1500], plan, 50);
    expect(hit).toMatchObject({ wallId: 'divider', alongMm: 1500 });
  });
});


it('edits one wall thickness without changing other walls, axes, or doorway spans', () => {
  const first = requireValue(updateRectangularRoom(empty, input, 'single-wall-v1'));
  const southId = first.rooms[0].wallBoundary!.wallIds[0];
  const next = requireValue(updateWallProperties(first, southId, {thickness: 300}, 'single-wall-v2'));
  expect(next.walls.find(wall => wall.id === southId)?.thickness).toBe(300);
  expect(next.walls.filter(wall => wall.id !== southId)).toEqual(first.walls.filter(wall => wall.id !== southId));
  expect(next.walls.map(wall => wall.axis)).toEqual(first.walls.map(wall => wall.axis));
  expect(next.openings).toEqual(first.openings);
  expect(polygonArea(next.rooms[0].boundary)).toBe(4000 * 2950);
  expect(polygonArea(first.rooms[0].boundary)).toBe(4000 * 3000);
  expect(updateWallProperties(first, southId, {thickness: 0}, 'bad').ok).toBe(false);
  expect(first.walls.every(wall => wall.thickness === 200)).toBe(true);
});

it('recognizes a saved enclosure even when its room list is missing and doors remain present', async () => {
  const { recognizeWallRooms } = await import('@tessora/spatial');
  const plan = requireValue(updateRectangularRoom({...empty, walls: [], openings: [], connections: []}, input, 'r1'));
  const restored = recognizeWallRooms({...plan, rooms: []}, 'r2', makeSeqId('restore'));
  expect(restored.rooms).toHaveLength(1);
  expect(restored.openings).toHaveLength(1);
  expect(restored.connections).toHaveLength(1);
});

it('splits a stepped enclosure into separate rooms using a diagonal partition', async () => {
  const { recognizeWallRooms } = await import('@tessora/spatial');
  const points = [[0,6000],[12000,6000],[12000,0],[6000,0],[6000,2500],[2000,2500],[2000,4500],[0,4500]] as const;
  const walls = points.map((point, index) => ({id:'edge-'+index, axis:[point,points[(index+1)%points.length]] as const, thickness:100}));
  const base = {...empty, rooms:[], walls, openings:[], connections:[]};
  const whole = recognizeWallRooms(base, 'r1', makeSeqId('before'));
  expect(whole.rooms).toHaveLength(1);
  const divided = requireValue(addWallSegment(whole, {start:[2000,2500],end:[12000,6000],thickness:100},'r2',makeSeqId('after')));
  expect(divided.rooms).toHaveLength(2);
  expect(divided.rooms.every(room => polygonArea(room.boundary) > 0)).toBe(true);
});

it('recognizes all five faces around diagonal walls and a stepped junction', async () => {
  const { recognizeWallRooms } = await import('@tessora/spatial');
  const segments = [
    [[0,6000],[10000,6000]],[[10000,6000],[10000,3700]],[[10000,3700],[5700,3700]],
    [[5700,3700],[5700,2500]],[[5700,2500],[11300,2500]],[[11300,2500],[11300,0]],
    [[11300,0],[0,0]],[[0,0],[0,6000]],[[0,6000],[5700,3700]],
    [[0,2900],[5700,2900]],[[0,0],[5700,2500]],[[5700,2500],[5700,0]],
  ] as const;
  const walls = segments.map((axis,index) => ({id:'wall-'+index,axis,thickness:120}));
  const result = recognizeWallRooms({...empty,rooms:[],walls,openings:[],connections:[]},'split',makeSeqId('face'));
  expect(result.rooms).toHaveLength(5);
});

it('keeps enclosed rooms across collinear walls with different thicknesses', async () => {
  const { recognizeWallRooms } = await import('@tessora/spatial');
  const walls = [
    {id:'bottom-a',axis:[[0,0],[3000,0]] as const,thickness:120},
    {id:'bottom-b',axis:[[3000,0],[6000,0]] as const,thickness:200},
    {id:'right',axis:[[6000,0],[6000,4000]] as const,thickness:120},
    {id:'top',axis:[[6000,4000],[0,4000]] as const,thickness:120},
    {id:'left',axis:[[0,4000],[0,0]] as const,thickness:120},
  ];
  expect(recognizeWallRooms({...empty,rooms:[],walls,openings:[],connections:[]},'r',makeSeqId()).rooms).toHaveLength(1);
});

it('recognizes a rough partition ending at wall faces instead of axes', async () => {
  const { recognizeWallRooms } = await import('@tessora/spatial');
  const segments = [
    [[0,0],[6000,0]],[[6000,0],[6000,4000]],[[6000,4000],[0,4000]],[[0,4000],[0,0]],
    [[3000,90],[3000,3910]],
  ] as const;
  const walls = segments.map((axis,index) => ({id:'rough-'+index,axis,thickness:200}));
  expect(recognizeWallRooms({...empty,rooms:[],walls,openings:[],connections:[]},'r',makeSeqId()).rooms).toHaveLength(2);
});

it('does not close a clearly open partition gap', async () => {
  const { recognizeWallRooms } = await import('@tessora/spatial');
  const segments = [
    [[0,0],[6000,0]],[[6000,0],[6000,4000]],[[6000,4000],[0,4000]],[[0,4000],[0,0]],
    [[3000,300],[3000,3700]],
  ] as const;
  const walls = segments.map((axis,index) => ({id:'open-'+index,axis,thickness:200}));
  expect(recognizeWallRooms({...empty,rooms:[],walls,openings:[],connections:[]},'r',makeSeqId()).rooms).toHaveLength(1);
});
