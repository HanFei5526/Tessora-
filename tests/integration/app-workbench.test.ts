import { describe, expect, it } from 'vitest';
import { fixtures } from '@tessora/fixtures';
import { polygonPath, previewBox, toSvgPoint } from '../../apps/web/src/plan-preview';
import { editVertex, openFixture, runFixturePreview, workspaceReducer, workspaceVersion } from '../../apps/web/src/workspace';

describe('plan preview coordinates', () => {
  it('preserves lengths and maps world north to SVG up', () => {
    expect(toSvgPoint([125, 50])).toEqual([125, -50]);
    expect(toSvgPoint([-125, -50])).toEqual([-125, 50]);
    expect(previewBox(fixtures[0].input.plan.rooms.map(room => room.boundary))).toBe('-320 -3320 4640 3640');
  });

  it('emits distinct closed paths for a shell and its hole', () => {
    expect(polygonPath({
      outer: [[0, 0], [10, 0], [0, 10]],
      holes: [[[1, 1], [2, 1], [1, 2]]],
    })).toBe('M 0 0 L 10 0 L 0 -10 Z M 1 -1 L 2 -1 L 1 -2 Z');
  });
});

describe('APP-001 fixture workspace', () => {
  it('applies a vertex revision without changing the fixture and supports undo and redo', () => {
    const initial = openFixture(fixtures[1]);
    const room = initial.draft.plan.rooms[0];
    const change = editVertex(initial.draft, room.id, 0, [-25, -10], 'revision-1');
    if (!change.ok) throw Error('Expected a valid draft vertex.');
    const updated = workspaceReducer(initial, { type: 'edit', draft: change.value });
    expect(updated.draft.plan.revision).toBe('revision-1');
    expect(updated.draft.plan.rooms[0].boundary.outer[0]).toEqual([-25, -10]);
    expect(room.boundary.outer[0]).toEqual([0, 0]);
    const undone = workspaceReducer(updated, { type: 'undo' });
    expect(undone.draft).toBe(initial.draft);
    const redone = workspaceReducer(undone, { type: 'redo' });
    expect(redone.draft).toBe(updated.draft);
    expect(redone.revision).toBeGreaterThan(updated.revision);
    expect(workspaceReducer(undone, { type: 'edit', draft: change.value }).future).toEqual([]);
  });

  it('rejects a missing or duplicate vertex', () => {
    const { draft } = openFixture(fixtures[0]);
    const room = draft.plan.rooms[0];
    expect(editVertex(draft, room.id, -1, [1, 2], 'r').ok).toBe(false);
    expect(editVertex(draft, room.id, 0, room.boundary.outer[1], 'r').ok).toBe(false);
  });

  it('drops stale calculation responses after edits and after a newer request', async () => {
    const state = openFixture(fixtures[4]);
    const first = workspaceVersion(state, 'request-1');
    const second = workspaceVersion(state, 'request-2');
    const active = workspaceReducer(workspaceReducer(state, { type: 'run', version: first }), { type: 'run', version: second });
    const stale = await runFixturePreview({ version: first, input: state.draft });
    expect(workspaceReducer(active, { type: 'response', response: stale })).toBe(active);
    const current = await runFixturePreview({ version: second, input: state.draft });
    const completed = workspaceReducer(active, { type: 'response', response: current });
    expect(completed.preview).toEqual({ state: 'ready', result: { ok: true, value: { rooms: 2, connections: 1 } } });
    const edited = workspaceReducer(active, { type: 'edit', draft: state.draft });
    expect(workspaceReducer(edited, { type: 'response', response: current })).toBe(edited);
    expect(workspaceReducer(edited, { type: 'run', version: second })).toBe(edited);
  });

  it('validates applied layout and tile inputs before invoking the stub', async () => {
    const state = openFixture(fixtures[0]);
    const output = await runFixturePreview({
      version: workspaceVersion(state, 'request'),
      input: { ...state.draft, tile: { ...state.draft.tile, widthMm: 0 }, layout: { ...state.draft.layout, jointMm: -1 } },
    });
    expect(output.result).toMatchObject({ ok: false, kind: 'invalid', issues: [{ path: 'widthMm' }, { path: 'jointMm' }] });
  });
});
