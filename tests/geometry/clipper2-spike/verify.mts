import { beforeAll, describe, expect, it } from 'vitest';
import { fixtures } from '@tessora/fixtures';
import type { EngineResult, GeometryInput, Polygon } from '@tessora/contracts';
import type { GeometryAdapter } from '@tessora/geometry-adapter';
import { createNetSpatialEngine } from '@tessora/spatial';
import { createStraightCoverageEngine } from '@tessora/geometry';
import { createSpikeAdapter, spikePolicy } from './adapter.mjs';

let adapter: GeometryAdapter;
beforeAll(async () => { adapter = await createSpikeAdapter(); });

function success<T>(result: EngineResult<T>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.value;
}

function rectangle(x: number, y: number, w: number, h: number): Polygon {
  return { outer: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], holes: [] };
}

async function requestFor(index: number): Promise<GeometryInput> {
  const fixture = fixtures[index];
  const spatial = createNetSpatialEngine(adapter);
  const domain = success(await spatial.buildDomain({ ...fixture.input, policyId: spikePolicy }));
  return { domain, tile: fixture.tile, layout: fixture.layout };
}

describe('isolated Clipper2 WASM spike', () => {
  it('returns outer and hole ownership for interior exclusions', async () => {
    const { domain } = await requestFor(3);
    expect(domain.surface).toHaveLength(1);
    expect(domain.surface[0].holes).toHaveLength(1);
    expect(domain).toMatchObject({ planId: 'F04-plan', spaceRevision: 'fixture-1', designRevision: 'fixture-design-1' });
  });

  it('rejects an invalid ring and a hole touching the outer boundary', () => {
    const spatial = createNetSpatialEngine(adapter);
    const plan = fixtures[0].input.plan;
    const bad = [
      { outer: [[0, 0], [4000, 3000], [4000, 0], [0, 3000]], holes: [] },
      { ...rectangle(0, 0, 4000, 3000), holes: [rectangle(0, 300, 400, 900).outer] },
    ];
    for (const boundary of bad) {
      expect(spatial.validatePlan({ ...plan, rooms: [{ id: 'west', boundary }] })).toMatchObject({
        ok: false, issues: [{ code: 'topology' }],
      });
    }
  });

  it('merges overlapping exclusions, and clips exclusions crossing the room edge', async () => {
    const fixture = fixtures[0];
    const plan = { ...fixture.input.plan, elements: [
      { id: 'a', footprint: rectangle(-100, 500, 600, 500), role: 'confirmed-exclusion' as const },
      { id: 'b', footprint: rectangle(100, 500, 600, 500), role: 'confirmed-exclusion' as const },
      { id: 'reference', footprint: rectangle(1000, 400, 900, 900), role: 'reference' as const },
    ] };
    const domain = success(await createNetSpatialEngine(adapter).buildDomain({ ...fixture.input, plan, policyId: spikePolicy }));
    const result = success(await createStraightCoverageEngine(adapter).calculateCoverage({
      domain, tile: fixture.tile, layout: { ...fixture.layout, jointMm: 0 },
    }));
    expect(result.installedAreaMm2).toBeCloseTo(12_000_000 - 700 * 500, 3);
  });

  it('offsets a rectangle with miter corners', () => {
    const shifted = success(adapter.offset({
      policyId: spikePolicy, surface: [rectangle(0, 0, 100, 50)], distanceMm: 5,
    }));
    expect(shifted).toHaveLength(1);
    expect(new Set(shifted[0].outer.map(point => point.join(','))))
      .toEqual(new Set(['-5,-5', '105,-5', '105,55', '-5,55']));
  });

  it('returns no component for edge-only contact and probes a sub-quantum overlap', () => {
    const subject = [rectangle(0, 0, 100, 100)];
    const run = (x: number) => success(adapter.boolean({
      policyId: spikePolicy, operation: 'intersection', subject, clip: [rectangle(x, 0, 100, 100)],
    }));
    expect(run(100)).toEqual([]);
    expect(run(99.999999)).toEqual([]);
    expect(run(99.99)).toHaveLength(1);
  });

  it('rejects an unknown policy and out-of-range coordinates', () => {
    const subject = [rectangle(0, 0, 100, 100)];
    expect(adapter.boolean({ policyId: 'unknown', operation: 'difference', subject, clip: [] }))
      .toMatchObject({ ok: false, kind: 'unsupported' });
    expect(adapter.boolean({ policyId: spikePolicy, operation: 'difference',
      subject: [rectangle(10000001, 0, 100, 100)], clip: [] }))
      .toMatchObject({ ok: false, kind: 'invalid' });
  });
});

