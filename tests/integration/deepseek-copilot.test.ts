import { expect, it, vi } from 'vitest';
import { createCopilotController } from '@tessora/ai';
import type { CopilotCandidate, CopilotContext } from '@tessora/ai';

const context: CopilotContext = {
  projectId: 'private-project', spaceRevision: 'space-1', designRevision: 'design-1', zoneId: 'zone-1',
  tile: { id: 'tile', widthMm: 600, heightMm: 300 },
  layout: { angleDegrees: 0, offsetMm: [0, 0], jointMm: 3 },
  locks: { material: true },
};
const decision = {
  status: 'ready', strategy: 'visual', goals: ['edge'], angleDegrees: 37,
  maxStockCount: 20, minFullTileCoverage: null, minEdgeWidthMm: 60,
};

function candidate(id: string, count: number, edge: number, angleDegrees = 37): CopilotCandidate {
  return {
    id, version: { spaceRevision: 'space-1', designRevision: 'design-1' },
    metrics: { 'material-count': count, edge },
    parameters: { tileId: 'tile', widthMm: 600, heightMm: 300, angleDegrees },
    evidenceIds: ['layout:' + id],
  };
}

it('filters local evidence and requires preview plus one explicit confirmation', async () => {
  const interpret = vi.fn(async () => decision);
  const apply = vi.fn(async () => {});
  const controller = createCopilotController({
    getContext: () => context,
    requirePreview: true,
    interpret,
    apply,
    search: async () => [
      candidate('valid', 20, 60), candidate('over-budget', 21, 70),
      candidate('narrow', 19, 59), candidate('wrong-direction', 19, 60, 38),
    ],
  });
  const run = await controller.run({ text: '最多20块，最窄切片至少60 mm，铺贴37度', maxIterations: 1 });
  expect(interpret.mock.calls[0]).toHaveLength(3);
  expect(interpret).toHaveBeenCalledWith(expect.any(String), null, expect.objectContaining({ aborted: false }));
  expect(run.mode).toBe('deepseek');
  expect(run.candidates.map(row => row.id)).toEqual(['valid']);
  const confirmation = { proposalId: run.proposalId!, candidateId: 'valid', confirmed: true };
  expect((await controller.confirm(confirmation)).ok).toBe(false);
  expect(controller.preview(confirmation.proposalId, 'valid')).toBe(true);
  expect((await controller.confirm({ ...confirmation, confirmed: false })).ok).toBe(false);
  expect((await controller.confirm(confirmation)).ok).toBe(true);
  expect((await controller.confirm(confirmation)).ok).toBe(false);
  expect(apply).toHaveBeenCalledTimes(1);
});

it('rejects unauthorized model fields and direction conflicts before tool execution', async () => {
  const search = vi.fn(async () => []);
  const interpret = vi.fn(async (): Promise<unknown> => ({ ...decision, apply: true }));
  const controller = createCopilotController({
    getContext: () => ({ ...context, locks: { material: true, direction: 0 } }),
    interpret, search, apply: async () => {},
  });
  expect((await controller.run({ text: '调整角度' })).state).toBe('failed');
  interpret.mockResolvedValueOnce(decision);
  expect((await controller.run({ text: '调整角度' })).question).toContain('冲突');
  interpret.mockResolvedValueOnce({ status: 'clarification', reason: 'missing-limit' });
  expect((await controller.run({ text: '控制材料' })).state).toBe('clarification');
  expect(search).not.toHaveBeenCalled();
});

it('discards responses when the project changes while the model is running', async () => {
  let version = context;
  let respond!: (value: unknown) => void;
  const pending = new Promise(resolve => { respond = resolve; });
  const search = vi.fn(async () => []);
  const controller = createCopilotController({
    getContext: () => version,
    interpret: async () => pending,
    search, apply: async () => {},
  });
  const run = controller.run({ text: '减少原砖' });
  version = { ...context, designRevision: 'design-2' };
  respond(decision);
  expect((await run).state).toBe('cancelled');
  expect(search).not.toHaveBeenCalled();
});

it('ranks full doorway coverage first and keeps a verified partial alternative', async () => {
  let current = context;
  const interpret = vi.fn(async () => ({
    ...decision, goals: ['full-tile'], angleDegrees: null, maxStockCount: null,
    minEdgeWidthMm: null, minFullTileCoverage: 1,
  }));
  const search = vi.fn(async () => [
    { ...candidate('wrong', 10, 70), metrics: { 'full-tile': 1, 'doorway-full-tile': 1 } },
    { ...candidate('correct', 12, 70), metrics: { 'full-tile': 0.6, 'doorway-full-tile': 2 } },
  ]);
  const controller = createCopilotController({
    getContext: () => current, interpret, search, apply: async () => {},
  });
  const text = '在门口，希望是一块整砖';
  expect((await controller.run({ text })).state).toBe('clarification');
  expect(interpret).not.toHaveBeenCalled();

  current = { ...context, doorwayCount: 2 };
  const result = await controller.run({ text: '门口希望留一块完整的瓷砖', maxIterations: 1 });
  expect(result.intent?.scopeId).toBe(context.zoneId);
  expect(result.intent?.constraints).toContainEqual({
    field: 'doorway-full-tile', kind: 'preference', value: 2,
  });
  expect(result.intent?.constraints.some(constraint => constraint.field === 'full-tile')).toBe(false);
  expect(result.candidates.map(item => item.id)).toEqual(['correct', 'wrong']);
  const ambiguous = '门口想调整一下';
  const clarification = await controller.run({ text: ambiguous });
  expect(clarification.confirmDoorway).toBe(true);
  expect(clarification.audit.every(event => event.tool !== 'design.optimize')).toBe(true);
  expect((await controller.run({ text: ambiguous, confirmDoorway: true, maxIterations: 1 })).state).toBe('ready');
});
