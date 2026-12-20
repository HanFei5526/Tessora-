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
  expect(sectors).toHaveLength(plan.openings.filter((o) => !o.id.startsWith('portal-')).length);
  let collisions = 0;
  for (const [i, sector] of sectors.entries())
    for (const other of sectors.slice(i + 1)) if (separation(sector, other) < -1e-6) collisions++;
  expect(collisions).toBe(0);
}

function verifyLivingQuality(c: FloorPlanProposal) {
  const {
    plan,
    archetype: a,
    audit,
    metrics,
    axiomPlan: { constraints },
  } = c;
  expect(Object.keys(audit.checks)).toHaveLength(10);
  expect(Object.values(audit.checks).every(Boolean)).toBe(true);
  const footprint =
    (Math.max(...plan.walls.flatMap((w) => w.axis.map(([x]) => x))) *
      Math.max(...plan.walls.flatMap((w) => w.axis.map(([, y]) => y)))) /
    1e6;
  const outdoors = c.courtyards.reduce((s, v) => s + polygonArea(v.boundary) / 1e6, 0);
  expect(metrics.courtyardAreaM2).toBeCloseTo(outdoors);
  expect(metrics.grossAreaM2 + outdoors).toBeLessThanOrEqual(footprint + 1e-6);
  expect(metrics.corridorRatio).toBeLessThanOrEqual(
    a.buildingType === 'apartment'
      ? constraints.accessible ? 0.16 : 0.14
      : a.id === 'detached-u-courtyard'
        ? constraints.accessible ? 0.22 : 0.2
        : constraints.accessible ? 0.19 : 0.17,
  );
  const master = metrics.rooms.find((r) => r.id === 'A')!;
  const target = c.axiomPlan.program.areaM2;
  expect(master.areaM2).toBeGreaterThanOrEqual(target < 90 ? 12.5 : 14);
  expect(
    master.windowIds.some((id) => {
      const w = plan.windows!.find((o) => o.id === id)!;
      return plan.walls.find((v) => v.id === w.wallId)!.axis.every((p) => p[1] === 0);
    }),
  ).toBe(true);
  if (c.axiomPlan.program.bathrooms >= 2) {
    const bath = metrics.rooms.find((r) => r.id === 'D')!;
    expect(bath.areaM2).toBeGreaterThanOrEqual(4.2);
    expect(bath.areaM2).toBeLessThanOrEqual(7);
    const hasLink = (x: string, y: string) => plan.connections.some((v) => v.rooms.includes(x) && v.rooms.includes(y));
    expect(hasLink('A', 'D') || (hasLink('A', 'R') && hasLink('R', 'D'))).toBe(true);
    for (const conn of plan.connections)
      if (conn.rooms.includes('D')) expect(conn.rooms.every((id) => id === 'A' || id === 'R' || id === 'D')).toBe(true);
  }
  const suiteVestibule =
    metrics.rooms.some((r) => r.id === 'R') &&
    plan.connections.some((v) => v.rooms.includes('L') && v.rooms.includes('R')) &&
    plan.connections.some((v) => v.rooms.includes('R') && v.rooms.includes('A'));
  for (const closet of metrics.rooms.filter((r) => r.id === 'R' || (r.id === 'D' && r.role === 'utility'))) {
    const conns = plan.connections.filter((v) => v.rooms.includes(closet.id));
    expect(conns.length).toBeGreaterThanOrEqual(1);
    if (suiteVestibule && closet.id === 'R') {
      expect(conns.every((v) => v.rooms.every((id) => id === 'A' || id === 'R' || id === 'D' || id === 'L'))).toBe(true);
      expect(plan.connections.some((v) => v.rooms.includes('A') && v.rooms.includes('L'))).toBe(false);
    } else {
      expect(conns.every((v) => v.rooms.every((id) => id === 'A' || id === 'R' || id === 'D'))).toBe(true);
    }
  }
  for (const room of metrics.rooms) {
    const rect = clearRectangles(plan.rooms.find((v) => v.id === room.id)!.boundary).sort(
      (a, b) => b.w * b.h - a.w * a.h,
    )[0];
    const ratio = Math.max(rect.w / rect.h, rect.h / rect.w);
    if (room.role === 'hall')
      expect(clearRectangles(plan.rooms.find((v) => v.id === room.id)!.boundary).every((b) => Math.min(b.w, b.h) <= 2400)).toBe(true);
    if (room.role === 'bedroom') expect(room.areaM2).toBeLessThanOrEqual(master.areaM2);
    if (room.id === 'A') expect(ratio).toBeLessThanOrEqual(1.45);
    else if (room.role === 'bedroom' || room.role === 'study') {
      expect(rect.w).toBeGreaterThanOrEqual(2900);
      expect(rect.h).toBeGreaterThanOrEqual(room.role === 'study' ? 2600 : 3000);
      expect(ratio).toBeLessThanOrEqual(1.5);
    }
    if (room.role === 'living') {
      const boxes = clearRectangles(plan.rooms.find((v) => v.id === room.id)!.boundary);
      expect(boxes.some((b) => Math.min(b.w, b.h) >= (target < 85 ? 3400 : 4000))).toBe(true);
      expect(ratio).toBeLessThanOrEqual(2.6);
      expect(room.areaM2).toBeGreaterThanOrEqual(target < 85 ? 21 : 27);
    }
  }
  if (a.affinity.includes('courtyard')) {
    expect(metrics.grossAreaM2).toBeLessThan(footprint);
    expect(outdoors).toBeGreaterThan(0);
  } else {
    expect(metrics.grossAreaM2).toBeCloseTo(footprint, 4);
  }

  const role = (id: string | null) => metrics.rooms.find((r) => r.id === id)?.role;
  // Corridors flow seamlessly into L without stub walls; verify corridorBoxes metadata bounds instead.
  expect(a.corridorBoxes?.length).toBeGreaterThan(0);
  expect(a.rooms.some((r) => r.role === 'hall')).toBe(false);
  for (const [bx, by, bu, bv] of a.corridorBoxes!) {
    expect(Math.min(bu - bx, bv - by)).toBeLessThanOrEqual(2400);
    if (constraints.accessible) expect(Math.min(bu - bx, bv - by)).toBeGreaterThanOrEqual(1620);
  }
  for (const r of a.rooms) {
    expect(r.boxes.length).toBeGreaterThan(0);
    expect(r.boxes.length).toBeLessThanOrEqual(r.id === 'L' ? 7 : 3);
    if (constraints.accessible && r.role === 'bathroom')
      expect(
        clearRectangles(plan.rooms.find((v) => v.id === r.id)!.boundary).some(
          (box) => box.w >= 1500 && box.h >= 1500,
        ),
      ).toBe(true);
    if (r.role === 'bedroom') {
      const external = plan.connections.filter(
        (v) =>
          v.rooms.includes(r.id) &&
          !v.rooms.some((id) => role(id) === 'bathroom' || (r.id === 'A' && role(id) === 'utility' && !suiteVestibule)),
      );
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
  expect(routes.public).toEqual(['L']);
  expect(routes.domestic.at(-1)).toBe(constraints.kitchen === 'open' ? 'L' : 'K');
  // Every bedroom, study and guest bath opening into L MUST sit strictly on the corridorBoxes boundary (never on the sofa/dining walls)!
  for (const conn of plan.connections) {
    if (conn.rooms.includes('L')) {
      const other = conn.rooms.find((id) => id !== 'L') ?? null;
      if (other !== null && !['kitchen', 'dining', 'stair'].includes(role(other) ?? '')) {
        const op = plan.openings.find((o) => o.id === conn.openingId)!;
        const w = plan.walls.find((v) => v.id === op.wallId)!;
        const [[x0, y0], [x1, y1]] = w.axis;
        const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
        const vertical = x0 === x1;
        expect(
          a.corridorBoxes!.some(([bx, by, bu, bv]) =>
            vertical ? (x0 === bx || x0 === bu) && my > by && my < bv : (y0 === by || y0 === bv) && mx > bx && mx < bu,
          ),
        ).toBe(true);
      }
    }
  }
  for (const route of routes.private) {
    expect(route[0]).toBe('L');
    expect(route.length === 2 || (route.length === 3 && route[1] === 'R' && route[2] === 'A')).toBe(true);
  }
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
    if (
      !o.id.startsWith('portal-') &&
      plan.connections
        .find((v) => v.openingId === o.id)!
        .rooms.some((id) => ['bedroom', 'study', 'kitchen', 'bathroom'].includes(role(id) ?? ''))
    ) {
      expect(Math.min(l, length - r)).toBe(200);
      expect(Math.max(l, length - r) - 100).toBeGreaterThanOrEqual(650);
    }
  }
  if (a.id === 'detached-compact-villa') {
    const [x, y, u, v] = audit.showerReserve!;
    expect(Math.min(u - x, v - y)).toBe(850);
    expect(Math.max(u - x, v - y)).toBeGreaterThanOrEqual(1500);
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
        const small = a.id === 'apt-compact-home';
        const p = {
          buildingType: a.buildingType,
          areaM2,
          bedrooms: a.bedroomRange[0],
          bathrooms: small ? 1 : 2,
          traits,
        };
        if (small && areaM2 === 50 && traits.includes('work-from-home')) {
          expect(() => generatePlan(a, p)).toThrow();
          return;
        }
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
        verifyLivingQuality(proposal);
      });
    });
}

