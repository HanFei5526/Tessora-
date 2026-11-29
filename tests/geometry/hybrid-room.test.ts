import { describe, expect, it, vi } from 'vitest';
import type { FloorPlan } from '@tessora/contracts';
import type { GeometryAdapter } from '@tessora/geometry-adapter';
import { createNetSpatialEngine, deriveRoomBoundary, updateRectangularRoom } from '@tessora/spatial';
import { fixtures } from '@tessora/fixtures';

const empty: FloorPlan = { ...fixtures[0].input.plan, rooms: [] };
const input = { id: 'room', origin: [0, 0] as const, width: 4200, height: 3200, thickness: 200,
  southOpening: { offset: 600, width: 900 } };

function requireValue<T>(result: { ok: true; value: T } | { ok: false }): T {
  if (!result.ok) throw new Error('Expected a valid model.');
  return result.value;
}

describe('rectangular hybrid modeling', () => {
  it('derives net faces and the actual clear doorway from wall centerlines', () => {
    const plan = requireValue(updateRectangularRoom(empty, input, 'walls-v1'));
    expect(plan.walls).toHaveLength(4);
    expect(plan.rooms[0].boundary.outer).toEqual([[100, 100], [4100, 100], [4100, 3100], [100, 3100]]);
    expect(plan.openings[0].spanMm).toEqual([600, 1500]);
    expect(plan.connections[0].threshold.outer).toEqual([[600, -100], [1500, -100], [1500, 100], [600, 100]]);
  });

  it('updates dimensions, doorway threshold, revision and net domain without duplicating entities', async () => {
    const first = requireValue(updateRectangularRoom(empty, input, 'walls-v1'));
    const next = requireValue(updateRectangularRoom(first, { ...input, thickness: 300 }, 'walls-v2'));
    expect(next.walls).toHaveLength(4);
    expect(next.openings).toHaveLength(1);
    expect(next.connections[0].threshold.outer[0]).toEqual([600, -150]);

    const boolean = vi.fn<GeometryAdapter['boolean']>(request => ({ ok: true, value: request.subject }));
    const engine = createNetSpatialEngine({ boolean, offset: () => { throw new Error('Unexpected offset'); } });
    const staleCache = { ...next, rooms: [{ ...next.rooms[0], boundary: first.rooms[0].boundary }] };
    const result = requireValue(await engine.buildDomain({
      plan: staleCache, zone: { ...fixtures[0].input.zone, roomIds: [input.id] }, designRevision: 'd1', policyId: 'test',
    }));
    expect(result.spaceRevision).toBe('walls-v2');
    expect(result.surface[0].outer).toEqual([[150, 150], [4050, 150], [4050, 3050], [150, 3050]]);
    expect(boolean).toHaveBeenCalledWith(expect.objectContaining({ subject: result.surface }));
  });

  it('keeps an independent net room beside a wall-derived room and removes prior wall authority on conversion', () => {
    const first = requireValue(updateRectangularRoom(empty, input, 'walls-v1'));
    const mixed = requireValue(updateRectangularRoom(first, { ...input, id: 'net', origin: [6000, 0], thickness: 0 }, 'mixed'));
    expect(mixed.rooms).toHaveLength(2);
    expect(mixed.rooms[1].boundary.outer[0]).toEqual([6000, 0]);
    const pure = requireValue(updateRectangularRoom(mixed, { ...input, thickness: 0 }, 'net'));
    expect(pure.rooms[0].wallBoundary).toBeUndefined();
    expect(pure.walls).toEqual([]);
    expect(pure.openings).toEqual([]);
    expect(pure.connections).toEqual([]);
  });

  it('rejects degenerate thickness, corner openings, and missing walls', () => {
    expect(updateRectangularRoom(empty, { ...input, thickness: 3200 }, 'bad').ok).toBe(false);
    expect(updateRectangularRoom(empty, { ...input, southOpening: { offset: 50, width: 900 } }, 'bad').ok).toBe(false);
    const plan = requireValue(updateRectangularRoom(empty, input, 'walls-v1'));
    expect(deriveRoomBoundary(plan.rooms[0], plan.walls.slice(1)).ok).toBe(false);
  });
});
