import { expect, it } from 'vitest';
import { createSpikeAdapter, spikePolicy } from '@tessora/geometry-adapter/experimental';
import { createStraightCoverageEngine } from '@tessora/geometry';
import { doorwaySeedOffsets, evaluateLayout, metricIds, searchZone } from '@tessora/design';
import { createSpatialEngine, doorwayFloorTargets, pointInPolygon, rectangle } from '@tessora/spatial';
import type { DesignSnapshot, EngineResult, GeometryInput, LayoutResult } from '@tessora/contracts';
import { fixtures } from '@tessora/fixtures';

const fixture = fixtures[4];
const { plan, zone: originalZone } = fixture.input;
const value = <T>(result: EngineResult<T>): T => {
  if (!result.ok) throw Error(JSON.stringify(result.issues));
  return result.value;
};

it('resolves both sides of a real modeled opening, scoped to the selected rooms', () => {
  const sides = doorwayFloorTargets(plan, originalZone);
  expect(sides).toHaveLength(2);
  expect(new Set(sides.map(side => side.roomId))).toEqual(new Set(originalZone.roomIds));
  expect(sides[0].openingId).toBe(sides[1].openingId);
  expect(sides[0].inward[0]).toBe(-sides[1].inward[0]);
  expect(doorwayFloorTargets(plan, { ...originalZone, roomIds: [sides[0].roomId] })).toEqual([sides[0]]);
  expect(doorwayFloorTargets({ ...plan, openings: [] }, originalZone)).toEqual([]);
});

it('finds matching doorway grid phases and rejects cuts and excluded doorway floor', async () => {
  const adapter = await createSpikeAdapter();
  const spatial = createSpatialEngine(adapter);
  const engine = createStraightCoverageEngine(adapter);
  async function calculate(input: GeometryInput): Promise<EngineResult<LayoutResult>> {
    const coverage = await engine.calculateCoverage(input);
    return coverage.ok ? { ok: true, value: { ...coverage.value, joints: [] } } : coverage;
  }
  const zone = { ...originalZone, roomIds: [originalZone.roomIds[0]] };
  const [doorway] = doorwayFloorTargets(plan, zone);
  const request = { plan, zone, designRevision: 'doorway-1', policyId: spikePolicy };
  const domain = value(await spatial.buildDomain(request));
  const snapshot: DesignSnapshot = {
    id: 'doorway', projectId: 'project', planId: plan.id, spaceRevision: plan.revision,
    designRevision: domain.designRevision, zones: [zone], intents: [],
  };
  const evaluation = {
    scope: { kind: 'zone' as const, id: zone.id }, areaToleranceMm2: 0.1,
    doorways: { targets: [doorway], contains: pointInPolygon },
  };
  const { tile, layout } = fixture;
  const [seed] = doorwaySeedOffsets(doorway.faceCenter, doorway.inward, tile, layout.angleDegrees);
  const cutLayout = { ...layout, offsetMm: [seed[0] + doorway.inward[0] * tile.widthMm / 2, seed[1]] as const };
  const measurement = async (targetDomain: typeof domain, parameters: typeof layout) => {
    const actual = value(await calculate({ domain: targetDomain, tile, layout: parameters }));
    return evaluateLayout(snapshot, actual, evaluation).find(row => row.metricId === metricIds.doorway);
  };
  expect((await measurement(domain, cutLayout))?.value).toEqual({ state: 'measured', value: 0 });

  const search = value(await searchZone({
    snapshot, geometry: { domain, tile, layout: cutLayout }, evaluation, objectiveSetId: 'test-doorway',
    objectives: [{ metricId: metricIds.doorway, direction: 'max' }],
    constraints: [{ metricId: metricIds.doorway, relation: 'at-least', unit: 'count', kind: 'hard', value: 1 }],
    seedOffsets: [seed], maxCandidates: 2,
  }, calculate));
  expect(search.frontier).toHaveLength(1);
  const metric = search.frontier[0].evaluations.find(row => row.metricId === metricIds.doorway);
  expect(metric?.value).toEqual({ state: 'measured', value: 1 });
  expect(metric?.evidence.map(ref => ref.kind)).toEqual(['opening', 'room', 'tile']);

  const [x, y] = doorway.floorPoint;
  const blocked = value(await spatial.buildDomain({
    ...request, plan: { ...plan, elements: [{ id: 'column', role: 'confirmed-exclusion', footprint: rectangle([x - 10, y - 10], 20, 20) }] },
  }));
  expect((await measurement(blocked, { ...layout, offsetMm: seed }))?.value.state).toBe('not-applicable');
});
