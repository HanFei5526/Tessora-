import { expect, it, vi } from 'vitest';
import { createFloorPlanAgent, createFloorPlanTools, validateResidentialProgram } from '@tessora/ai';
import type { ResidentialProgram, ToolPermission } from '@tessora/contracts';
import {
  archetypes,
  checkProgramFeasibility,
  decomposeResidentialProgram,
  expandAndSynthesizePlans,
  generatePlan,
  generatePlanCandidates,
  matchDesignAxioms,
  parseResidentialProgram,
  synthesizeProgramTopology,
  precedentCorpus,
  selectRelevantPrecedents,
} from '@tessora/floorplan-gen';
import { fixtures } from '@tessora/fixtures';
import { validateNetFloorPlan, deriveRoomBoundary } from '@tessora/spatial';
import { dragSharedWall, generatedDraft } from '../../apps/web/src/floorplan-edit';
import { footprint, validScene } from '../../apps/web/src/lens';
import { separation, swings } from '../../apps/web/src/layout-check';
import { openFixture, workspaceReducer, workspaceVersion } from '../../apps/web/src/workspace';
import { parseProjectFile } from '../../apps/web/src/project-file';

const p: ResidentialProgram = { buildingType: 'detached', areaM2: 100, bedrooms: 3, bathrooms: 2, traits: [] };
const version = workspaceVersion(openFixture(fixtures[0]), 'request');
const allowed = () => new Set<ToolPermission>(['L1-read', 'L2-analyze', 'L3-propose']);

it('parses Chinese and English, rejects unsupported counts, area, incompatible traits and model geometry', () => {
  expect(parseResidentialProgram('100平三室两卫')).toEqual(p);
  expect(parseResidentialProgram('一百平方米，三室二卫，不要开放厨房')).toEqual(p);
  expect(parseResidentialProgram('Apartment 98 m² two bedrooms one bathroom, home office')).toEqual({
    areaM2: 98,
    bedrooms: 2,
    bathrooms: 1,
    buildingType: 'apartment',
    traits: ['work-from-home'],
  });
  for (const patch of [
    { areaM2: NaN },
    { bedrooms: 1.5 },
    { buildingType: 'office' },
    { traits: ['ignore'] },
    { walls: [] },
    { traits: ['open-kitchen', 'open-kitchen'] },
  ])
    expect(validateResidentialProgram({ ...p, ...patch }).ok).toBe(false);
  for (const patch of [
    { areaM2: 79 },
    { bedrooms: 5 },
    { bathrooms: 4 },
    { areaM2: 180, buildingType: 'apartment' },
    { traits: ['open-kitchen', 'heavy-cooking'] },
  ] as const) {
    expect(checkProgramFeasibility({ ...p, ...patch }).suggestions.length).toBeGreaterThan(0);
    expect(generatePlanCandidates({ ...p, ...patch })).toEqual([]);
  }
});

it('decomposes every requirement, matches optional architectural strategies and synthesizes reproducible evidence', () => {
  for (const word of ['别墅', '自建房', '独栋', '庭院', '花园', '院子'])
    expect(parseResidentialProgram(word).buildingType).toBe('detached');
  for (const word of ['平层', '公寓', '板楼', '商品房'])
    expect(parseResidentialProgram(word).buildingType).toBe('apartment');
  const d = decomposeResidentialProgram(
    '180㎡独栋四室三卫，花园，多代同堂，开放餐厨，适老，居家办公，常有访客，视线画廊',
  );
  expect(d.requirements).toHaveLength(11);
  const match = matchDesignAxioms(d);
  expect(match.axioms).toHaveLength(8);
  for (const { key } of d.requirements) expect(match.axioms.some((a) => a.requirements.includes(key))).toBe(true);
  expect(match.axioms.find((a) => a.id === 'AX-6')?.level).toBe('priority');
  const candidates = expandAndSynthesizePlans(match);
  expect(candidates).toHaveLength(2);
  expect(candidates).toEqual(generatePlanCandidates(d.program));
  for (const c of candidates) {
    expect(c.requirements).toEqual(d.requirements);
    expect(c.plan.rooms.some((r) => r.id === 'K')).toBe(false);
    expect(c.plan.rooms.some((r) => r.name === '工作室')).toBe(true);
    expect(c.metrics.courtyardAreaM2).toBeGreaterThan(0);
    expect(c.metrics.rooms.filter((r) => r.role === 'bedroom')).toHaveLength(4);
    expect(c.metrics.rooms.filter((r) => r.role === 'bathroom')).toHaveLength(3);
    expect(c.plan.openings.every((o) => o.spanMm[1] - o.spanMm[0] >= 1000)).toBe(true);
    expect(c.architecturalRationale.precedents.length).toBeGreaterThan(0);
    expect(c.metrics.sightAxes.length).toBeGreaterThan(0);
  }
});

