import { beforeAll, expect, it } from 'vitest';
import { archetypes, generatePlan } from '@tessora/floorplan-gen';
import {
  deriveRoomBoundary,
  detectPlanConflicts,
  validateNetFloorPlan,
  recognizeWallRooms,
  polygonArea,
} from '@tessora/spatial';
import { createSpikeAdapter } from '@tessora/geometry-adapter/experimental';
import type { GeometryAdapter } from '@tessora/geometry-adapter';
import { swings, separation } from '../../apps/web/src/layout-check';
import type { FloorPlanProposal, LifestyleTrait } from '@tessora/contracts';
import { axis, holes, section } from '../../apps/web/src/building';

function verifyDoors({ plan, details, archetype, metrics }: FloorPlanProposal) {
  const sectors = swings(plan, details);
  expect(sectors).toHaveLength(plan.openings.length);
  let collisions = 0;
  for (const [i, sector] of sectors.entries())
    for (const other of sectors.slice(i + 1))
      if (separation(sector, other) < -1e-6) collisions++;
  expect(collisions).toBe(0);
  if (archetype.id !== 'ch-durchwohnen-enfilade') return;
  for (const group of ['entry', 'south', 'west', 'east']) {
    const doors = archetype.openings.filter((o) => o.alignAxisId === group);
    expect(doors).toHaveLength(group === 'entry' ? 3 : 2);
    const centers = doors.map(({ id }) => {
      const d = plan.openings.find((o) => o.id === id)!;
      const wall = plan.walls.find((w) => w.id === d.wallId)!;
      const coord = group === 'entry' || group === 'south' ? 1 : 0;
      expect(wall.axis[0][coord]).not.toBe(wall.axis[1][coord]);
      return axis(wall).point((d.spanMm[0] + d.spanMm[1]) / 2, 0)[coord];
    });
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(1);
  }
  expect(metrics.sightAxes.length).toBeGreaterThanOrEqual(5);
}

let geo: GeometryAdapter;
beforeAll(async () => {
  geo = await createSpikeAdapter();
});
const profiles: LifestyleTrait[][] = [
  [],
  ['open-kitchen'],
  ['heavy-cooking'],
  ['work-from-home'],
  ['frequent-hosting'],
  ['elderly-accessible'],
  ['work-from-home', 'open-kitchen', 'elderly-accessible', 'frequent-hosting'],
];
for (const a of archetypes) {
  const [lo, hi] = a.rangeM2;
  for (const areaM2 of [lo, (lo + hi) / 2, hi])
    it(a.id + ' · ' + areaM2, () => {
      profiles.forEach((traits, i) => {
        const p = { areaM2, bedrooms: (i % 3) + 1, bathrooms: (i % 2) + 1, traits };
        const proposal = generatePlan(a, p);
        const { plan, details, metrics } = proposal;
        expect(generatePlan(a, p)).toEqual(proposal);
        expect(metrics.rooms.filter((r) => r.role === 'bedroom')).toHaveLength(p.bedrooms);
        expect(metrics.rooms.filter((r) => r.role === 'bathroom')).toHaveLength(p.bathrooms);
        expect(Math.abs(metrics.netAreaM2 - areaM2) / areaM2).toBeLessThan(0.03);
        expect(metrics.netAreaM2).toBeCloseTo(plan.rooms.reduce((s, r) => s + polygonArea(r.boundary), 0) / 1e6);
        expect(validateNetFloorPlan(plan).ok).toBe(true);
        expect(detectPlanConflicts(plan)).toEqual([]);
        expect(
          recognizeWallRooms(plan, 'again', () => {
            throw Error('unplanned split');
          }).rooms,
        ).toHaveLength(plan.rooms.length);
        for (const r of plan.rooms) {
          expect(r.wallBoundary?.kind).toBe('wall-loop');
          expect(deriveRoomBoundary(r, plan.walls)).toEqual({ ok: true, value: r.boundary });
        }
        const reached = new Set<string | null>([null]);
        for (const _ of plan.rooms)
          for (const c of plan.connections)
            if (c.rooms.some((id) => reached.has(id))) c.rooms.forEach((id) => reached.add(id));
        expect(reached.size).toBe(plan.rooms.length + 1);
        expect(plan.connections).toHaveLength(plan.openings.length);
        const ids = new Set<string>();
        for (const w of plan.walls) {
          const n = plan.rooms.filter((r) => r.wallBoundary?.wallIds.includes(w.id)).length;
          expect(n).toBe(w.thickness === 200 ? 1 : 2);
          const [start, endPoint] = w.axis;
          const split = plan.walls.some((v) =>
            v.axis.some(
              ([x, y]) =>
                (x === start[0] && x === endPoint[0] && y > start[1] && y < endPoint[1]) ||
                (y === start[1] && y === endPoint[1] && x > start[0] && x < endPoint[0]),
            ),
          );
          expect(split).toBe(false);
          for (const pt of w.axis) for (const coord of pt) expect(coord % a.moduleMm).toBe(0);
          let end = 200;
          for (const h of holes(plan, w, details)) {
            expect(ids.has(h.id)).toBe(false);
            ids.add(h.id);
            expect(h.spanMm[0]).toBeGreaterThanOrEqual(end);
            end = h.spanMm[1];
            expect(end).toBeLessThanOrEqual(axis(w).length - 200);
            expect(h.top).toBeLessThanOrEqual(2800);
            expect(Math.min(h.top - h.bottom, end - h.spanMm[0])).toBeGreaterThan(2 * h.frame);
          }
        }
        expect(section(plan, geo, details, 1100).length).toBeGreaterThan(0);
        verifyDoors(proposal);
      });
    });
}

it('converges throughout each integer area range for every supported bedroom and bathroom count', () => {
  const traitsList: LifestyleTrait[][] = [
    [],
    ['elderly-accessible', 'open-kitchen', 'frequent-hosting', 'work-from-home'],
    ['heavy-cooking'],
  ];
  for (const a of archetypes)
    for (let areaM2 = a.rangeM2[0]; areaM2 <= a.rangeM2[1]; areaM2++) {
      for (const bedrooms of [1, 2, 3])
        for (const bathrooms of [1, 2])
          for (const traits of traitsList) {
            const { metrics } = generatePlan(a, { areaM2, bedrooms, bathrooms, traits });
            expect(Math.abs(metrics.netAreaM2 / areaM2 - 1)).toBeLessThan(0.03);
            if (traits.includes('elderly-accessible') || a.id === 'de-din-work-live')
              expect(metrics.rooms.every((r) => Math.min(r.widthMm, r.depthMm) >= 1500)).toBe(true);
          }
    }
}, 30000);