it('covers three detached and two apartment strategies', () => {
  expect(archetypes.filter((a) => a.buildingType === 'detached')).toHaveLength(3);
  expect(archetypes.filter((a) => a.buildingType === 'apartment')).toHaveLength(2);
});

for (const a of archetypes) {
  it(
    a.id + ' converges across the entire area range',
    () => {
      for (let areaM2 = a.rangeM2[0]; areaM2 <= a.rangeM2[1]; areaM2++) {
        const small = a.id === 'apt-compact-home';
        const p = { buildingType: a.buildingType, areaM2, bedrooms: a.bedroomRange[0], bathrooms: small ? 1 : 2 };
        for (const traits of [[], ['open-kitchen', 'elderly-accessible'], ['heavy-cooking']] as const) {
          const proposal = generatePlan(a, { ...p, traits });
          expect(Math.abs(proposal.metrics.netAreaM2 / areaM2 - 1)).toBeLessThan(0.03);
          verifyDoors(proposal);
        }
      }
    },
    30000,
  );
}

it('detects injected through bedrooms, entrance shortcuts, fragmented glazing and lost net area', () => {
  const c = generatePlan(archetypes[0], {
    buildingType: 'detached',
    areaM2: 145,
    bedrooms: 3,
    bathrooms: 2,
    traits: [],
  });
  const { plan } = c;
  const extra = { ...plan.connections[0], rooms: ['A', 'L'] as const };
  const unsafe = auditArchitecturalPlan({ ...c, plan: { ...plan, connections: [...plan.connections, extra] } });
  expect(unsafe.bedroomDoors.A).toBe(2);
  expect(unsafe.entranceBuffered).toBe(false);
  expect(unsafe.checks.privacy).toBe(false);
  const windows = [...plan.windows!, { ...plan.windows![0], id: 'fragment' }];
  const fragmented = auditArchitecturalPlan({ ...c, plan: { ...plan, windows } });
  expect(fragmented.checks.windows).toBe(false);
  expect(fragmented.fragmentedWindows).toBe(1);
  expect(auditArchitecturalPlan({ ...c, metrics: { ...c.metrics, netAreaM2: 140 } }).checks.area).toBe(false);
});