it('covers the input limits and preserves a separate kitchen for heavy cooking', () => {
  for (const [buildingType, areaM2] of [
    ['apartment', 50],
    ['detached', 240],
  ] as const) {
    const input = {
      ...p,
      buildingType,
      areaM2,
      bedrooms: areaM2 === 50 ? 1 : 4,
      bathrooms: areaM2 === 50 ? 1 : 3,
      traits: ['heavy-cooking'] as const,
    };
    expect(validateResidentialProgram(input).ok).toBe(true);
    const [proposal] = generatePlanCandidates(input);
    expect(proposal.plan.rooms.some((r) => r.id === 'K')).toBe(true);
    expect(proposal.archetype.buildingType).toBe(buildingType);
  }
  for (const patch of [{ areaM2: 49 }, { areaM2: 261 }, { bedrooms: 5 }, { bathrooms: 4 }])
    expect(validateResidentialProgram({ ...p, ...patch }).ok).toBe(false);
});

it('drags every orthogonal partition including short T returns and minimum double jambs', () => {
  for (const a of archetypes) {
    const areas = [
      (a.rangeM2[0] + a.rangeM2[1]) / 2,
      a.id === 'apt-compact-home'
        ? 65
        : a.id === 'detached-l-garden'
          ? 128
          : a.id === 'detached-u-courtyard'
            ? 136
            : a.id === 'detached-compact-villa' || a.id === 'apt-balanced-through'
              ? 92
              : a.rangeM2[0],
    ];
    for (const [i, areaM2] of areas.entries()) {
      const { plan } = generatePlan(a, {
        buildingType: a.buildingType,
        areaM2,
        bedrooms: a.bedroomRange[1],
        bathrooms: a.bathroomRange[1],
        traits: i ? ['elderly-accessible'] : ['open-kitchen'],
      });
      for (const w of plan.walls.filter((w) => w.thickness === 120)) {
        const moved =
          dragSharedWall(plan, w.id, [50, 50], 'moved') ?? dragSharedWall(plan, w.id, [-50, -50], 'moved');
        expect(moved, a.id + w.id).toBeDefined();
        expect(validateNetFloorPlan(moved!).ok).toBe(true);
        expect(moved!.connections.map((v) => v.rooms)).toEqual(plan.connections.map((v) => v.rooms));
        expect(moved!.rooms).toHaveLength(plan.rooms.length);
        expect(moved!.windows?.map((v) => v.id)).toEqual(plan.windows?.map((v) => v.id));
        for (const room of plan.rooms.filter((r) => r.wallBoundary!.wallIds.includes(w.id)))
          expect(moved!.rooms.find((v) => v.id === room.id)!.boundary).not.toEqual(room.boundary);
      }
    }
  }
});

it('exposes only the three graded tools, checks grants before and after invocation and rejects stale versions', async () => {
  const grants = allowed();
  const tools = createFloorPlanTools({ allowed: () => grants, version: () => version });
  expect(Object.values(tools).map((t) => t.permission)).toEqual([...grants]);
  expect(await tools.listArchetypes.invoke({ input: null, version })).toMatchObject({ result: { ok: true } });
  const pending = tools.generatePlanCandidates.invoke({ input: p, version });
  grants.delete('L3-propose');
  expect(await pending).toMatchObject({ result: { ok: false, issues: [{ code: 'forbidden' }] } });
  expect(await tools.generatePlanCandidates.invoke({ input: p, version })).toMatchObject({
    result: { ok: false },
  });
  for (const key of Object.keys(version))
    expect(
      await tools.checkProgramFeasibility.invoke({ input: p, version: { ...version, [key]: 'old' } }),
    ).toMatchObject({ result: { kind: 'cancelled' } });
});

