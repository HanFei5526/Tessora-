import { describe, expect, it } from 'vitest';
import type { GeometryAdapter } from '@tessora/geometry-adapter';
import { createNetSpatialEngine } from '@tessora/spatial';
import { createStraightCoverageEngine } from '@tessora/geometry';
import { fixtures } from '@tessora/fixtures';

const unavailableAdapter: GeometryAdapter = {
  boolean() { throw new Error('Unexpected adapter call.'); },
  offset() { throw new Error('Unexpected adapter call.'); },
};

describe('net-room acceptance and dispatch', () => {
  const spatial = createNetSpatialEngine(unavailableAdapter);
  it.each(fixtures)('validates the structure of $id', ({ input }) => {
    expect(spatial.validatePlan(input.plan).ok).toBe(true);
  });
  it('reports unknown rooms without attempting geometry', async () => {
    const { input } = fixtures[0];
    expect(await spatial.buildDomain({ ...input, zone: { ...input.zone, roomIds: ['missing'] } }))
      .toMatchObject({ ok: false, kind: 'invalid', issues: [{ code: 'unknown-room' }] });
  });
  it('rejects a continuous zone at the single net-room boundary', async () => {
    const { input } = fixtures[4];
    expect(await spatial.buildDomain({ ...input, zone: { ...input.zone, mode: 'continuous' } }))
      .toMatchObject({ ok: false, kind: 'unsupported' });
  });
  it('reports unsupported nonzero tile orientation without attempting geometry', async () => {
    const { tile, input, layout } = fixtures[0];
    const coverage = createStraightCoverageEngine(unavailableAdapter);
    expect(await coverage.calculateCoverage({
      tile, layout: { ...layout, angleDegrees: 30 },
      domain: { planId: input.plan.id, spaceRevision: input.plan.revision, designRevision: input.designRevision,
        zoneId: input.zone.id, policyId: input.policyId, surface: [input.plan.rooms[0].boundary] },
    })).toMatchObject({ ok: false, kind: 'unsupported', issues: [{ code: 'coverage-angle' }] });
  });
});
