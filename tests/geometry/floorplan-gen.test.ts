import { beforeAll, expect, it } from 'vitest';
import { archetypes, auditArchitecturalPlan, clearRectangles, generatePlan } from '@tessora/floorplan-gen';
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

function verifyDoors({ plan, details }: FloorPlanProposal) {
  const sectors = swings(plan, details);
  expect(sectors).toHaveLength(plan.openings.length);
  let collisions = 0;
  for (const [i, sector] of sectors.entries())
    for (const other of sectors.slice(i + 1))
      if (separation(sector, other) < -1e-6) collisions++;
  expect(collisions).toBe(0);
}

function verifyAxioms(c: FloorPlanProposal) {
  const { plan, archetype: a, audit, metrics, axiomPlan: { constraints } } = c;
  expect(Object.keys(audit.checks)).toHaveLength(8);
  expect(Object.values(audit.checks).every(Boolean)).toBe(true);
  const footprint = Math.max(...plan.walls.flatMap((w) => w.axis.map(([x]) => x))) *
    Math.max(...plan.walls.flatMap((w) => w.axis.map(([,y]) => y))) / 1e6;
  const outdoors = c.courtyards.reduce((s, v) => s + polygonArea(v.boundary) / 1e6, 0);
  expect(metrics.courtyardAreaM2).toBeCloseTo(outdoors);
  expect(metrics.grossAreaM2 + outdoors).toBeCloseTo(footprint);
  if (a.affinity.includes('courtyard')) {
    expect(metrics.grossAreaM2).toBeLessThan(footprint);
    expect(outdoors).toBeGreaterThan(0);
  }
  if (a.id.endsWith('slit')) expect(c.courtyards).toHaveLength(2);
  const role = (id: string | null) => metrics.rooms.find((r) => r.id === id)?.role;
  for (const r of a.rooms) {
    if (['kitchen', 'utility', 'bathroom'].includes(r.role))
      expect(r.cells.every(([, j]) => j === a.rows.length - 1)).toBe(true);
    if (constraints.accessible && ['hall', 'bathroom'].includes(r.role))
      expect(clearRectangles(plan.rooms.find((v) => v.id === r.id)!.boundary)
        .some((box) => box.w >= 1500 && box.h >= 1500)).toBe(true);
    if (r.role === 'bedroom') {
      const external = plan.connections.filter((v) => v.rooms.includes(r.id) &&
        !v.rooms.some((id) => role(id) === 'bathroom'));
      expect(external).toHaveLength(1);
      expect(external[0].rooms).not.toContain('H');
      expect(external[0].rooms).not.toContain(null);
    }
    const faces = new Set<string>();
    for (const id of metrics.rooms.find((m) => m.id === r.id)!.windowIds) {
      const pane = plan.windows!.find((o) => o.id === id)!;
      const wall = plan.walls.find((w) => w.id === pane.wallId)!;
      const [u, v] = wall.axis;
      if (a.buildingType === 'apartment') expect(u[1]).toBe(v[1]);
      const face = u[1] === v[1] ? 'y' + u[1] : 'x' + u[0];
      expect(faces.has(face)).toBe(false);
      faces.add(face);
    }
    if (['bedroom', 'living', 'study'].includes(r.role)) expect(faces.size).toBeGreaterThan(0);
  }
  const routes = c.circulationSummary;
  expect(routes.public[0]).toBe('H');
  expect(routes.public.at(-1)).toBe('L');
  expect(routes.domestic.at(-1)).toBe(constraints.kitchen === 'open' ? a.partitions[0].between[1] : 'K');
  for (const route of [routes.public, routes.domestic, ...routes.private]) {
    for (const [i, id] of route.slice(0, -1).entries()) {
      expect(role(id)).not.toBe('bedroom');
      expect(plan.connections.some((v) => v.rooms.includes(id) && v.rooms.includes(route[i + 1]))).toBe(true);
    }
  }
  for (const o of plan.openings) {
    const length = axis(plan.walls.find((w) => w.id === o.wallId)!).length;
    const [l, r] = o.spanMm;
    if (constraints.accessible) expect(r - l).toBeGreaterThanOrEqual(1000);
    if (plan.connections.find((v) => v.openingId === o.id)!.rooms.some((id) =>
      ['bedroom','study','kitchen','bathroom'].includes(role(id) ?? ''))) {
      expect(Math.min(l, length - r)).toBe(200);
      expect(Math.max(l, length - r) - 100).toBeGreaterThanOrEqual(650);
    }
  }
  expect(audit.furnitureFeasible).toBe(true);
  verifyDoors(c);
}

