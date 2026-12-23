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

describe('boolean clipping for enclosed wall islands and overlapping rooms', () => {
  it('boolean-subtracts an interior island wall loop as a hole when surrounding divider walls are removed', async () => {
    const { recognizeWallRooms, removeWall, pointInPolygon } = await import('@tessora/spatial');
    const { clearRectangles } = await import('@tessora/floorplan-gen');
    // Outer 10m×8m hall with an interior 2m×2m courtyard island (center 4000..6000 × 3000..5000)
    // initially bridged by a divider wall from the island to the outer wall.
    const walls = [
      { id: 'o-s', axis: [[0, 0], [10000, 0]] as const, thickness: 200 },
      { id: 'o-e', axis: [[10000, 0], [10000, 8000]] as const, thickness: 200 },
      { id: 'o-n', axis: [[10000, 8000], [0, 8000]] as const, thickness: 200 },
      { id: 'o-w', axis: [[0, 8000], [0, 0]] as const, thickness: 200 },
      { id: 'i-s', axis: [[4000, 3000], [6000, 3000]] as const, thickness: 200 },
      { id: 'i-e', axis: [[6000, 3000], [6000, 5000]] as const, thickness: 200 },
      { id: 'i-n', axis: [[6000, 5000], [4000, 5000]] as const, thickness: 200 },
      { id: 'i-w', axis: [[4000, 5000], [4000, 3000]] as const, thickness: 200 },
      { id: 'bridge', axis: [[6000, 4000], [10000, 4000]] as const, thickness: 120 },
    ];
    const initial = recognizeWallRooms({ ...empty, rooms: [], walls, openings: [], connections: [] }, 'r0', makeSeqId('init'));
    const afterRemove = requireValue(removeWall(initial, 'bridge', 'r1', makeSeqId('rm')));
    expect(afterRemove.rooms).toHaveLength(2);
    expect(detectPlanConflicts(afterRemove)).toEqual([]);

    const sorted = [...afterRemove.rooms].sort((a, b) => polygonArea(b.boundary) - polygonArea(a.boundary));
    const [ringRoom, islandRoom] = sorted;
    // Outer ring room has the exact outer-wall envelope of the island subtracted as a hole (3900..6100 × 2900..5100).
    expect(ringRoom.boundary.holes).toHaveLength(1);
    expect(islandRoom.boundary.holes).toHaveLength(0);
    expect(pointInPolygon([5000, 4000], ringRoom.boundary)).toBe(false);
    expect(pointInPolygon([5000, 4000], islandRoom.boundary)).toBe(true);
    expect(pointInPolygon([1500, 4000], ringRoom.boundary)).toBe(true);
    // Exact areas: outer net 9.8×7.8=76.44 m² minus island outer envelope 2.2×2.2=4.84 m² => 71.60 m²; island net 1.8×1.8=3.24 m².
    expect(polygonArea(ringRoom.boundary) / 1e6).toBeCloseTo(71.6, 2);
    expect(polygonArea(islandRoom.boundary) / 1e6).toBeCloseTo(3.24, 2);

    // clearRectangles on the holed ring room never places its largest rectangle center inside the courtyard hole.
    const rects = clearRectangles(ringRoom.boundary).sort((a, b) => b.w * b.h - a.w * a.h);
    expect(rects.length).toBeGreaterThan(0);
    const topCenter: [number, number] = [rects[0].x + rects[0].w / 2, rects[0].y + rects[0].h / 2];
    expect(pointInPolygon(topCenter, ringRoom.boundary)).toBe(true);

    // Updating an inner island wall thickness keeps the outer ring room's hole synced with zero conflicts.
    const westIslandWall = afterRemove.walls.find(w => w.axis[0][0] === 4000 && w.axis[1][0] === 4000)!;
    const thickened = requireValue(updateWallProperties(afterRemove, westIslandWall.id, { thickness: 400 }, 'r2'));
    expect(detectPlanConflicts(thickened)).toEqual([]);
    const ringAfter = thickened.rooms.find(r => r.id === ringRoom.id)!;
    expect(polygonArea(ringAfter.boundary) / 1e6).toBeLessThan(71.6);
  });

  it('resolves partial overlap, containment, and split conflicts via Clipper2 boolean difference with zero residual conflicts', async () => {
    const { clipOverlappingRooms, pointInPolygon } = await import('@tessora/spatial');
    const { createSpikeAdapter, spikePolicy } = await import('@tessora/geometry-adapter/experimental');
    const adapter = await createSpikeAdapter();

    // 1) Partial overlap between two net rooms -> trimmed cleanly with shared border (zero conflict).
    const partialPlan: FloorPlan = {
      ...empty,
      rooms: [
        { id: 'a', name: '房间 A', boundary: { outer: [[0, 0], [3000, 0], [3000, 3000], [0, 3000]], holes: [] } },
        { id: 'b', name: '房间 B', boundary: { outer: [[2000, 0], [5000, 0], [5000, 3000], [2000, 3000]], holes: [] } },
      ],
    };
    expect(detectPlanConflicts(partialPlan)).toHaveLength(1);
    const partialRes = requireValue(clipOverlappingRooms(partialPlan, adapter, spikePolicy, {
      priorityRoomId: 'b', revision: 'clip-1', makeId: makeSeqId('c1'),
    }));
    expect(partialRes.clippedRoomIds).toEqual(['a']);
    expect(detectPlanConflicts(partialRes.plan)).toEqual([]);
    expect(polygonArea(partialRes.plan.rooms.find(r => r.id === 'a')!.boundary) / 1e6).toBeCloseTo(6, 2);
    expect(polygonArea(partialRes.plan.rooms.find(r => r.id === 'b')!.boundary) / 1e6).toBeCloseTo(9, 2);

    // 2) Containment (small room inside large room without priority) -> small room punches a hole in large room!
    const nestedPlan: FloorPlan = {
      ...empty,
      rooms: [
        { id: 'hall', name: '大厅', boundary: { outer: [[0, 0], [8000, 0], [8000, 6000], [0, 6000]], holes: [] } },
        { id: 'atrium', name: '天井', boundary: { outer: [[3000, 2000], [5000, 2000], [5000, 4000], [3000, 4000]], holes: [] } },
      ],
    };
    expect(detectPlanConflicts(nestedPlan)).toHaveLength(1);
    const nestedRes = requireValue(clipOverlappingRooms(nestedPlan, adapter, spikePolicy, {
      revision: 'clip-2', makeId: makeSeqId('c2'),
    }));
    expect(detectPlanConflicts(nestedRes.plan)).toEqual([]);
    const hall = nestedRes.plan.rooms.find(r => r.id === 'hall')!;
    const atrium = nestedRes.plan.rooms.find(r => r.id === 'atrium')!;
    expect(hall.boundary.holes).toHaveLength(1);
    expect(polygonArea(hall.boundary) / 1e6).toBeCloseTo(44, 2);
    expect(polygonArea(atrium.boundary) / 1e6).toBeCloseTo(4, 2);
    expect(pointInPolygon([4000, 3000], hall.boundary)).toBe(false);
    expect(pointInPolygon([4000, 3000], atrium.boundary)).toBe(true);
  });
});
