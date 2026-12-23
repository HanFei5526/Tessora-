import { it, expect, vi } from 'vitest';
import { createFloorPlanAgent, createFlywheelCollector, computeFloorplanEditDiff } from '@tessora/ai';
import type { ResidentialProgram, ToolPermission } from '@tessora/contracts';
import {
  auditArchitecturalPlan,
  generatePlanCandidates,
  knowledgeCards,
  spatialPrototypes,
  formatRepairDiagnostics,
  parseResidentialProgram,
  selectRelevantKnowledgeCards,
  selectRelevantPrecedents,
  precedentCorpus,
  synthesizeProgramTopology,
  validSpatialGrid,
} from '@tessora/floorplan-gen';
import { fixtures } from '@tessora/fixtures';
import { workspaceVersion, openFixture } from '../../apps/web/src/workspace';

const p: ResidentialProgram = { buildingType: 'detached', areaM2: 120, bedrooms: 2, bathrooms: 2, traits: [] };
const graph = synthesizeProgramTopology(p);
const good = { ...p, topologyGraph: graph };
const broken = { ...p, topologyGraph: { ...graph, edges: [] } };
const version = workspaceVersion(openFixture(fixtures[0]), 'test');
const ports = {
  version: () => version,
  allowed: () => new Set<ToolPermission>(['L2-analyze', 'L3-propose']),
  apply: vi.fn(),
  interpret: async () => broken,
};
const input = { text: '120平两卧两卫独栋', gateway: true };

it('applies the two clearance profiles to real candidates and checks net door width', () => {
  expect(parseResidentialProgram('aging in place').traits).toContain('elderly-accessible');
  expect(parseResidentialProgram('三代同堂').traits).toContain('multi-generational');
  const standard = generatePlanCandidates(p)[0];
  expect(standard.realLayerDirectives).toMatchObject({
    profile: 'standard',
    humanHalfWidthMm: 250,
    minKitchenAisleMm: 950,
  });
  for (const trait of ['elderly-accessible', 'multi-generational'] as const) {
    const q = generatePlanCandidates({ ...p, traits: [trait] })[0];
    expect(q.realLayerDirectives).toMatchObject({
      profile: 'accessible_aging_in_place',
      corridorClearWidthMinMm: 1200,
      entryDoorClearWidthMinMm: 900,
      bedroomDoorClearWidthMinMm: 900,
      bathDoorClearWidthMinMm: 900,
      wheelchairTurnDiameterMm: 1500,
      humanHalfWidthMm: 400,
      minKitchenAisleMm: 1200,
      bedSideClearMinMm: 850,
    });
    const entry = q.plan.connections.find((c) => c.rooms.includes(null))!.openingId;
    expect(
      auditArchitecturalPlan({ ...q, details: { ...q.details, [entry]: { ...q.details[entry], frame: 100 } } })
        .checks.doors,
    ).toBe(false);
  }
});

it('retrieves the compact catalog deterministically in sub-millisecond mean time', () => {
  expect(spatialPrototypes).toHaveLength(5);
  expect(knowledgeCards).toHaveLength(18);
  for (const c of knowledgeCards) expect(selectRelevantKnowledgeCards(c.title)[0].id).toBe(c.id);
  expect(selectRelevantKnowledgeCards('WFH', 1)[0].id).toBe('Card-12');
  expect(selectRelevantKnowledgeCards('轮椅 三代同堂', 8, { weights: { 'Card-05': 10 } })).toHaveLength(4);
  expect(selectRelevantKnowledgeCards('轮椅 三代同堂', 3, { weights: { 'Card-05': 10 } })[0].code).toBe('#143');
  const t = performance.now();
  for (let i = 0; i < 1000; i++) selectRelevantKnowledgeCards('三代同堂，开放式厨房，居家办公');
  expect((performance.now() - t) / 1000).toBeLessThan(1);
  expect(selectRelevantPrecedents('独栋', 1, { weights: { lac: 100 } })[0].id).toBe('lac');
  for (const r of precedentCorpus) {
    expect(r.patternRefs.every((id) => knowledgeCards.some((c) => c.id === id))).toBe(true);
    if (['lac', 'rosenbaum', 'schroder', 'bordeaux'].includes(r.id))
      expect(validSpatialGrid({ cells: selectRelevantPrecedents(r.work, 1)[0].bubbleGrid })).toBe(true);
  }
});

it('formats all six paths, safe measurements and bounded failure codes', () => {
  const { failed_rules } = formatRepairDiagnostics({
    walks: ['回卧', '买菜', '上菜', '来客如厕', '次卧夜行', '上楼'].map((name) => ({ name, points: [] })),
    feasibility: { feasible: false, suggestions: ['secret'] },
    topology: { issues: [{ code: 'privacy', message: 'secret' }] },
    failed_rules: [{ rule: 'kitchen_clearance', room: '厨房', actual_mm: 810, required_mm: 950, hint: 'secret' }],
  });
  expect(failed_rules).toHaveLength(9);
  expect(failed_rules.at(-1)).toMatchObject({ actual_mm: 810, required_mm: 950 });
  expect(JSON.stringify(failed_rules)).not.toContain('secret');
});

