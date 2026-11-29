import { describe, expect, it } from 'vitest';
import { isCurrentResponse, validateFrame, validateGeometryInput, validateLayoutParameters, validatePolygon, validateTileSpec } from '@tessora/contracts';
import type { Polygon, Ring } from '@tessora/contracts';
import { fixtures } from '@tessora/fixtures';
import { inspectFixtureStub } from '../../apps/web/src/fixture-stub';

function ringArea(points: Ring) {
  return Math.abs(points.reduce((sum, [x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length];
    return sum + x * nextY - y * nextX;
  }, 0)) / 2;
}
function area(polygon: Polygon) {
  return ringArea(polygon.outer) - polygon.holes.reduce((sum, hole) => sum + ringArea(hole), 0);
}

describe('contracts', () => {
  const layout = fixtures[0].layout;
  it('distinguishes zero from missing and invalid joint values', () => {
    expect(validateLayoutParameters({ ...layout, jointMm: 0 }).ok).toBe(true);
    const { jointMm: _, ...missing } = layout;
    expect(validateLayoutParameters(missing)).toMatchObject({ issues: [{ code: 'missing', path: 'jointMm' }] });
    expect(validateLayoutParameters({ ...layout, jointMm: -1 })).toMatchObject({ issues: [{ code: 'invalid' }] });
  });
  it('rejects malformed rings and nonfinite dimensions', () => {
    expect(validatePolygon({ outer: [[0, 0], [1, Infinity], [0, 1]], holes: [] }).ok).toBe(false);
    expect(validatePolygon({ outer: [[0, 0], [1, 0], [0, 0]], holes: [] }).ok).toBe(false);
    expect(validateTileSpec({ ...fixtures[0].tile, widthMm: NaN }).ok).toBe(false);
  });
  it('accepts a multipolygon with a hole and requires all domain provenance', () => {
    const [rect] = fixtures[0].input.plan.rooms;
    const hole = fixtures[3].input.plan.elements[0].footprint.outer;
    const domain = {
      planId: 'plan', spaceRevision: 's1', designRevision: 'd1', zoneId: 'zone', policyId: 'policy',
      surface: [{ ...rect.boundary, holes: [hole] }, { ...rect.boundary, outer: rect.boundary.outer.map(([x, y]) => [x + 5000, y]) }],
    };
    const payload = { domain, layout, tile: fixtures[0].tile };
    expect(validateGeometryInput(payload).ok).toBe(true);
    expect(validateGeometryInput({ ...payload, domain: { ...domain, designRevision: '' } }))
      .toMatchObject({ issues: [{ path: 'domain.designRevision', code: 'invalid' }] });
  });
  it('rejects stale responses in every identity dimension', () => {
    const version = { requestId: 'r1', snapshotId: 'ss1', spaceRevision: 's1', designRevision: 'd1' };
    expect(isCurrentResponse(version, { ...version })).toBe(true);
    for (const key of Object.keys(version)) expect(isCurrentResponse(version, { ...version, [key]: 'other' })).toBe(false);
  });
});

describe('shared fixtures', () => {
  it('has unique standard IDs', () => {
    expect([...new Set(fixtures.map(fixture => fixture.id))]).toEqual(['F01', 'F02', 'F03', 'F04', 'F05', 'F06']);
  });
  it.each(fixtures)('$id verifies frame, inputs, analytic area and topology references', fixture => {
    const { plan, zone } = fixture.input;
    expect(validateFrame(plan.frame).ok).toBe(true);
    expect(validateLayoutParameters(fixture.layout).ok).toBe(true);
    expect(validateTileSpec(fixture.tile).ok).toBe(true);
    const shapes = [...plan.rooms.map(room => room.boundary), ...plan.elements.map(element => element.footprint),
      ...plan.connections.map(connection => connection.threshold)];
    expect(shapes.every(shape => validatePolygon(shape).ok)).toBe(true);
    expect(plan.rooms.reduce((sum, room) => sum + area(room.boundary), 0)).toBe(fixture.expected.roomAreaMm2);
    expect(plan.elements.reduce((sum, element) => sum + area(element.footprint), 0)).toBe(fixture.expected.exclusionAreaMm2);
    expect(plan.connections.reduce((sum, connection) => sum + area(connection.threshold), 0)).toBe(fixture.expected.thresholdAreaMm2);
    const roomIds = plan.rooms.map(room => room.id);
    const tiles = [fixture.tile, ...(fixture.additionalTiles ?? [])];
    for (const assignedZone of fixture.zones ?? [zone]) {
      expect(assignedZone.roomIds.every(id => roomIds.includes(id))).toBe(true);
      expect(tiles.some(tile => tile.id === assignedZone.tileId && validateTileSpec(tile).ok)).toBe(true);
    }
    for (const connection of plan.connections) {
      const opening = plan.openings.find(opening => opening.id === connection.openingId);
      expect(opening).toBeDefined();
      expect(connection.rooms.every(id => id === null || roomIds.includes(id))).toBe(true);
      const wall = plan.walls.find(wall => wall.id === opening?.wallId);
      expect(wall).toBeDefined();
      if (!wall || !opening) throw new Error('Fixture connection lacks host geometry.');
      const [start, end] = opening.spanMm;
      const [a, b] = wall.axis;
      expect(start).toBeGreaterThanOrEqual(0);
      expect(end).toBeLessThanOrEqual(Math.hypot(b[0] - a[0], b[1] - a[1]));
      expect(area(connection.threshold)).toBe((end - start) * wall.thickness);
    }
  });
});

describe('Workbench contract integration', () => {
  const plan = fixtures[4].input.plan;
  const version = { requestId: 'test', snapshotId: 'F05', spaceRevision: plan.revision, designRevision: 'd1' };
  it('passes shared F05 data to the explicit test stub', () => {
    const response = inspectFixtureStub({ version, input: plan });
    expect(isCurrentResponse(version, response.version)).toBe(true);
    expect(response.result).toEqual({ ok: true, value: { rooms: 2, connections: 1 } });
  });
  it('returns a structured issue for an invalid fixture payload', () => {
    const invalid = { ...plan, frame: { ...plan.frame, origin: [0, Infinity] as const } };
    expect(inspectFixtureStub({ version, input: invalid }).result)
      .toMatchObject({ ok: false, kind: 'invalid', issues: [{ path: 'origin' }] });
  });
});