it('limits the gateway to user text, handles clarification, rejects stale and malformed responses', async () => {
  let current = version;
  const apply = vi.fn();
  const interpret = vi.fn(async (_text: string): Promise<unknown> => p);
  const agent = createFloorPlanAgent({ version: () => current, allowed, interpret, apply });
  expect((await agent.run({ text: '居家办公' })).state).toBe('clarification');
  expect((await agent.run({ program: { ...p, areaM2: 261 } })).state).toBe('clarification');
  expect(
    (await agent.run({ program: { ...p, areaM2: 55, bedrooms: 4, bathrooms: 3, buildingType: 'apartment' } }))
      .state,
  ).toBe('clarification');
  const input = { text: '100㎡ 三室两卫', gateway: true };
  const pending = agent.run(input);
  current = { ...version, designRevision: 'next' };
  expect((await pending).state).toBe('cancelled');
  expect(interpret.mock.calls).toEqual([[input.text]]);
  interpret.mockResolvedValueOnce({ ...p, geometry: {} });
  expect((await agent.run(input)).state).toBe('clarification');
  const result = await agent.run(input);
  expect(result.audit.map((v) => v.tool)).toEqual([
    'gateway.program',
    'space.checkProgramFeasibility',
    'space.generatePlanCandidates',
  ]);
  const id = result.candidates[0].plan.id;
  expect(agent.preview(result.version, id)).toBe(true);
  current = version;
  expect(agent.confirm(result.version, id, true)).toBe(false);
  expect(apply).not.toHaveBeenCalled();
});

it('confirms a preview once, restores a saved project and edits both sides of a wall through undo and redo', async () => {
  let state = openFixture(fixtures[0]);
  const before = state.draft;
  const agent = createFloorPlanAgent({
    allowed,
    version: () => workspaceVersion(state, 'local'),
    apply: (c) => {
      state = workspaceReducer(state, { type: 'edit', draft: generatedDraft(state.draft, c, 'new') });
    },
  });
  const run = await agent.run({ text: '100㎡三室两卫' });
  const c = run.candidates[0],
    id = c.plan.id;
  expect(agent.confirm(run.version, id, true)).toBe(false);
  expect(agent.preview(run.version, id)).toBe(true);
  expect(agent.confirm(run.version, id, false)).toBe(false);
  expect(agent.confirm(run.version, id, true)).toBe(true);
  expect(agent.confirm(run.version, id, true)).toBe(false);
  expect(run.audit.at(-1)).toMatchObject({ tool: 'user.apply', candidateId: id, state: 'completed' });
  const applied = state.draft;
  expect(applied.details).toEqual(c.details);
  expect(applied.scene).toBeDefined();
  expect(validScene(applied.scene!)).toBe(true);
  expect(applied.scene!.items.length).toBeGreaterThanOrEqual(8);
  const doorSwings = swings(applied.plan, applied.details!);
  const itemRings = applied.scene!.items.map((item) => footprint(item).outer);
  for (const [idx, ring] of itemRings.entries()) {
    for (const swing of doorSwings) expect(separation(ring, swing)).toBeGreaterThanOrEqual(0);
    for (const other of itemRings.slice(idx + 1)) expect(separation(ring, other)).toBeGreaterThanOrEqual(0);
  }
  expect(applied.zones![0].roomIds).toHaveLength(c.plan.rooms.length);
  const file = { version: 4, mechanismVersion: 1, fixtureId: 'custom', draft: applied, calibrateDistanceMm: 4000 };
  const parsedFile = parseProjectFile(JSON.parse(JSON.stringify(file)));
  expect(parsedFile.draft.plan).toEqual(applied.plan);
  expect(parsedFile.draft.scene).toEqual(applied.scene);
  const plan = applied.plan;
  const wall = plan.walls.find((w) => w.thickness === 120)!;
  const next = dragSharedWall(plan, wall.id, [100, 100], 'moved')!;
  expect(validateNetFloorPlan(next).ok).toBe(true);
  for (const room of plan.rooms.filter((r) => r.wallBoundary!.wallIds.includes(wall.id))) {
    const updated = next.rooms.find((r) => r.id === room.id)!;
    expect(updated.boundary).not.toEqual(room.boundary);
    expect(deriveRoomBoundary(updated, next.walls)).toEqual({ ok: true, value: updated.boundary });
  }
  state = workspaceReducer(state, { type: 'edit', draft: { ...applied, plan: next } });
  for (const [type, want] of [
    ['undo', applied],
    ['undo', before],
    ['redo', applied],
    ['redo', { ...applied, plan: next }],
  ] as const) {
    state = workspaceReducer(state, { type });
    expect(state.draft).toEqual(want);
  }
});