for (const a of archetypes.filter((seed) => seed.rangeM2[1] >= 165)) {
  it(a.id + ' checks all room ratios including expanded suites and studios', () => {
    for (const bedrooms of [3, 4])
      for (const bathrooms of [2, 3])
        for (const traits of [
          ['work-from-home', 'open-kitchen', 'elderly-accessible'],
          ['heavy-cooking'],
        ] as const) {
          const c = generatePlan(a, {
            buildingType: a.buildingType,
            areaM2: a.rangeM2[1],
            bedrooms,
            bathrooms,
            traits,
          });
          verifyLivingQuality(c);
          expect(c.metrics.rooms.filter((r) => r.role === 'bedroom')).toHaveLength(bedrooms);
          expect(c.metrics.rooms.filter((r) => r.role === 'bathroom')).toHaveLength(bathrooms);
          expect(validateNetFloorPlan(c.plan).ok).toBe(true);
          expect(section(c.plan, geo, c.details, 1100).length).toBeGreaterThan(0);
          expect(
            recognizeWallRooms(c.plan, 'again', () => {
              throw Error('unexpected room');
            }).rooms,
          ).toHaveLength(c.plan.rooms.length);
        }
  });
}

it('retains a north-facing studio and turning space at the compact detached lower bound', () => {
  const seed = archetypes.find((a) => a.id === 'detached-compact-villa')!;
  const c = generatePlan(seed, {
    buildingType: 'detached',
    areaM2: 85,
    bedrooms: 2,
    bathrooms: 2,
    traits: ['work-from-home', 'elderly-accessible', 'heavy-cooking'],
  });
  const studio = c.plan.rooms.find((r) => r.name === '工作室')!;
  const north = Math.max(
    ...c.plan.walls
      .filter((w) => studio.wallBoundary!.wallIds.includes(w.id))
      .flatMap((w) => w.axis.map((p) => p[1])),
  );
  expect(
    c.plan.windows!.some(
      (pane) =>
        studio.wallBoundary!.wallIds.includes(pane.wallId) &&
        c.plan.walls.find((w) => w.id === pane.wallId)!.axis.every((p) => p[1] === north),
    ),
  ).toBe(true);
  verifyLivingQuality(c);
});

