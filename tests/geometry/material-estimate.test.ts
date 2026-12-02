import { beforeAll, expect, it } from 'vitest';
import { createSpikeAdapter, spikePolicy } from '@tessora/geometry-adapter/experimental';
import { createMaterialCalculator } from '@tessora/geometry';
import { createStraightCoverageEngine } from '@tessora/geometry';
import { createSpatialEngine } from '@tessora/spatial';
import { fixtures } from '@tessora/fixtures';
import type { MaterialInput } from '@tessora/geometry';
import type { Polygon, TileInstance } from '@tessora/contracts';

let calculator: ReturnType<typeof createMaterialCalculator>;
let adapter: Awaited<ReturnType<typeof createSpikeAdapter>>;
beforeAll(async () => { adapter = await createSpikeAdapter(); calculator = createMaterialCalculator(adapter, spikePolicy); });
const rectangle = (w: number, h: number): Polygon => ({ outer: [[0,0],[w,0],[w,h],[0,h]], holes: [] });
const stock = { id: 'tile600', widthMm: 600, heightMm: 600 };
function input(shapes: Polygon[], kerfMm = 0): MaterialInput {
  const tiles: TileInstance[] = shapes.map((shape,i) => ({ id: `tile-${i}`, tileId: stock.id, grid: [i,0],
    localOrigin: [0,0], angleDegrees: 0, nominal: rectangle(600,600), components: [{ id: `piece-${i}`, shape }] }));
  return { tile: stock, tiles, kerfMm, allowRotation: true };
}

it('reports actual original stocks, whole tiles, and cut installation pieces separately', () => {
  const source = input([rectangle(600,600), ...[200,200,400,400].map(w => rectangle(w,600))]);
  const before = JSON.stringify(source);
  expect(calculator.calculate(source)).toMatchObject({ stockCount: 3, fullTileCount: 1,
    cutStockCount: 2, cutPieceCount: 4, reusedPieceCount: 2, remainingAreaMm2: 0, optimalCountProved: true });
  expect(JSON.stringify(source)).toBe(before);
  expect(calculator.calculate({ ...source, kerfMm: 3 }).stockCount).toBe(4);
});

it('handles real triangle and L geometry, and splits each remaining region into its own entity', () => {
  const triangle: Polygon = { outer: [[0,0],[600,0],[0,600]], holes: [] };
  expect(calculator.calculate(input([triangle, triangle])).stockCount).toBe(1);
  // A complementary demand also matches without an undeclared reflection.
  const other: Polygon = { outer: [[600,600],[0,600],[600,0]], holes: [] };
  const result = calculator.calculate(input([triangle, other]));
  expect(result.stockCount).toBe(1);
  const concave: Polygon = { outer: [[0,0],[600,0],[600,120],[120,120],[120,600],[0,600]], holes: [] };
  const ell = calculator.calculate(input([concave, rectangle(400,400)]));
  expect(ell.stockCount).toBe(1);
  expect(ell.cutPieceCount).toBe(2);
});

it('uses real hole geometry, never the enclosing rectangle as reusable material', () => {
  const holed: Polygon = { ...rectangle(600,600), holes: [rectangle(200,200).outer.map(([x,y]) => [x+200,y+200])] };
  const result = calculator.calculate(input([holed, rectangle(200,200)]));
  expect(result).toMatchObject({ stockCount: 1, fullTileCount: 0, cutPieceCount: 2, remainingAreaMm2: 0 });
  const invalid = structuredClone(result.allocations);
  invalid[1].sourceId = invalid[0].sourceId;
  expect(() => calculator.verify(input([holed, rectangle(200,200)]), invalid)).toThrow();
});

it('respects rotation and reserves the declared simple kerf', () => {
  expect(calculator.calculate(input([rectangle(350,600), rectangle(247,600)],3))).toMatchObject({
    stockCount: 1, kerfAreaMm2: 1800, cutPieceCount: 2 });
  expect(calculator.calculate(input([rectangle(350,600), rectangle(250,600)],3)).stockCount).toBe(2);
  const rotated = input([rectangle(400,600), rectangle(600,200)]);
  expect(calculator.calculate(rotated).stockCount).toBe(1);
  expect(calculator.calculate({ ...rotated, allowRotation: false }).stockCount).toBe(2);
});

it('returns a complete validated baseline when optional search has no budget', () => {
  const source = input([rectangle(200,600), rectangle(200,600), rectangle(400,600), rectangle(400,600)]);
  const result = calculator.calculate(source,0);
  expect(result.allocations).toHaveLength(4);
  expect(result.stockCount).toBeGreaterThanOrEqual(2);
  expect(() => calculator.verify(source,result.allocations)).not.toThrow();
  const duplicate = [...result.allocations,result.allocations[0]];
  expect(() => calculator.verify(source,duplicate)).toThrow();
  const forged = structuredClone(result.allocations);
  forged[0].source = rectangle(600,500);
  expect(() => calculator.verify(source,forged)).toThrow('来源几何');
});

it.each(fixtures)('estimates unchanged actual product geometry for $id', async fixture => {
  const domain = await createSpatialEngine(adapter).buildDomain({ ...fixture.input, policyId: spikePolicy });
  expect(domain.ok).toBe(true); if (!domain.ok) return;
  const layout = { ...fixture.layout, angleDegrees: 0 };
  const coverage = await createStraightCoverageEngine(adapter,4000).calculateCoverage({ domain: domain.value, tile: fixture.tile, layout });
  expect(coverage.ok).toBe(true); if (!coverage.ok) return;
  const source: MaterialInput = { tile: fixture.tile, tiles: coverage.value.tiles, kerfMm: 3, allowRotation: true };
  const frozen = JSON.stringify(source);
  const result = calculator.calculate(source,500);
  expect(result.allocations).toHaveLength(source.tiles.reduce((n,t) => n+t.components.length,0));
  expect(result.stockCount).toBe(result.fullTileCount+result.cutStockCount);
  expect(result.stockCount*fixture.tile.widthMm*fixture.tile.heightMm).toBeCloseTo(
    result.installedAreaMm2+result.remainingAreaMm2+result.kerfAreaMm2,1);
  expect(JSON.stringify(source)).toBe(frozen);
});