it('bounds retries, preserves explicit quantities, and locally synthesizes on exhaustion', async () => {
  for (const [maxRepairRetries, expected] of [
    [-1, 0],
    [1, 1],
    [20, 2],
  ]) {
    const repair = vi.fn(async () => broken);
    const run = await createFloorPlanAgent({ ...ports, repair, maxRepairRetries }).run(input);
    expect(run.state).toBe('ready');
    expect(repair).toHaveBeenCalledTimes(expected);
    expect(run.diagnostics?.join()).toContain('本地合成');
  }
  const repair = vi
    .fn()
    .mockResolvedValueOnce(broken)
    .mockResolvedValueOnce({ ...good, areaM2: 180 });
  const run = await createFloorPlanAgent({ ...ports, repair, maxRepairRetries: 2 }).run(input);
  expect(run.program?.areaM2).toBe(120);
  expect(run.diagnostics?.join()).toContain('第 2 轮');
  expect(repair.mock.calls[0][0].diagnostics.failed_rules.length).toBeGreaterThan(1);
  expect(run.audit.some((e) => e.tool === 'gateway.repair.2')).toBe(true);
});

it('repairs feasibility and zero-candidate failures, never revives a cancelled pass', async () => {
  for (const [patch, rule] of [
    [{ traits: ['heavy-cooking', 'open-kitchen'] }, 'feasibility'],
    [{ footprintM: { widthM: 5, depthM: 5 }, footprintMode: 'fit' }, 'hard_audit'],
  ] as const) {
    const spec = { ...p, ...patch };
    const repair = vi.fn().mockRejectedValue(Error());
    await createFloorPlanAgent({
      ...ports,
      interpret: async () => ({ ...spec, topologyGraph: synthesizeProgramTopology(spec) }),
      repair,
    }).run(input);
    expect(repair.mock.calls[0][0].diagnostics.failed_rules.map((r: { rule: string }) => r.rule)).toContain(rule);
  }
  const agent = createFloorPlanAgent({
    ...ports,
    repair: async () => {
      agent.cancel();
      return good;
    },
  });
  expect((await agent.run(input)).state).toBe('cancelled');
});

it('records only confirmed preferences, abandoned impressions and aggregate CAD changes', async () => {
  const log = createFlywheelCollector();
  const agent = createFloorPlanAgent({ ...ports, interpret: async () => good, onTelemetry: log.record });
  const run = await agent.run(input);
  const q = run.candidates[0],
    id = q.plan.id;
  expect(agent.confirm(version, id, true)).toBe(false);
  expect(log.list()).toEqual([]);
  agent.preview(version, id);
  expect(agent.confirm(version, id, true)).toBe(true);
  expect(agent.confirm(version, id, true)).toBe(false);
  const pair = log.list()[0];
  if (pair.type !== 'preference_pair') throw Error();
  expect(pair.chosen.cardIds).toHaveLength(3);
  expect(pair.rejected).toHaveLength(run.candidates.length - 1);
  const rerun = await agent.run(input);
  agent.preview(version, rerun.candidates[0].plan.id);
  agent.cancel();
  expect(log.summarize()[pair.chosen.cardIds[0]]).toEqual({ hits: 2, confirms: 1, conversionRate: 0.5 });
  const first = q.plan.openings[0];
  const diff = computeFloorplanEditDiff(q, {
    ...q.plan,
    id: 'sk-private',
    walls: q.plan.walls.slice(1),
    openings: [
      { ...first, spanMm: [first.spanMm[0], first.spanMm[1] + 100] },
      { ...first, id: 'secret' },
    ],
  });
  expect(diff.walls.countDelta).toBe(-1);
  expect(diff.openings).toMatchObject({ added: 1, resized: 1, widthDeltaMm: 100 });
  log.record(Object.assign(diff, { underlay: 'sk-private' }));
  expect(log.toJsonl()).not.toMatch(/sk-private|secret|underlay|projectId|axis":|120平/);
  expect(log.toJsonl().split('\n')).toHaveLength(4);
  log.clear();
  expect(log.toJsonl()).toBe('');
  const throwing = createFloorPlanAgent({
    ...ports,
    onTelemetry() {
      throw Error();
    },
  });
  const local = await throwing.run({ program: p });
  throwing.preview(version, local.candidates[0].plan.id);
  expect(throwing.confirm(version, local.candidates[0].plan.id, true)).toBe(true);
});

it('tracks local edit lineage and revalidates stored JSONL without recording project identity', async () => {
  const setItem = vi.fn();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem });
  try {
    const { rememberProposal, trackEdit } = await import('../../apps/web/src/floorplan-feedback');
    const [q] = generatePlanCandidates(p);
    const changed = { ...q.plan, id: 'private-project', openings: q.plan.openings.slice(1) };
    trackEdit(q.plan, changed);
    expect(setItem).not.toHaveBeenCalled();
    rememberProposal(q.plan, q);
    trackEdit(q.plan, changed);
    trackEdit(changed, { ...changed, revision: 'new' });
    expect(setItem).toHaveBeenCalledTimes(1);
    const line = setItem.mock.calls[0][1];
    expect(JSON.parse(line)).toMatchObject({ type: 'edit_diff', openings: { removed: 1 } });
    expect(line).not.toContain('private-project');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps hard measurement evidence free of raw CAD and checks fixture turning after furnishing', async () => {
  const { householdReview } = await import('../../apps/web/src/household-review');
  const [q] = generatePlanCandidates({ ...p, traits: ['elderly-accessible'] });
  const entry = q.plan.connections.find((c) => c.rooms.includes(null))!.openingId;
  const audit = auditArchitecturalPlan({
    ...q,
    details: { ...q.details, [entry]: { ...q.details[entry], frame: 100 } },
  });
  expect(formatRepairDiagnostics({ audit }).failed_rules).toContainEqual(
    expect.objectContaining({
      rule: 'door_clearance',
      room: '玄关',
      actual_mm: 850,
      required_mm: 900,
    }),
  );
  expect(
    householdReview({
      ...q,
      realLayerDirectives: { ...q.realLayerDirectives!, wheelchairTurnDiameterMm: 20000 },
    }).issues.join(),
  ).toContain('回转');
});

