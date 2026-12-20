import { expect, it, vi } from 'vitest';
import { createFloorPlanAgent, createFloorPlanTools, validateResidentialProgram } from '@tessora/ai';
import type { ResidentialProgram, ToolPermission } from '@tessora/contracts';
import { checkProgramFeasibility, generatePlanCandidates, parseResidentialProgram } from '@tessora/floorplan-gen';
import { fixtures } from '@tessora/fixtures';
import { validateNetFloorPlan, deriveRoomBoundary } from '@tessora/spatial';
import { dragSharedWall, generatedDraft } from '../../apps/web/src/floorplan-edit';
import { openFixture, workspaceReducer, workspaceVersion } from '../../apps/web/src/workspace';
import { parseProjectFile } from '../../apps/web/src/project-file';

const p: ResidentialProgram = { areaM2: 100, bedrooms: 3, bathrooms: 2, traits: [] };
const version = workspaceVersion(openFixture(fixtures[0]), 'request');
const allowed = () => new Set<ToolPermission>(['L1-read', 'L2-analyze', 'L3-propose']);

it('parses Chinese and English, rejects unsupported counts, area, incompatible traits and model geometry', () => {
  expect(parseResidentialProgram('100平三室两卫')).toEqual(p);
  expect(parseResidentialProgram('一百平方米，三室二卫，不要开放厨房')).toEqual(p);
  expect(parseResidentialProgram('Swiss 98 m² two bedrooms one bathroom, home office')).toEqual({
    areaM2: 98,
    bedrooms: 2,
    bathrooms: 1,
    family: 'CH',
    traits: ['work-from-home'],
  });
  for (const patch of [
    { areaM2: NaN },
    { bedrooms: 1.5 },
    { family: 'US' },
    { traits: ['ignore'] },
    { walls: [] },
    { traits: ['open-kitchen', 'open-kitchen'] },
  ])
    expect(validateResidentialProgram({ ...p, ...patch }).ok).toBe(false);
  for (const patch of [
    { areaM2: 79 },
    { bedrooms: 4 },
    { bathrooms: 3 },
    { areaM2: 120, family: 'DE' },
    { traits: ['open-kitchen', 'heavy-cooking'] },
  ] as const) {
    expect(checkProgramFeasibility({ ...p, ...patch }).suggestions.length).toBeGreaterThan(0);
    expect(generatePlanCandidates({ ...p, ...patch })).toEqual([]);
  }
});

it('selects distinct families before duplicates and rewrites the kitchen partition', () => {
  for (const areaM2 of [80, 125]) {
    const variants = generatePlanCandidates({ ...p, areaM2 });
    expect(variants).toHaveLength(2);
    expect(variants[0].plan.id).not.toBe(variants[1].plan.id);
    expect(variants[0].plan.connections[0].threshold).not.toEqual(variants[1].plan.connections[0].threshold);
  }
  const plain = generatePlanCandidates(p);
  expect(plain.map((c) => c.archetype.family)).toEqual(['CN', 'CH', 'DE']);
  const adapted = generatePlanCandidates({ ...p, traits: ['open-kitchen', 'elderly-accessible'] });
  expect(adapted.map((c) => c.archetype.id)).toEqual([
    'cn-ldk-wide',
    'ch-durchwohnen-enfilade',
    'de-din-work-live',
  ]);
  for (const c of adapted) {
    expect(c.plan.rooms.some((r) => r.id === 'K')).toBe(false);
    expect(c.plan.openings.every((o) => o.spanMm[1] - o.spanMm[0] >= 1000)).toBe(true);
  }
  expect(generatePlanCandidates({ ...p, family: 'CH' }).map((c) => c.archetype.family)).toEqual(['CH', 'CH']);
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
  expect((await agent.run({ program: { ...p, areaM2: 250 } })).state).toBe('clarification');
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
