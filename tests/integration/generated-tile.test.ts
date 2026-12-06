import { expect, it } from 'vitest';
import { interpretTilePattern } from '../../apps/web/src/generated-tile';
import { selectedSurfaces } from '../../apps/web/src/tile-surfaces';
import type { SurfaceMetadata } from '../../apps/web/src/tile-surfaces';

it('uses the named colors and direction for a supported texture description', () => {
  expect(interpretTilePattern('米白底，深蓝细斜条纹')).toMatchObject({
    motif: 'stripe', background: '#f3ebd8', accent: '#24436b', bands: 12, angle: 45,
  });
  expect(() => interpretTilePattern('复杂的天然大理石纹')).toThrow('条纹、棋盘格、圆点或纯色');
});

it('prefers a generated surface only in its confirmed zone', () => {
  const tile = { id: 'brick', widthMm: 600, heightMm: 300 };
  const regular: SurfaceMetadata['faces'][number] = {
    id: 'photo', name: 'uploaded', tileId: tile.id, widthMm: tile.widthMm, heightMm: tile.heightMm,
    crop: { x: 0, y: 0, width: 1, height: 1 }, rotationDegrees: 0, imageWidth: 256, imageHeight: 128,
    confirmed: { source: 'user-confirmed', kind: 'geometric', allowedRotations: [0] },
  };
  const generated = { ...regular, id: 'generated', zoneId: 'west', preferred: true };
  expect(selectedSurfaces([regular, generated], tile, 'west')).toEqual([generated]);
  expect(selectedSurfaces([regular, generated], tile, 'east')).toEqual([regular]);
});
