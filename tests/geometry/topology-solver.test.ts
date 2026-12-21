import { expect, it } from 'vitest';
import type { ResidentialProgram, SpatialTopologyGraph } from '@tessora/contracts';
import {
  extractPlanTopology, generatePlanCandidates, precedentCorpus, synthesizeProgramTopology,
  topologyGed, validateTopologyGraph, evaluateTopologyAgainstPrecedents, auditArchitecturalPlan,
} from '@tessora/floorplan-gen';
import { validateNetFloorPlan } from '@tessora/spatial';
import { dragSharedWall } from '../../apps/web/src/floorplan-edit';
import { furnishFloorPlan } from '../../apps/web/src/floorplan-furnish';
import { footprint, valid } from '../../apps/web/src/lens';
import { swings, separation } from '../../apps/web/src/layout-check';
import { recommend } from '../../apps/web/src/composition';

const base: ResidentialProgram = { buildingType: 'detached', areaM2: 100, bedrooms: 2, bathrooms: 2, traits: [] };
const sides = ['north', 'south', 'east', 'west'] as const;
it('validates all 24 normalized precedents and matches renamed, permuted graphs exactly', () => {
  expect(precedentCorpus).toHaveLength(24);
  for (const { topology: g, id, category } of precedentCorpus) {
    const count = (role: string) => g.nodes.filter(n => n.role === role).length;
    const p = { ...base, buildingType: category, bedrooms: count('bedroom'), bathrooms: count('bathroom') };
    const report = validateTopologyGraph(g, p);
    expect(report.issues, id).toEqual([]);
    expect(report.metrics.masterPrivacyDepth, id).toBeGreaterThanOrEqual(3);
    expect(report.metrics.livingLeafClean, id).toBe(true);
    if (id === 'servant-pod') expect(report.metrics.ringLoopCount).toBeGreaterThanOrEqual(2);
    const rename = (s: string) => s === 'exterior' ? s : 'room' + s;
    const renamed = {
      ...g, nodes: g.nodes.map(n => ({ ...n, id: rename(n.id) })).reverse(),
      edges: g.edges.map(e => ({ ...e, from: rename(e.from), to: rename(e.to) })).reverse(),
      circulationLoops: g.circulationLoops?.map(path => path.map(rename))
    };
    expect(topologyGed(g, renamed).ged).toBe(0);
    expect(evaluateTopologyAgainstPrecedents(renamed, category).ged).toBe(0);
    for (const n of [1, 2, 3]) {
      const diff = topologyGed(g, { ...g, edges: g.edges.slice(n) });
      expect(diff.ged).toBe(n);
      expect(diff.breakdown.edgeDelete).toBe(n);
      expect(diff.normalizedGed).toBeGreaterThan(0);
      expect(diff.normalizedGed).toBeLessThanOrEqual(1);
    }
  }
});

it('synthesizes the full program matrix and rejects graph and privacy violations before compilation', () => {
  for (const buildingType of ['apartment', 'detached'] as const) for (const entryFacade of sides)
    for (const bedrooms of [1, 2, 3, 4]) for (const bathrooms of [1, 2, 3]) {
      const p = { ...base, buildingType, bedrooms, bathrooms, entryFacade };
      expect(validateTopologyGraph(synthesizeProgramTopology(p), p).issues).toEqual([]);
    }
  const g = synthesizeProgramTopology(base);
  const without = (id: string) => g.edges.filter(e => e.from !== id && e.to !== id);
  for (const patch of [
    { nodes: g.nodes.slice(1) }, { nodes: g.nodes.filter(n => n.id !== 'ST') },
    { nodes: [...g.nodes, { ...g.nodes[0], id: 'Q', role: 'admin' }] },
    { edges: without('K') }, { edges: without('S') }, { edges: without('exterior') },
    { edges: [...g.edges, g.edges[0]] }, { edges: [...g.edges, g.edges[1]] },
    { edges: [...g.edges, { from: 'A', to: 'A', kind: 'door' }] },
    ...['A', 'B', 'D', 'R', 'S'].map(to => ({ edges: [...g.edges, { from: 'L', to, kind: 'door' }] })),
    { circulationLoops: [['L', 'K', 'A']] }, { entryFacade: 'west' },
  ]) expect(validateTopologyGraph({ ...g, ...patch } as SpatialTopologyGraph, base).ok).toBe(false);
  expect(validateTopologyGraph(g, { ...base, traits: ['open-kitchen'] }).ok).toBe(false);
  expect(validateTopologyGraph(g, { ...base, entryFacade: 'east' }).ok).toBe(false);
});