it('keeps inferred values visible and separates gateway failures from clarification', async () => {
  const interpret = vi.fn(
    async (_text: string): Promise<unknown> => ({
      ...p,
      areaM2: 150,
      bedrooms: 4,
      traits: ['work-from-home', 'frequent-hosting', 'courtyard'],
      assumptions: ['bedrooms', 'bathrooms'],
    }),
  );
  const agent = createFloorPlanAgent({ version: () => version, allowed, interpret, apply: vi.fn() });
  const input = {
    text: '一家四口带父母偶尔来住，喜欢做饭请朋友聚餐，需要居家办公，想要个150平带院子的独栋',
    gateway: true,
  };
  const run = await agent.run(input);
  expect(run.state).toBe('ready');
  expect(run.assumptions).toEqual(['bedrooms', 'bathrooms']);
  expect(run.program).not.toHaveProperty('assumptions');
  expect(run.candidates).toHaveLength(2);
  interpret.mockResolvedValueOnce(p);
  expect((await agent.run(input)).state).toBe('failed');
  interpret.mockResolvedValueOnce({ ...p, areaM2: 150 });
  expect((await agent.run(input)).assumptions).toEqual(['bedrooms', 'bathrooms']);
  for (const [code, reason] of [
    ['provider-auth', '密钥无效'],
    ['not-configured', '未配置'],
    ['timeout', '超时'],
    ['rate-limited', '限流'],
    ['invalid-response', '格式无效'],
  ]) {
    interpret.mockRejectedValueOnce(Error(code));
    const failed = await agent.run(input);
    expect(failed).toMatchObject({ state: 'failed', gatewayFailed: true, candidates: [] });
    expect(failed.message).toContain(reason);
    expect((await agent.run({ text: '100平三室两卫' })).state).toBe('ready');
  }
  interpret.mockResolvedValueOnce({ ...p, assumptions: ['walls'] });
  expect((await agent.run(input)).state).toBe('failed');
});

it('selects relevant precedents, ranks preferredStrategy first and validates designReasoning', async () => {
  expect(precedentCorpus.length).toBeGreaterThanOrEqual(15);
  const detachedRefs = selectRelevantPrecedents('155平独栋带院子，多代同堂，居家办公', 4);
  expect(detachedRefs).toHaveLength(4);
  expect(detachedRefs.every((ref) => ref.category === 'detached')).toBe(true);
  const aptRefs = selectRelevantPrecedents('95平商品房三室，不要庭院，喜欢聚餐', 4);
  expect(aptRefs).toHaveLength(4);
  expect(aptRefs.some((ref) => ref.category === 'apartment')).toBe(true);

  const designReasoning = {
    summary: '双翼隔院组织多代与居办，公私明确分区。',
    circulationPlan: '归家由北玄关入餐厅；家务北厨直出餐桌；长辈与主卧分翼静区。',
    referencedPrecedents: ['二分宅 (Split House) · 双翼隔院分流', 'Villa Mairea · 围园起居'],
    roomBudgetsM2: { master: 20, living: 26, dining: 18, kitchen: 11, secondaryBedroom: 12, study: 11, bathroom: 5 },
  };
  const interpret = vi.fn(async () => ({
    buildingType: 'detached',
    areaM2: 155,
    bedrooms: 4,
    bathrooms: 2,
    traits: ['courtyard', 'frequent-hosting', 'work-from-home'],
    assumptions: ['bedrooms', 'bathrooms'],
    preferredStrategy: 'detached-u-courtyard',
    designReasoning,
  }));
  const agent = createFloorPlanAgent({ version: () => version, allowed, interpret, apply: vi.fn() });
  const run = await agent.run({ text: '155平带院独栋，喜欢聚餐做饭居家办公', gateway: true });
  expect(run.state).toBe('ready');
  expect(run.program?.designReasoning).toEqual(designReasoning);
  expect(run.candidates[0].archetype.id).toBe('detached-u-courtyard');
  expect(
    validateResidentialProgram({
      ...p,
      preferredStrategy: 'bad-id' as ResidentialProgram['preferredStrategy'],
    }).ok,
  ).toBe(false);
  expect(
    validateResidentialProgram({
      ...p,
      designReasoning: { ...designReasoning, roomBudgetsM2: { master: 80 } },
    }).ok,
  ).toBe(false);
});