describe('real single-room coverage through the candidate adapter', () => {
  it.each([0, 1, 2, 3])('matches the independently calculated no-gap area for fixture %s', async index => {
    const input = await requestFor(index);
    const result = success(await createStraightCoverageEngine(adapter).calculateCoverage({
      ...input, layout: { ...input.layout, offsetMm: [-75, 125], jointMm: 0 },
    }));
    const { roomAreaMm2, exclusionAreaMm2 } = fixtures[index].expected;
    const deviation = Math.abs(result.installedAreaMm2 - (roomAreaMm2 - exclusionAreaMm2));
    expect(deviation).toBeLessThan(index === 2 ? 0.1 : 0.0001);
    expect(result.tiles.length).toBeGreaterThan(0);
    expect(result.tiles.some(({ grid }) => grid[1] < 0)).toBe(true);
  });

  it.each([
    { name: 'GEO-A01', origin: [0, 0], domain: [0, 0, 600, 400], gap: 0, count: 4, area: 240000 },
    { name: 'GEO-A02', origin: [6, 6], domain: [6, 6, 604, 404], gap: 4, count: 4, area: 240000 },
    { name: 'GEO-A03', origin: [-50, -10], domain: [0, 0, 650, 410], gap: 5, count: 9, area: 256000 },
  ] as const)('replays $name slots and area from GEO-001', async example => {
    const input = await requestFor(0);
    const result = success(await createStraightCoverageEngine(adapter).calculateCoverage({
      ...input,
      domain: { ...input.domain, surface: [rectangle(example.domain[0], example.domain[1], example.domain[2], example.domain[3])] },
      tile: { ...input.tile, widthMm: 300, heightMm: 200 },
      layout: { ...input.layout, jointMm: example.gap, offsetMm: example.origin },
    }));
    expect(result.tiles).toHaveLength(example.count);
    expect(result.installedAreaMm2).toBeCloseTo(example.area, 3);
  });

  it('preserves the original grid location across disconnected installed components', async () => {
    const input = await requestFor(0);
    const zone = { ...input.domain, surface: [rectangle(0, 0, 100, 100), rectangle(200, 0, 200, 100)] };
    const result = success(await createStraightCoverageEngine(adapter).calculateCoverage({
      ...input, domain: zone, layout: { ...input.layout, jointMm: 0 },
    }));
    expect(result.tiles).toHaveLength(1);
    expect(result.tiles[0].grid).toEqual([0, 0]);
    expect(result.tiles[0].components).toHaveLength(2);
    expect(result.installedAreaMm2).toBeCloseTo(30000);
  });

  it('keeps positive gap open and emits deterministic slots', async () => {
    const input = await requestFor(0);
    const request = {
      ...input,
      domain: { ...input.domain, surface: [rectangle(0, 0, 25, 10)] },
      tile: { ...input.tile, widthMm: 10, heightMm: 10 },
      layout: { ...input.layout, jointMm: 2 },
    };
    const engine = createStraightCoverageEngine(adapter);
    const result = success(await engine.calculateCoverage(request));
    expect(result.tiles.map(tile => tile.grid)).toEqual([[0, 0], [1, 0], [2, 0]]);
    expect(result.installedAreaMm2).toBeCloseTo(210);
    expect(success(await engine.calculateCoverage(request))).toEqual(result);
    expect(await createStraightCoverageEngine(adapter, 2).calculateCoverage(request))
      .toMatchObject({ ok: false, kind: 'unsupported' });
  });
});
