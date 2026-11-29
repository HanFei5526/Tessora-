import type { Point, Room, TileInstance } from '@tessora/contracts';

/** Compare original tile edges, never the clipped installation edges. Units: mm. */
export function gridWallAlignment(tiles: readonly TileInstance[], rooms: readonly Room[], delta: Point, toleranceMm: number) {
  const hits: { wall: readonly [Point, Point]; correction: Point; distance: number }[] = [];
  for (const room of rooms) for (let i = 0; i < room.boundary.outer.length; i++) {
    const a = room.boundary.outer[i], b = room.boundary.outer[(i + 1) % room.boundary.outer.length];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 1) continue;
    const ux = (b[0] - a[0]) / length, uy = (b[1] - a[1]) / length;
    let best: typeof hits[number] | undefined;
    for (const tile of tiles) for (let j = 0; j < tile.nominal.outer.length; j++) {
      const c = tile.nominal.outer[j], d = tile.nominal.outer[(j + 1) % tile.nominal.outer.length];
      const edgeLength = Math.hypot(d[0] - c[0], d[1] - c[1]);
      if (edgeLength < 1 || Math.abs((d[0] - c[0]) * uy - (d[1] - c[1]) * ux) > edgeLength * 1e-8) continue;
      const cx = c[0] + delta[0] - a[0], cy = c[1] + delta[1] - a[1];
      const dx = d[0] + delta[0] - a[0], dy = d[1] + delta[1] - a[1];
      const t1 = cx * ux + cy * uy, t2 = dx * ux + dy * uy;
      if (Math.min(length, Math.max(t1, t2)) - Math.max(0, Math.min(t1, t2)) <= 1) continue;
      const gap = -cx * uy + cy * ux;
      if (Math.abs(gap) <= toleranceMm && (!best || Math.abs(gap) < best.distance)) {
        best = {wall: [a, b], correction: [gap * uy, -gap * ux], distance: Math.abs(gap)};
      }
    }
    if (best) hits.push(best);
  }
  return hits.sort((a, b) => a.distance - b.distance);
}