it('rejects an undersized master, train-shaped bedrooms, passage dining, excessive lobby and a missing south window', () => {
  const c = generatePlan(archetypes[0], {
    buildingType: 'detached',
    areaM2: 150,
    bedrooms: 4,
    bathrooms: 2,
    traits: [],
  });
  const resize = (id: string, w: number, h: number) =>
    auditArchitecturalPlan({
      ...c,
      plan: {
        ...c.plan,
        rooms: c.plan.rooms.map((r) =>
          r.id !== id
            ? r
            : {
                ...r,
                boundary: {
                  outer: [
                    [0, 0],
                    [w, 0],
                    [w, h],
                    [0, h],
                  ],
                  holes: [],
                },
              },
        ),
      },
    });
  expect(resize('A', 3100, 3100).checks.sleep).toBe(false);
  expect(resize('B', 3300, 6350).checks.sleep).toBe(false);
  expect(resize('B', 5600, 5500).checks.suite).toBe(false);
  expect(resize('L', 10500, 3200).checks.day).toBe(false);
  expect(
    auditArchitecturalPlan({
      ...c,
      archetype: { ...c.archetype, corridorBoxes: [[0, 0, 3500, 4000]] },
    }).checks.traffic,
  ).toBe(false);
  expect(resize('D', 2000, 2000).checks.suite).toBe(false);
  const publicBathDoor = { ...c.plan.connections[0], rooms: ['L', 'S'] as const };
  expect(
    auditArchitecturalPlan({
      ...c,
      plan: { ...c.plan, connections: [...c.plan.connections, publicBathDoor] },
    }).checks.day,
  ).toBe(false);
  const panes = c.metrics.rooms.find((r) => r.id === 'A')!.windowIds;
  expect(
    auditArchitecturalPlan({
      ...c,
      plan: { ...c.plan, windows: c.plan.windows!.filter((w) => !panes.includes(w.id)) },
    }).checks.suite,
  ).toBe(false);
});

it('keeps the 150 m² garden wings distinct and preserves adjacent dining and suite doors', () => {
  for (const a of archetypes.filter((a) => a.affinity.includes('courtyard'))) {
    const c = generatePlan(a, {
      buildingType: 'detached',
      areaM2: 150,
      bedrooms: 4,
      bathrooms: 3,
      traits: ['courtyard'],
    });
    expect(c.courtyards).toHaveLength(1);
    expect(c.metrics.courtyardAreaM2).toBeGreaterThanOrEqual(25);
    expect(c.metrics.courtyardAreaM2).toBeLessThanOrEqual(45);
    const boxes = (id: string) => c.archetype.rooms.find((r) => r.id === id)!.boxes[0];
    expect(boxes('A')[3]).not.toBe(boxes('L')[3]);
    expect(boxes('D')[3]).toBeLessThan(boxes('C')[3]);
    const hasLink = (x: string, y: string) => c.plan.connections.some((q) => q.rooms.includes(x) && q.rooms.includes(y));
    expect(hasLink('A', 'D') || (hasLink('A', 'R') && hasLink('R', 'D'))).toBe(true);
    for (const [x, y] of [
      ['B', 'T'],
      ['L', 'K'],
      ['A', 'R'],
      ['L', 'B'],
      ['L', 'ST'],
    ])
      expect(hasLink(x, y)).toBe(true);
    // Dedicated double-flight staircase ST exists on detached self-built houses.
    expect(c.plan.rooms.some((r) => r.id === 'ST')).toBe(true);
    // Unified pure-rectangular Master Suite [A + D + R] forms one single rectangle [0, 0, west, corrBot].
    expect(boxes('D')[0]).toBe(0);
    expect(boxes('R')[2]).toBe(boxes('A')[2]);
    expect(boxes('D')[3]).toBe(boxes('R')[3]);
    // Dual-door kitchen creates a true 360° ring loop around the service core (West to Dining + North to East Gallery).
    expect(c.plan.connections.filter((q) => q.rooms.includes('K') && q.rooms.includes('L'))).toHaveLength(2);
    if (a.id === 'detached-l-garden') {
      expect(c.metrics.rooms.find((r) => r.id === 'L')!.windowIds.length).toBeGreaterThanOrEqual(2);
      expect(boxes('B')[1]).toBeGreaterThan(0);
      // Clean 6-corner L-shape: north facade 100% flush across C, S, ST, F and garden edge 100% flush across K, B, T!
      expect(boxes('C')[3]).toBe(boxes('S')[3]);
      expect(boxes('S')[3]).toBe(boxes('ST')[3]);
      expect(boxes('ST')[3]).toBe(boxes('F')[3]);
      expect(boxes('K')[1]).toBe(boxes('B')[1]);
    } else {
      expect(boxes('B')[1]).toBe(0);
      expect(c.archetype.corridorBoxes!.length).toBeGreaterThanOrEqual(3);
    }
    verifyLivingQuality(c);
  }
});

