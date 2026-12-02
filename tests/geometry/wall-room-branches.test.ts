import { expect, test } from 'vitest';
import { extractWallLoops, planarizeWalls } from '../../core/spatial/src/wall-network';
import type { Wall, Point } from '@tessora/contracts';

test('closed rooms remain detectable with unfinished interior wall branches', () => {
  const segments: [Point, Point][] = [
    [[0,0],[8000,0]], [[8000,0],[8000,5000]], [[8000,5000],[0,5000]], [[0,5000],[0,0]],
    [[4000,0],[4000,5000]], [[0,2500],[2000,2500]],
  ];
  const walls: Wall[] = segments.map((axis, index) => ({id: String(index), axis, thickness: 200}));
  let id = 0;
  const network = planarizeWalls(walls, [], () => 'split-' + id++);
  expect(extractWallLoops(network.walls)).toHaveLength(2);
});
