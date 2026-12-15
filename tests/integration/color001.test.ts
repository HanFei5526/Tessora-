import { compose } from '../../apps/web/src/composition';
import { beforeAll, expect, it } from 'vitest';
import { createSpikeAdapter } from '@tessora/geometry-adapter/experimental';
import type { GeometryAdapter } from '@tessora/geometry-adapter';
import type { FloorPlan, Point, Room } from '@tessora/contracts';
import { fixtures } from '@tessora/fixtures';
import { section, inside } from '../../apps/web/src/building';
import { horizontal, valid, footprint } from '../../apps/web/src/lens';
import { parseProjectFile } from '../../apps/web/src/project-file';
import { shell, release } from '../../apps/web/src/shell';
let geo: GeometryAdapter;
beforeAll(async () => {
  geo = await createSpikeAdapter();
});
const outline: Point[] = [
  [0, 0],
  [5600, 0],
  [5600, 2200],
  [3200, 2200],
  [3200, 4500],
  [800, 4500],
  [0, 3700],
];
const room: Room = { id: 'r', boundary: { outer: outline, holes: [] } };
const plan: FloorPlan = {
  ...fixtures[0].input.plan,
  rooms: [room],
  elements: [],
  connections: [],
  openings: [{ id: 'door', wallId: '0', spanMm: [500, 1400] }],
  windows: [{ id: 'win', wallId: '0', spanMm: [2500, 4000], heightMm: 1400, sillMm: 750 }],
  walls: outline.map((a, i) => ({
    id: String(i),
    axis: [a, outline[(i + 1) % outline.length]],
    thickness: i === 0 ? 220 : 160,
  })),
};
it('cuts actual jambs and lintels by elevation without editing inputs', () => {
  const copy = structuredClone(plan);
  const hit = (x: number, z: number) => section(plan, geo, {}, z).some((p) => inside([x, 0], p));
  expect([hit(800, 90), hit(800, 2101), hit(2700, 500), hit(2700, 900), hit(2700, 2199)]).toEqual([
    false,
    true,
    true,
    false,
    true,
  ]);
  expect(section(plan, geo, {}, 2300)).toHaveLength(1);
  expect(section(plan, geo, {}, 2300)[0].holes).toHaveLength(1);
  expect(() => section(plan, geo, { door: { height: 3100 } })).toThrow();
  expect(plan).toEqual(copy);
});
it('builds an L shaped floor with diagonal corner and no floor in the notch', () => {
  const { group } = shell(plan, {}, geo);
  const floor = group.getObjectByName('r');
  expect(floor).toBeTruthy();
  expect(inside([4800, 3500], room.boundary)).toBe(false);
  release(group);
});
it('selects reproducible legal lenses, flags obstruction, converts vertical FOV', () => {
  const list = compose(plan, room, [], {}).map((v) => v.lens);
  expect(list.length).toBeGreaterThan(1);
  expect(list).toEqual(compose(plan, room, [], {}).map((v) => v.lens));
  const l = list[0];
  expect(valid(l, plan, [], {})).toBe(true);
  const item = { asset: 'bed', id: '1', x: l.x, y: l.y, angle: 45, scale: 1 };
  expect(inside([l.x, l.y], footprint(item))).toBe(true);
  expect(valid(l, plan, [item], {})).toBe(false);
  expect(valid(l, plan, [], { r: { height: 1000 } })).toBe(false);
  expect(horizontal(60, Math.sqrt(3))).toBeCloseTo(Math.PI / 2);
});
it('migrates legacy drafts without creating geometry or accepting corrupt scene data', () => {
  const f = fixtures[0],
    draft = { plan: f.input.plan, layout: f.layout, tile: f.tile };
  expect(parseProjectFile({ version: 3, draft }).draft.scene).toBeUndefined();
  expect(() => parseProjectFile({ version: 4, draft: { ...draft, scene: { items: [{}] } } })).toThrow();
});
import { diagnostics, separation, snapFurniture } from '../../apps/web/src/layout-check';
it('unions mixed thickness T and cross sections without losing sources', () => {
  const w = {
    id: 'spine',
    axis: [
      [0, -2500],
      [0, 2500],
    ] as const,
    thickness: 150,
  };
  for (const x of [-3000, 0]) {
    const sample: FloorPlan = {
      ...plan,
      rooms: [],
      openings: [],
      windows: [],
      walls: [
        w,
        {
          id: 'arm',
          axis: [
            [x, 0],
            [2800, 0],
          ],
          thickness: 240,
        },
      ],
    };
    const cuts = section(sample, geo, {});
    expect(cuts).toHaveLength(1);
    expect(cuts[0].holes).toHaveLength(0);
    expect(inside([70, 110], cuts[0])).toBe(true);
    expect(inside([80, 130], cuts[0])).toBe(false);
    expect(sample.walls.map((w) => w.id)).toEqual(['spine', 'arm']);
  }
});
it('checks door arcs, rotated furniture overlap and near-wall snapping', () => {
  const i = { asset: 'night', id: 'a', x: 780, y: 420, angle: 0, scale: 1 };
  expect(diagnostics(plan, {}, [i]).join()).toContain('开门');
  expect(separation(footprint(i).outer, footprint({ ...i, angle: 45 }).outer)).toBeLessThan(0);
  expect(snapFurniture({ ...i, x: 280, y: 1700 }, plan).x).toBeCloseTo(246);
});
it('rejects vanished rooms, broken asset ids and non-positive window clearances', () => {
  const lens = compose(plan, room, [], {}).map((v) => v.lens)[0];
  expect(valid(lens, { ...plan, rooms: [] }, [], {})).toBe(false);
  expect(() => section(plan, geo, { win: { frame: 710 } })).toThrow();
  const f = fixtures[0];
  const draft = {
    plan: f.input.plan,
    layout: f.layout,
    tile: f.tile,
    scene: {
      id: 's',
      variantId: 'v',
      lens,
      views: [],
      items: [{ id: 'i', asset: 'invalid', x: 10, y: 10, angle: 0, scale: 1 }],
    },
  };
  expect(() => parseProjectFile({ version: 4, draft })).toThrow();
});