it('maps individual area targets to local spans and retains audited plans at extreme budgets', () => {
  const design = {
    summary: '公私分翼', circulationPlan: '归家接厅，家务临厨，私密分翼',
    referencedPrecedents: ['二分宅 · 隔院分寝'],
  };
  for (const a of archetypes) {
    const small = a.id === 'apt-compact-home';
    const p = {
      buildingType: a.buildingType, areaM2: small ? 78 : a.rangeM2[1] > 145 ? 150 : 120,
      bedrooms: a.bedroomRange[1], bathrooms: small ? 1 : 2,
      traits: (small ? [] : ['work-from-home']) as LifestyleTrait[],
    };
    const base = generatePlan(a, p);
    const area = (plan: FloorPlanProposal, id: string) => plan.metrics.rooms.find(r => r.id === id)!.areaM2;
    for (const [key, id] of Object.entries({ kitchen: 'K', dining: 'L', living: 'L', master: 'A', study: 'W' })) {
      if (small && key === 'study') continue;
      const program = { ...p, designReasoning: { ...design, roomBudgetsM2: { [key]: 45 } } };
      const next = generatePlan(a, program);
      expect(area(next, id), a.id + ' ' + key).toBeGreaterThan(area(base, id));
      expect(next.axiomPlan.program.designReasoning).toEqual(program.designReasoning);
      verifyLivingQuality(next);
    }
    for (const areaM2 of a.rangeM2) {
      const program = {
        ...p, areaM2, bedrooms: a.bedroomRange[0], traits: ['open-kitchen'] as LifestyleTrait[],
        designReasoning: { ...design, roomBudgetsM2: {
          master: 3, secondaryBedroom: 65, kitchen: 65, bathroom: 65, living: 3, dining: 3, study: 65,
        } },
      };
      const plan = generatePlan(a, program);
      verifyLivingQuality(plan);
      expect(plan.plan).toEqual(generatePlan(a, program).plan);
      expect(validateNetFloorPlan(plan.plan).ok).toBe(true);
    }
  }
});