for (const entryFacade of sides) {
  for (const [widthM, depthM, bedrooms, bathrooms] of [[6, 15, 2, 2], [15, 6, 2, 1], [10, 10, 2, 1], [12, 9, 3, 2]]) {
    it(`${entryFacade} ${widthM}×${depthM} compiles, edits, furnishes and frames consistently`, () => {
      const p: ResidentialProgram = {
        ...base, entryFacade, bedrooms, bathrooms, areaM2: widthM * depthM,
        planShape: 'rectangular', footprintM: { widthM, depthM }
      };
      const [q] = generatePlanCandidates(p);
      expect(q).toBeDefined();
      expect(JSON.stringify(generatePlanCandidates(p)[0])).toBe(JSON.stringify(q));
      expect(Object.values(auditArchitecturalPlan(q).checks).every(Boolean)).toBe(true);
      expect(q.topologyAudit?.issues).toEqual([]);
      expect(q.topologyGraph).toEqual(extractPlanTopology(q));
      expect(q.topologyGraph?.entryFacade).toBe(entryFacade);
      expect(q.topologyAudit?.metrics.ringLoopCount).toBe(1);
      if (widthM === 6 && depthM === 15 && entryFacade === 'south') {
        // South-entry narrow-deep detached house MUST put full-width Living on South entry & quiet Master Suite on North rear (zero entry-beside-master tunnel!)
        const livingSouth = q.archetype.rooms.find(r => r.id === 'L')!.boxes.some(([x, y, u]) => y === 0 && x === 0 && u >= 6000);
        expect(livingSouth).toBe(true);
        expect(q.metrics.corridorRatio).toBeLessThan(0.11);
      }
      const { plan, details, metrics, archetype: a } = q;
      const pts = plan.walls.flatMap(w => w.axis);
      const w = Math.max(...pts.map(pt => pt[0])), h = Math.max(...pts.map(pt => pt[1]));
      expect(metrics.grossAreaM2).toBe(w * h / 1e6);
      expect(Math.abs(w / h * depthM / widthM - 1)).toBeLessThan(0.24);
      expect(pts.flat().every(n => n % 50 === 0)).toBe(true);
      const st = metrics.rooms.find(r => r.id === 'ST')!;
      expect(st.windowIds.length).toBeGreaterThan(0);
      expect(Math.min(st.widthMm, st.depthMm)).toBeGreaterThanOrEqual(1900);
      expect(Math.max(st.widthMm, st.depthMm)).toBeGreaterThanOrEqual(2900);
      const suite = a.rooms.filter(r => ['A', 'R', 'D'].includes(r.id)).flatMap(r => r.boxes);
      expect(suite.reduce((sum, [x, y, u, v]) => sum + (u - x) * (v - y), 0)).toBe(
        (Math.max(...suite.map(b => b[2])) - Math.min(...suite.map(b => b[0]))) *
        (Math.max(...suite.map(b => b[3])) - Math.min(...suite.map(b => b[1]))));
      for (const wall of plan.walls.filter(w => w.thickness === 120)) {
        const moved = dragSharedWall(plan, wall.id, [50, 50], 'edit') ?? dragSharedWall(plan, wall.id, [-50, -50], 'edit');
        expect(moved, wall.id).toBeDefined();
        expect(validateNetFloorPlan(moved!).ok).toBe(true);
      }
      const items = furnishFloorPlan(plan, details, Object.fromEntries(a.rooms.map(r => [r.id, r.role])));
      expect(items.some(i => i.asset.startsWith('sofa'))).toBe(true);
      const polygons = items.map(i => footprint(i).outer);
      const sweeps = swings(plan, details);
      for (const [i, shape] of polygons.entries()) {
        for (const other of [...polygons.slice(i + 1), ...sweeps]) expect(separation(shape, other)).toBeGreaterThanOrEqual(0);
      }
      const recommendations = recommend(plan, items, details);
      expect(recommendations.get('L')?.length).toBeGreaterThan(0);
      for (const choices of recommendations.values()) {
        if (!choices[0]) continue;
        expect(choices[0].lens).toMatchObject({ height: 1400, pitch: 0, shift: 0 });
        expect(valid(choices[0].lens, plan, items, details)).toBe(true);
      }
    });
  }
}

