import type { Point, Polygon, TileInstance } from '@tessora/contracts';

export function installedArea(shape: Polygon): number {
  const ring = (points: readonly Point[]) => Math.abs(points.reduce((sum, a, i) => {
    const b = points[(i + 1) % points.length];
    return sum + a[0] * b[1] - b[0] * a[1];
  }, 0)) / 2;
  return ring(shape.outer) - shape.holes.reduce((sum, hole) => sum + ring(hole), 0);
}

/** Minimum width between parallel support lines of the outer convex hull. */
export function pieceWidth(shape: Polygon): number {
  const points = [...shape.outer].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (a: Point, b: Point, c: Point) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const half = (values: readonly Point[]) => {
    const result: Point[] = [];
    for (const point of values) {
      while (result.length > 1 && cross(result[result.length - 2], result[result.length - 1], point) <= 0) result.pop();
      result.push(point);
    }
    return result.slice(0, -1);
  };
  const hull = [...half(points), ...half([...points].reverse())];
  if (hull.length < 3) return 0;
  return Math.min(...hull.map((a, i) => {
    const b = hull[(i + 1) % hull.length];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const positions = hull.map(p => ((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / length);
    return Math.max(...positions) - Math.min(...positions);
  }));
}

export function summarizeTiles(tiles: readonly TileInstance[], thresholdMm: number) {
  let fullCount = 0, cutCount = 0, fullAreaMm2 = 0, cutAreaMm2 = 0, pieceCount = 0;
  const narrow: { tileId: string; componentId: string; widthMm: number }[] = [];
  for (const tile of tiles) {
    const actual = tile.components.reduce((sum, piece) => sum + installedArea(piece.shape), 0);
    const isFull = tile.components.length === 1 && Math.abs(actual - installedArea(tile.nominal)) <= 0.1;
    pieceCount += tile.components.length;
    if (isFull) { fullCount++; fullAreaMm2 += actual; }
    else {
      cutCount++; cutAreaMm2 += actual;
      for (const piece of tile.components) {
        const widthMm = pieceWidth(piece.shape);
        if (widthMm < thresholdMm) narrow.push({ tileId: tile.id, componentId: piece.id, widthMm });
      }
    }
  }
  return { fullCount, cutCount, fullAreaMm2, cutAreaMm2, pieceCount, narrow };
}