it('builds a 100% flush ~10m×10m 3-band rectangle with consolidated service core, pure-rect living hall, private master closet and 360° ring circulation', () => {
  for (const id of ['apt-balanced-through', 'detached-compact-villa'] as const) {
    const seed = archetypes.find((a) => a.id === id)!;
    const c = generatePlan(seed, {
      buildingType: seed.buildingType,
      areaM2: 100,
      bedrooms: 2,
      bathrooms: 1,
      planShape: 'rectangular',
      footprintM: { widthM: 10, depthM: 10 },
      traits: [],
    });
    verifyLivingQuality(c);
    const w = Math.max(...c.plan.walls.flatMap((v) => v.axis.map(([x]) => x)));
    const h = Math.max(...c.plan.walls.flatMap((v) => v.axis.map(([, y]) => y)));
    expect(Math.max(w / h, h / w)).toBeLessThanOrEqual(1.2);
    expect(c.metrics.grossAreaM2).toBeCloseTo((w * h) / 1e6, 4);
    // Every enclosed room is a 100% pure single rectangle (zero cleaver/L-shape rooms).
    for (const r of c.archetype.rooms.filter((r) => r.id !== 'L')) expect(r.boxes).toHaveLength(1);
    // Consolidated central rectangular service/stair core shares the exact same X-band [west, midX].
    const box = (rid: string) => c.archetype.rooms.find((r) => r.id === rid)!.boxes[0];
    expect([box('K')[0], box('K')[2]]).toEqual([box('S')[0], box('S')[2]]);
    if (id === 'detached-compact-villa') {
      // Self-built detached villa has dedicated staircase ST in the central core + unified pure-rect Master Suite [A + R].
      expect([box('ST')[0], box('ST')[2]]).toEqual([box('S')[0], box('S')[2]]);
      expect([box('R')[0], box('R')[2]]).toEqual([box('A')[0], box('A')[2]]);
    } else {
      expect([box('D')[0], box('D')[2]]).toEqual([box('S')[0], box('S')[2]]);
    }
    // Pure full-depth rectangular living-dining pavilion (zero north entry chimney).
    expect(c.archetype.rooms.find((r) => r.id === 'L')!.boxes[0]).toEqual([box('K')[2], 0, w, h]);
    // Dual-door kitchen forms a true 360° ring loop around the service core.
    expect(c.plan.connections.filter((v) => v.rooms.includes('K') && v.rooms.includes('L'))).toHaveLength(2);
    const closet = c.metrics.rooms.find((r) => r.role === 'utility')!;
    expect(closet).toBeDefined();
    expect(c.plan.connections.some((v) => v.rooms.includes('A') && v.rooms.includes(closet.id))).toBe(true);
  }
});

it('builds a true narrow-deep 6m×15m detached self-built house with 6m North entry, double-flight stairs, unified master suite and 360° kitchen ring loop', () => {
  const seed = archetypes.find((a) => a.id === 'detached-compact-villa')!;
  for (const bathrooms of [1, 2] as const) {
    for (const traits of [[], ['elderly-accessible'], ['open-kitchen']] as readonly (readonly LifestyleTrait[])[]) {
      const c = generatePlan(seed, {
        buildingType: 'detached',
        areaM2: 90,
        bedrooms: 2,
        bathrooms,
        planShape: 'rectangular',
        footprintM: { widthM: 6, depthM: 15 },
        traits: [...traits],
      });
      verifyLivingQuality(c);
      const w = Math.max(...c.plan.walls.flatMap((v) => v.axis.map(([x]) => x)));
      const h = Math.max(...c.plan.walls.flatMap((v) => v.axis.map(([, y]) => y)));
      // True narrow-deep 6m × 15m proportions (100% flush 4-corner rectangle, height >= 2.2 × width).
      expect(w).toBeLessThanOrEqual(6600);
      expect(h).toBeGreaterThanOrEqual(14200);
      expect(h / w).toBeGreaterThanOrEqual(2.2);
      expect(c.metrics.grossAreaM2).toBeCloseTo((w * h) / 1e6, 4);
      // Front entry door door-L sits strictly on the narrow 6m North facade (y === h).
      const frontDoor = c.plan.openings.find((o) => o.id === 'door-L')!;
      const frontWall = c.plan.walls.find((v) => v.id === frontDoor.wallId)!;
      expect(frontWall.axis[0][1]).toBe(h);
      expect(frontWall.axis[1][1]).toBe(h);
      // Dedicated double-flight staircase ST + unified pure-rectangular South Master Suite [0, 0, w, master].
      const box = (rid: string) => c.archetype.rooms.find((r) => r.id === rid)!.boxes[0];
      expect(c.plan.rooms.some((r) => r.id === 'ST' && r.name === '楼梯间')).toBe(true);
      expect(box('A')[1]).toBe(0);
      expect(box('R')[3]).toBe(box('A')[3]);
      expect(box('R')[2]).toBe(w);
      if (bathrooms === 2) {
        expect(box('D')[1]).toBe(0);
        expect(box('D')[2]).toBe(w);
      }
      // Dual-door kitchen ring loop when kitchen is closed.
      if (!traits.includes('open-kitchen')) {
        expect(c.plan.connections.filter((v) => v.rooms.includes('K') && v.rooms.includes('L'))).toHaveLength(2);
      }
    }
  }
});