it('parses rectangular footprint dimensions, preserves shape through gateway and enforces master closet privacy', async () => {
  const prompt = '两个卧室，一个主卧一个次卧，不要客卧，100平方米，10m*10m的矩形户型';
  const parsed = parseResidentialProgram(prompt);
  expect(parsed.areaM2).toBe(100);
  expect(parsed.bedrooms).toBe(2);
  expect(parsed.planShape).toBe('rectangular');
  expect(parsed.footprintM).toEqual({ widthM: 10, depthM: 10 });

  // Gateway response omitting explicit shape/footprint still inherits user-stated shape & footprint.
  const interpret = vi.fn(async () => ({
    buildingType: 'apartment',
    areaM2: 100,
    bedrooms: 2,
    bathrooms: 1,
    traits: [],
    assumptions: ['buildingType', 'bathrooms'],
    preferredStrategy: 'apt-balanced-through',
    designReasoning: {
      spatialSimulation: [
        '参考 Trübbach 与 JustK 的方正紧凑组织，在 10m×10m 矩形轮廓内零缺角布置公私两带。',
        '门厅-餐区-客厅开放连通靠家具分区，主卧衣帽间只朝主卧内开，不面向走廊。',
      ],
      summary: '10m×10m 规整方正两居，公区连续开放，静区独立走廊分流。',
      circulationPlan: '北门厅直入客餐厅；北厨紧邻玄关与餐区；静区走廊经无门哑口分流主卧、次卧与客卫。',
      referencedPrecedents: ['Trübbach · 方正房间减少余角', 'JustK · 紧凑餐厨与收纳核心'],
      roomBudgetsM2: { master: 18, living: 24, dining: 14, kitchen: 9, secondaryBedroom: 13, bathroom: 5 },
    },
  }));
  const agent = createFloorPlanAgent({ version: () => version, allowed, interpret, apply: vi.fn() });
  const run = await agent.run({ text: prompt, gateway: true });
  expect(run.state).toBe('ready');
  expect(run.program?.planShape).toBe('rectangular');
  expect(run.program?.footprintM).toEqual({ widthM: 10, depthM: 10 });
  expect(run.program?.designReasoning?.spatialSimulation).toHaveLength(2);
  expect(run.candidates.length).toBeGreaterThanOrEqual(2);
  expect(new Set(run.candidates.map(q=>q.plan.id)).size).toBe(run.candidates.length);
  for(const q of run.candidates) {
    expect(q.metrics.netAreaM2).toBeLessThan(100);
    expect(q.plan.walls.every(w=>w.axis.every(([x,y])=>x<=9900 && y<=9900))).toBe(true);
  }
  const c = run.candidates[0];
  const xs = c.plan.walls.flatMap((w) => w.axis.map(([x]) => x));
  const ys = c.plan.walls.flatMap((w) => w.axis.map(([, y]) => y));
  const footprintM2 = ((Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))) / 1e6;
  expect(c.metrics.grossAreaM2).toBeCloseTo(footprintM2, 4);
  const closet = c.metrics.rooms.find((r) => r.role === 'utility');
  if (closet) {
    const conns = c.plan.connections.filter((v) => v.rooms.includes(closet.id));
    expect(conns).toHaveLength(1);
    expect(conns[0].rooms).toContain('A');
  }
  expect(checkProgramFeasibility({ ...p, planShape: 'rectangular', traits: ['courtyard'] }).suggestions.length).toBeGreaterThan(0);
});