it('designs true 360-degree floating-island ring loops, Z-meander choreography, and maximizes south bedrooms', async () => {
  const { householdReview, compareResidence } = await import('../../apps/web/src/household-review');
  const ringParsed = parseResidentialProgram('一家四口，两小孩，要有用户行动环线，120平方米');
  expect(ringParsed.spatialIntent?.primaryConcept).toBe('island-core');
  expect(ringParsed.spatialIntent?.circulationPattern).toBe('ring-loop');
  const ringCands = generatePlanCandidates({
    buildingType: 'detached',
    areaM2: 120,
    bedrooms: 3,
    bathrooms: 2,
    traits: [],
    spatialIntent: ringParsed.spatialIntent,
  }).sort((a, b) => compareResidence(a) - compareResidence(b));
  const leadRing = ringCands[0];
  expect(leadRing.spatialConcept).toBe('island-core');
  expect(leadRing.circulationPattern).toBe('ring-loop');
  // Three-zone 360° organizing ring: North Public (Dining M + Kitchen K + Living L), West Auxiliary (Stair ST + Guest Bath S),
  // South 100% Private Bedrooms (ALL 3 bedrooms face South!), organized around central Atrium/Island + Study/Reading Gallery H!
  expect(leadRing.plan.rooms.some((r) => r.id === 'L' && r.name === '客厅')).toBe(true);
  expect(leadRing.plan.rooms.some((r) => r.id === 'M' && r.name === '餐厅')).toBe(true);
  expect(leadRing.plan.rooms.some((r) => r.id === 'H' && r.name === '书房阅览廊')).toBe(true);
  expect(leadRing.metrics.corridorRatio).toBeLessThan(0.17);
  const ringMaxY = Math.max(...leadRing.archetype.rooms.flatMap((r) => r.boxes.map((b) => b[3])));
  // Kitchen K sits on North facade between Dining M & Living L; Guest Bath S sits on West auxiliary flank (NEVER in the center!)
  expect(leadRing.archetype.rooms.find((r) => r.id === 'K')?.boxes.some(([, , , v]) => v === ringMaxY)).toBe(true);
  expect(leadRing.archetype.rooms.find((r) => r.id === 'S')?.boxes.some(([x]) => x === 0)).toBe(true);
  expect(leadRing.courtyards.some((c) => c.name === '天井景观') || leadRing.plan.rooms.some((r) => r.id === 'P2')).toBe(true);
  // ALL 3 bedrooms (卧室三 SW + 次卧 S + 主卧 SE) line the ENTIRE South sunlit facade!
  const ringSouthBeds = leadRing.archetype.rooms.filter((r) => r.role === 'bedroom' && r.boxes.some(([, y]) => y === 0));
  expect(ringSouthBeds.length).toBe(3);
  const ringReview = householdReview(leadRing);
  expect(ringReview.walks.every((w) => w.points.length > 0)).toBe(true);
  expect(ringReview.seats).toBeGreaterThanOrEqual(4);
  const ringWalk = ringReview.walks.find((w) => w.name === '环形洄游');
  expect(ringWalk).toBeDefined();
  expect(ringWalk!.lengthMm).toBeGreaterThanOrEqual(9000);
  expect(ringWalk!.points[0]).toEqual(ringWalk!.points.at(-1));
  const { inside } = await import('../../apps/web/src/building');
  const roomL = leadRing.plan.rooms.find((r) => r.id === 'L')!;
  const roomM = leadRing.plan.rooms.find((r) => r.id === 'M')!;
  const roomH = leadRing.plan.rooms.find((r) => r.id === 'H')!;
  expect(ringReview.items.some((i) => i.asset.startsWith('sofa_') && inside([i.x, i.y], roomL.boundary))).toBe(true);
  expect(ringReview.items.some((i) => i.asset.startsWith('table_') && inside([i.x, i.y], roomM.boundary))).toBe(true);
  expect(
    ringReview.items.some(
      (i) => ['desk_line', 'shelf_line', 'shelf_low_line', 'console_line'].includes(i.asset) && inside([i.x, i.y], roomH.boundary),
    ),
  ).toBe(true);

  const zParsed = parseResidentialProgram('125平独栋三卧两卫，想要Z型曲折漫游动线');
  expect(zParsed.spatialIntent?.primaryConcept).toBe('z-meander');
  expect(zParsed.spatialIntent?.circulationPattern).toBe('z-meander');
  const zCands = generatePlanCandidates({
    buildingType: 'detached',
    areaM2: 125,
    bedrooms: 3,
    bathrooms: 2,
    traits: [],
    spatialIntent: zParsed.spatialIntent,
  }).sort((a, b) => compareResidence(a) - compareResidence(b));
  const leadZ = zCands[0];
  expect(leadZ.spatialConcept).toBe('z-meander');
  const zSouthBeds = leadZ.archetype.rooms.filter((r) => r.role === 'bedroom' && r.boxes.some(([, y]) => y === 0));
  expect(zSouthBeds.length).toBeGreaterThanOrEqual(2);
  const zMaxY = Math.max(...leadZ.archetype.rooms.flatMap((r) => r.boxes.map((b) => b[3])));
  const zNorthSvc = leadZ.archetype.rooms.filter((r) => ['kitchen', 'bathroom', 'stair'].includes(r.role) && r.boxes.some(([, , , v]) => v === zMaxY));
  expect(zNorthSvc.length).toBeGreaterThanOrEqual(3);
  expect(householdReview(leadZ).walks.find((w) => w.name === 'Z型漫游')?.lengthMm).toBeGreaterThan(8000);
});

