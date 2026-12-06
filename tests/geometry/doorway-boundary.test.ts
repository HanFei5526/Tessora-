import { beforeAll, expect, it } from 'vitest';
import { createSpikeAdapter, spikePolicy } from '@tessora/geometry-adapter/experimental';
import type { GeometryAdapter } from '@tessora/geometry-adapter';
import type { EngineResult, Polygon } from '@tessora/contracts';
import { fixtures } from '@tessora/fixtures';
import { createSpatialEngine, pointInPolygon, polygonArea } from '@tessora/spatial';
let adapter: GeometryAdapter;
beforeAll(async () => { adapter = await createSpikeAdapter(); });
const value = <T>(result: EngineResult<T>): T => {
  if (!result.ok) throw Error(JSON.stringify(result.issues));
  return result.value;
};
const area = (surface: readonly Polygon[]) => surface.reduce((sum, polygon) => sum + polygonArea(polygon), 0);

it('deducts an open-ended interior wall and preserves the opening through it', async () => {
  const fixture = fixtures[0].input;
  const plan = {
    ...fixture.plan,
    walls: [{ id: 'partial', axis: [[1000, 1500], [3000, 1500]] as const, thickness: 200 }],
    openings: [{ id: 'gap', wallId: 'partial', spanMm: [800, 1200] as const }],
  };
  const domain = value(await createSpatialEngine(adapter).buildDomain({ ...fixture, plan, policyId: spikePolicy }));
  expect(area(domain.surface)).toBe(12000000 - (2200 - 400) * 200);
  expect(domain.surface.some(polygon => pointInPolygon([1400, 1500], polygon))).toBe(false);
  expect(domain.surface.some(polygon => pointInPolygon([1950, 1500], polygon))).toBe(true);
});

it('keeps column references in the floor plan and excludes only confirmed footprints', async () => {
  const fixture = fixtures[3].input;
  const [column] = fixture.plan.elements;
  const engine = createSpatialEngine(adapter);
  const request = { ...fixture, policyId: spikePolicy };
  const exclusion = value(await engine.buildDomain(request));
  const reference = value(await engine.buildDomain({ ...request, plan: { ...fixture.plan, elements: [{ ...column, role: 'reference' }] } }));
  const legacy = value(await engine.buildDomain({ ...request, plan: { ...fixture.plan, elements: [{ ...column, kind: undefined }] } }));
  expect(area(reference.surface) - area(exclusion.surface)).toBe(360000);
  expect(area(legacy.surface)).toBe(area(exclusion.surface));
});

it('honors manually selected doorway floor for one room, trims it to the boundary and retains explicit exclusions', async () => {
  const fixture = fixtures[4].input;
  const connection = fixture.plan.connections[0];
  const roomId = connection.rooms[0];
  const boundary = connection.threshold;
  const engine = createSpatialEngine(adapter);
  const zone = {id:'manual-door', roomIds:[roomId], tileId:'tile', mode:'independent' as const};
  const original = value(await engine.buildDomain({...fixture, policyId:spikePolicy,zone}));
  const selected = value(await engine.buildDomain({...fixture, policyId:spikePolicy,zone:{...zone,boundary}}));
  expect(area(selected.surface)).toBeCloseTo(polygonArea(boundary),5);
  const overlap = value(adapter.boolean({policyId:spikePolicy,operation:'intersection',subject:original.surface,clip:[boundary]}));
  expect(area(overlap)).toBe(0);
  const blocked = await engine.buildDomain({...fixture,policyId:spikePolicy,zone:{...zone,boundary},
    plan:{...fixture.plan,elements:[...fixture.plan.elements,{id:'exclude-door',role:'confirmed-exclusion',footprint:boundary}]}});
  expect(blocked.ok).toBe(false);
  const xs = boundary.outer.map(p=>p[0]), ys=boundary.outer.map(p=>p[1]);
  const x0=Math.min(...xs), x1=Math.max(...xs), y0=Math.min(...ys), y1=Math.max(...ys);
  const half: Polygon = {outer:[[x0,y0],[(x0+x1)/2,y0],[(x0+x1)/2,y1],[x0,y1]],holes:[]};
  const partial = value(await engine.buildDomain({...fixture,policyId:spikePolicy,zone:{...zone,boundary:half}}));
  expect(area(partial.surface)).toBeCloseTo(polygonArea(boundary)/2,5);
});