it('keeps six and eight exterior turns through every courtyard entrance and preserves the kitchen cycle', () => {
  for (const entryFacade of sides) for (const planShape of ['l-shape', 'u-shape'] as const) {
    const p: ResidentialProgram = { ...base, areaM2: 155, bedrooms: 3, entryFacade, planShape, traits: ['courtyard'] };
    const [q] = generatePlanCandidates({ ...p, topologyGraph: synthesizeProgramTopology(p) });
    expect(q.topologyAudit?.ok).toBe(true);
    expect(q.topologyGraph?.entryFacade).toBe(entryFacade);
    const ends = new Map<string, Set<number>>();
    for (const wall of q.plan.walls.filter(w => w.thickness === 200)) for (const pt of wall.axis) {
      const key = pt.join();
      if (!ends.has(key)) ends.set(key, new Set());
      ends.get(key)!.add(wall.axis[0][0] === wall.axis[1][0] ? 0 : 1);
    }
    expect([...ends.values()].filter(axes => axes.size === 2)).toHaveLength(planShape === 'l-shape' ? 6 : 8);
    expect(q.topologyAudit?.metrics.ringLoopCount).toBe(1);
    expect(Object.values(q.audit.checks).every(Boolean)).toBe(true);
  }
});

it('refuses a forged program graph and measures loss of a physical return independently of opening names', () => {
  const g = synthesizeProgramTopology(base);
  expect(generatePlanCandidates({ ...base, topologyGraph: { ...g, edges: [] } })).toEqual([]);
  const [q] = generatePlanCandidates({ ...base, topologyGraph: g });
  const plan = { ...q.plan, connections: q.plan.connections.filter(c => c.openingId !== 'door-KL') };
  const actual = extractPlanTopology({ archetype: q.archetype, plan });
  expect(validateTopologyGraph(actual, base).metrics.ringLoopCount).toBe(0);
  expect(topologyGed(q.topologyGraph!, actual).ged).toBeGreaterThan(0);
});

it('compiles custom bubble SpatialGrid directly with zero dead chimney on South entry', () => {
  const customGrid = {
    cells: [
      ['B', 'S', 'K', 'L'],
      ['G', 'G', 'G', 'L'],
      ['A', 'R', 'ST', 'L'],
      ['A', 'D', 'ST', 'L'],
    ],
  };
  const p: ResidentialProgram = {
    buildingType: 'detached',
    areaM2: 105,
    bedrooms: 2,
    bathrooms: 2,
    traits: [],
    entryFacade: 'south',
    planShape: 'rectangular',
    spatialGrid: customGrid,
  };
  const [q] = generatePlanCandidates(p);
  expect(q).toBeDefined();
  expect(q.spatialGrid?.cells).toEqual(customGrid.cells);
  expect(q.topologyAudit?.ok).toBe(true);
  expect(q.topologyAudit?.metrics.ringLoopCount).toBe(1);
  // Living room L (excluding corridorBoxes) MUST be a single 100% pure rectangle (zero dead chimney right of Kitchen!)
  const corrKeys = new Set((q.archetype.corridorBoxes ?? []).map(b => b.join()));
  const livingOnly = q.archetype.rooms.find(r => r.id === 'L')!.boxes.filter(b => !corrKeys.has(b.join()));
  expect(livingOnly).toHaveLength(1);
  // Resident Law 5: served spaces (Living + Bedrooms) dominate net area
  const servedNet = q.metrics.rooms.filter(r => ['living', 'bedroom', 'study', 'dining'].includes(r.role)).reduce((s, r) => s + r.areaM2, 0);
  expect(servedNet / q.metrics.netAreaM2).toBeGreaterThanOrEqual(0.65);
  // Resident Law 4: longitudinal side-wall stair portal anchors at entry landing end, not dead center
  const stPortal = q.plan.openings.find(o => o.id === 'portal-LST')!;
  const stWall = q.plan.walls.find(w => w.id === stPortal.wallId)!;
  const stWallLen = Math.hypot(stWall.axis[1][0] - stWall.axis[0][0], stWall.axis[1][1] - stWall.axis[0][1]);
  if (stWall.axis[0][0] === stWall.axis[1][0] && stWallLen >= 2600) {
    const portalMid = (stPortal.spanMm[0] + stPortal.spanMm[1]) / 2;
    expect(Math.abs(portalMid - stWallLen / 2)).toBeGreaterThan(200);
  }
  expect(Object.values(auditArchitecturalPlan(q).checks).every(Boolean)).toBe(true);
});