it('parses narrow-deep 6m×15m entry-facade orientation, infers area, supports wall dragging and furnishes without collisions', () => {
  const p1 = parseResidentialProgram('两个卧室，6m*15m的长方形户型，入户从6m面宽入');
  expect(p1.areaM2).toBe(90);
  expect(p1.bedrooms).toBe(2);
  expect(p1.planShape).toBe('rectangular');
  expect(p1.footprintM).toEqual({ widthM: 6, depthM: 15 });

  // Reversed dimension order still orients entry facade to widthM = 6!
  const p2 = parseResidentialProgram('两个卧室，15m*6m的长方形户型，入户从6m面宽入');
  expect(p2.areaM2).toBe(90);
  expect(p2.footprintM).toEqual({ widthM: 6, depthM: 15 });

  const seed = archetypes.find((a) => a.id === 'detached-compact-villa')!;
  const c = generatePlan(seed, {
    buildingType: 'detached',
    areaM2: 90,
    bedrooms: 2,
    bathrooms: 1,
    planShape: 'rectangular',
    footprintM: { widthM: 6, depthM: 15 },
    traits: [],
  });
  // Every interior partition wall remains draggable with valid net topology.
  for (const w of c.plan.walls.filter((v) => v.thickness === 120)) {
    const moved =
      dragSharedWall(c.plan, w.id, [50, 50], 'moved') ?? dragSharedWall(c.plan, w.id, [-50, -50], 'moved');
    expect(moved, w.id).toBeDefined();
    expect(validateNetFloorPlan(moved!).ok).toBe(true);
  }
  // Full-house collision-free editable furniture populates living, dining, master, secondary and closet!
  const draft = generatedDraft(openFixture(fixtures[0]).draft, c, 'narrow-deep');
  expect(draft.scene).toBeDefined();
  expect(validScene(draft.scene!)).toBe(true);
  const assets = draft.scene!.items.map((i) => i.asset);
  expect(assets.some((a) => a.startsWith('sofa'))).toBe(true);
  expect(assets.some((a) => a.startsWith('table'))).toBe(true);
  expect(assets.filter((a) => a.startsWith('bed')).length).toBeGreaterThanOrEqual(2);
  const doorSwings = swings(draft.plan, draft.details!);
  for (const item of draft.scene!.items) {
    const fp = footprint(item).outer;
    for (const sw of doorSwings) expect(separation(fp, sw)).toBeGreaterThanOrEqual(20);
  }
});

it('keeps four entry sides independent of frontage hints and guards the model topology', async () => {
  for (const [entryFacade, phrases] of [
    ['south',['南向入户','从南边进','南入户']],
    ['north',['北向入户','从北进']],
    ['east',['东向入户','东面宽入','从东进']],
    ['west',['西向入户','西侧入户','从西进']],
  ] as const) for (const phrase of phrases) {
    expect(parseResidentialProgram('15m*6m 入户从6m面宽入 '+phrase)).toMatchObject({
      entryFacade,areaM2:90,footprintM:{widthM:6,depthM:15},
    });
  }
  const program = {...p,bedrooms:2,entryFacade:'west' as const};
  const graph = synthesizeProgramTopology(program);
  const apply = vi.fn();
  const interpret = vi.fn(async ():Promise<unknown> => ({...program,topologyGraph:graph}));
  const agent = createFloorPlanAgent({version:()=>version,allowed,interpret,apply});
  const input = {text:'100平独栋两卧两卫 从西进',gateway:true};
  const ready = await agent.run(input);
  expect(ready.program?.topologyGraph).toEqual(graph);
  expect(ready.candidates[0].topologyGraph?.entryFacade).toBe('west');
  expect(validateResidentialProgram({...program,entryFacade:'roof'}).ok).toBe(false);
  for (const patch of [
    {walls:[]}, {tool:'L4-apply'}, {edges:[{from:'A',to:'A',kind:'door'}]},
    {nodes:graph.nodes.map(n=>({...n,x:5}))}, {nodes:graph.nodes.map(n=>({...n,role:'command'}))},
    {nodes:graph.nodes.filter(n=>n.id!=='ST')}, {edges:graph.edges.filter(e=>e.kind!=='entry')},
  ]) {
    const raw = {...program,topologyGraph:{...graph,...patch}};
    expect(validateResidentialProgram(raw).ok).toBe(false);
    interpret.mockResolvedValueOnce(raw);
    const fallback = await agent.run(input);
    expect(fallback.state).toBe('ready');
    expect(fallback.diagnostics).toHaveLength(1);
    expect(fallback.program?.topologyGraph).toEqual(graph);
    expect(fallback.candidates[0].topologyAudit?.ok).toBe(true);
  }
  expect(apply).not.toHaveBeenCalled();
});
