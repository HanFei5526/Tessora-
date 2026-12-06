import type { Point, TileSpec } from '@tessora/contracts';

/** Place the room-facing support edge or corner of an uncut tile at the opening. */
export function doorwaySeedOffsets(faceCenter: Point, inward: Point, tile: TileSpec, angleDegrees: number): readonly Point[] {
  const radians = angleDegrees * Math.PI / 180;
  const c = Math.cos(radians), s = Math.sin(radians);
  const u = inward[0] * c + inward[1] * s;
  const v = -inward[0] * s + inward[1] * c;
  const nearSide = (normal: number, size: number) => Math.abs(normal) < 1e-9 ? size / 2 : normal > 0 ? 0 : size;
  const x = nearSide(u, tile.widthMm);
  const y = nearSide(v, tile.heightMm);
  const origin: Point = [faceCenter[0] - (x * c - y * s), faceCenter[1] - (x * s + y * c)];
  const along = Math.min(tile.widthMm, tile.heightMm) / 4;
  return [0, -along, along].map(shift => [
    origin[0] - inward[1] * shift + inward[0] * 0.05,
    origin[1] + inward[0] * shift + inward[1] * 0.05,
  ]);
}