it('generates audited plans for arbitrary custom rectangular footprints including 7x15m ring-loop', async () => {
  const { householdReview, compareResidence } = await import('../../apps/web/src/household-review');
  const parsed = parseResidentialProgram('一家三口，7m x 15m 105平方米的矩形基地，环形流线');
  expect(parsed.footprintM).toEqual({ widthM: 7, depthM: 15 });
  expect(parsed.spatialIntent?.primaryConcept).toBe('island-core');
  const ring7x15 = generatePlanCandidates({
    buildingType: 'detached',
    areaM2: 105,
    bedrooms: 2,
    bathrooms: 1,
    traits: [],
    planShape: 'rectangular',
    footprintM: { widthM: 7, depthM: 15 },
    footprintMode: 'fit',
    spatialIntent: parsed.spatialIntent,
  }).sort((a, b) => compareResidence(a) - compareResidence(b));
  expect(ring7x15.length).toBeGreaterThanOrEqual(2);
  expect(ring7x15[0].spatialConcept).toBe('island-core');
  expect(ring7x15[0].audit.checks.site).toBe(true);
  const rev7x15 = householdReview(ring7x15[0]);
  expect(rev7x15.walks.every((w) => w.points.length > 0)).toBe(true);
  expect(rev7x15.walks.some((w) => w.name === '环形洄游')).toBe(true);

  // Verify additional user-defined rectangular footprints fit strictly inside their outer bounds.
  for (const [widthM, depthM, bedrooms, bathrooms] of [
    [7, 15, 2, 2],
    [7, 14, 2, 2],
    [8, 12, 2, 2],
    [11, 10, 3, 2],
  ] as const) {
    const cands = generatePlanCandidates({
      buildingType: 'detached',
      areaM2: widthM * depthM,
      bedrooms,
      bathrooms,
      traits: [],
      planShape: 'rectangular',
      footprintM: { widthM, depthM },
      footprintMode: 'fit',
    });
    expect(cands.length, `${widthM}x${depthM} ${bedrooms}b${bathrooms}ba`).toBeGreaterThanOrEqual(1);
    expect(cands[0].audit.checks.site).toBe(true);
  }
});
