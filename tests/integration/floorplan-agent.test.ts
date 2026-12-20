import { expect, it, vi } from 'vitest';
import { createFloorPlanAgent, createFloorPlanTools, validateResidentialProgram } from '@tessora/ai';
import type { ResidentialProgram, ToolPermission } from '@tessora/contracts';
import { archetypes, checkProgramFeasibility, decomposeResidentialProgram, expandAndSynthesizePlans,
  generatePlan, generatePlanCandidates, matchDesignAxioms, parseResidentialProgram } from '@tessora/floorplan-gen';
import { fixtures } from '@tessora/fixtures';
import { validateNetFloorPlan, deriveRoomBoundary } from '@tessora/spatial';
import { dragSharedWall, generatedDraft } from '../../apps/web/src/floorplan-edit';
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

it('decomposes every requirement, matches the eight axioms and synthesizes reproducible evidence', () => {
  for (const word of ['别墅', '自建房', '独栋', '庭院', '花园', '院子'])
    expect(parseResidentialProgram(word).buildingType).toBe('detached');
  for (const word of ['平层', '公寓', '板楼', '商品房'])
    expect(parseResidentialProgram(word).buildingType).toBe('apartment');
  const d = decomposeResidentialProgram('180㎡独栋四室三卫，花园，多代同堂，开放餐厨，适老，居家办公，常有访客，视线画廊');
  expect(d.requirements).toHaveLength(11);
  const match = matchDesignAxioms(d);
  expect(match.axioms).toHaveLength(8);
  for (const { key } of d.requirements) expect(match.axioms.some((a) => a.requirements.includes(key))).toBe(true);
  expect(match.axioms.find((a) => a.id === 'AX-6')?.level).toBe('hard');
  const candidates = expandAndSynthesizePlans(match);
  expect(candidates).toHaveLength(3);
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
  for (const [buildingType, areaM2] of [['apartment', 50], ['detached', 260]] as const) {
    const input = { ...p, buildingType, areaM2, bedrooms: 1, bathrooms: 1, traits: ['heavy-cooking'] as const };
    expect(validateResidentialProgram(input).ok).toBe(true);
    const [proposal] = generatePlanCandidates(input);
    expect(proposal.plan.rooms.some((r) => r.id === 'K')).toBe(true);
    expect(proposal.archetype.buildingType).toBe(buildingType);
  }
  for (const patch of [{ areaM2: 49 }, { areaM2: 261 }, { bedrooms: 5 }, { bathrooms: 4 }])
    expect(validateResidentialProgram({ ...p, ...patch }).ok).toBe(false);
});

it('drags shared walls on each courtyard topology without losing connections or creating rooms', () => {
  for (const a of archetypes.filter((a) => a.voidCells.length)) {
    const { plan } = generatePlan(a, { ...p, areaM2: 155, traits: ['open-kitchen'] });
    for (const w of plan.walls.filter((w) => w.thickness === 120)) {
      const moved = dragSharedWall(plan, w.id, [50, 50], 'moved') ?? dragSharedWall(plan, w.id, [-50, -50], 'moved');
      expect(moved, a.id + w.id).toBeDefined();
      expect(validateNetFloorPlan(moved!).ok).toBe(true);
      expect(moved!.connections.map((v) => v.rooms)).toEqual(plan.connections.map((v) => v.rooms));
      expect(moved!.rooms).toHaveLength(plan.rooms.length);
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
  expect((await agent.run({ program: { ...p, areaM2: 55, bedrooms: 4, bathrooms: 3, buildingType: 'apartment' } })).state)
    .toBe('clarification');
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
  expect(applied.zones![0].roomIds).toHaveLength(c.plan.rooms.length);
  const file = { version: 4, mechanismVersion: 1, fixtureId: 'custom', draft: applied, calibrateDistanceMm: 4000 };
  expect(parseProjectFile(JSON.parse(JSON.stringify(file))).draft.plan).toEqual(applied.plan);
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
