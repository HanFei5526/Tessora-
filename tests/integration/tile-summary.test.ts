import { expect, it } from 'vitest';
import { pieceWidth, summarizeTiles } from '../../apps/web/src/tile-summary';
import type { Polygon, TileInstance } from '@tessora/contracts';

const rect = (x: number, width: number, height: number): Polygon => ({
  outer: [[x, 0], [x + width, 0], [x + width, height], [x, height]], holes: [],
});
const tile = (id: string, components: readonly Polygon[]): TileInstance => ({
  id, grid: [0, 0], tileId: 'tile', localOrigin: [0, 0], angleDegrees: 0,
  nominal: rect(0, 300, 200), components: components.map((shape, i) => ({ id: String(i), shape })),
});

it('counts original slots separately from cut installation components and keeps exact area totals', () => {
  const result = summarizeTiles([
    tile('full', [rect(0, 300, 200)]),
    tile('cut', [rect(0, 40, 200)]),
    tile('split', [rect(0, 30, 200), rect(200, 100, 200)]),
  ], 50);
  expect(result).toMatchObject({ fullCount: 1, cutCount: 2, pieceCount: 4,
    fullAreaMm2: 60000, cutAreaMm2: 34000 });
  expect(result.narrow.map(item => item.tileId)).toEqual(['cut', 'split']);
  expect(summarizeTiles([tile('cut', [rect(0, 40, 200)])], 40).narrow).toHaveLength(0);
});

it('measures diagonal thin pieces using support width rather than bounding-box width', () => {
  const s = Math.sqrt(.5);
  const rotated: Polygon = {
    outer: rect(0, 10, 200).outer.map(([x, y]) => [(x - y) * s, (x + y) * s]), holes: [],
  };
  expect(pieceWidth(rotated)).toBeCloseTo(10, 8);
});

it('classifies an internal hole as cutting even when its bounding box stays unchanged', () => {
  const withHole = { ...rect(0, 300, 200), holes: [rect(100, 100, 60).outer] };
  expect(summarizeTiles([tile('hole', [withHole])], 50)).toMatchObject({
    fullCount: 0, cutCount: 1, cutAreaMm2: 54000,
  });
});