let geo: GeometryAdapter;
beforeAll(async () => {
  geo = await createSpikeAdapter();
});
const profiles: LifestyleTrait[][] = [
  [],
  ['open-kitchen'],
  ['heavy-cooking'],
  ['sightline-order'],
  ['work-from-home'],
  ['frequent-hosting'],
  ['elderly-accessible'],
  ['work-from-home', 'open-kitchen', 'elderly-accessible', 'frequent-hosting'],
];
for (const a of archetypes) {
  const [lo, hi] = a.rangeM2;
  for (const areaM2 of [lo, (lo + hi) / 2, hi])
    it(a.id + ' · ' + areaM2, () => {
      profiles.forEach((traits) => {
        const small = a.id === 'apt-compact-through';
        const p = { buildingType: a.buildingType, areaM2, bedrooms: small ? 1 : 2, bathrooms: small ? 1 : 2, traits };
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
        verifyAxioms(proposal);
      });
    });
}

it('covers six detached and four apartment strategies', () => {
  expect(archetypes.filter((a) => a.buildingType === 'detached')).toHaveLength(6);
  expect(archetypes.filter((a) => a.buildingType === 'apartment')).toHaveLength(4);
});

for (const a of archetypes) {
  it(a.id + ' converges across the entire area range', () => {
    for (let areaM2 = a.rangeM2[0]; areaM2 <= a.rangeM2[1]; areaM2++) {
      const small = a.id === 'apt-compact-through';
      const p = { buildingType: a.buildingType, areaM2, bedrooms: small ? 1 : 2, bathrooms: small ? 1 : 2 };
      for (const traits of [[], ['open-kitchen', 'elderly-accessible'], ['heavy-cooking']] as const) {
        const proposal = generatePlan(a, { ...p, traits });
        expect(Math.abs(proposal.metrics.netAreaM2 / areaM2 - 1)).toBeLessThan(0.03);
        verifyDoors(proposal);
      }
    }
  }, 30000);
}

it('detects injected through bedrooms, entrance shortcuts, fragmented glazing and lost net area', () => {
  const c = generatePlan(archetypes[0], { buildingType: 'detached', areaM2: 145, bedrooms: 3, bathrooms: 2, traits: [] });
  const { plan } = c;
  const extra = { ...plan.connections[0], rooms: ['A', 'H'] as const };
  const unsafe = auditArchitecturalPlan({ ...c, plan: { ...plan, connections: [...plan.connections, extra] } });
  expect(unsafe.bedroomDoors.A).toBe(2);
  expect(unsafe.entranceBuffered).toBe(false);
  expect(unsafe.checks['AX-4']).toBe(false);
  const windows = [...plan.windows!, { ...plan.windows![0], id: 'fragment' }];
  const fragmented = auditArchitecturalPlan({ ...c, plan: { ...plan, windows } });
  expect(fragmented.checks['AX-7']).toBe(false);
  expect(fragmented.fragmentedWindows).toBe(1);
  expect(auditArchitecturalPlan({ ...c, metrics: { ...c.metrics, netAreaM2: 140 } }).checks['AX-8']).toBe(false);
});

for (const a of archetypes.filter((seed) => seed.rangeM2[1] >= 165)) {
  it(a.id + ' checks all room ratios including expanded suites and studios', () => {
    for (const bedrooms of [1, 2, 3, 4])
      for (const bathrooms of [1, 2, 3])
        for (const traits of [['work-from-home', 'open-kitchen', 'elderly-accessible'], ['heavy-cooking']] as const) {
          const c = generatePlan(a, { buildingType: a.buildingType, areaM2: a.rangeM2[1], bedrooms, bathrooms, traits });
          verifyAxioms(c);
          expect(c.metrics.rooms.filter((r) => r.role === 'bedroom')).toHaveLength(bedrooms);
          expect(c.metrics.rooms.filter((r) => r.role === 'bathroom')).toHaveLength(bathrooms);
          expect(validateNetFloorPlan(c.plan).ok).toBe(true);
          expect(section(c.plan, geo, c.details, 1100).length).toBeGreaterThan(0);
          expect(recognizeWallRooms(c.plan, 'again', () => { throw Error('unexpected room'); }).rooms)
            .toHaveLength(c.plan.rooms.length);
        }
  });
}

it('retains a north-facing studio and turning space at the compact detached lower bound', () => {
  const seed = archetypes.find((a) => a.id === 'detached-compact-rational')!;
  const c = generatePlan(seed, { buildingType: 'detached', areaM2: 85, bedrooms: 2, bathrooms: 2,
    traits: ['work-from-home', 'elderly-accessible', 'heavy-cooking'] });
  const studio = c.plan.rooms.find((r) => r.name === '工作室')!;
  const north = Math.max(...c.plan.walls.flatMap((w) => w.axis.map((p) => p[1])));
  expect(c.plan.windows!.some((pane) => studio.wallBoundary!.wallIds.includes(pane.wallId) &&
    c.plan.walls.find((w) => w.id === pane.wallId)!.axis.every((p) => p[1] === north))).toBe(true);
  verifyAxioms(c);
});
