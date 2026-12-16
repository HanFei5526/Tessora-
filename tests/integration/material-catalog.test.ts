import { expect, it } from 'vitest';
import { instance, library, lookup, usesSwatch, validBinding } from '../../apps/web/src/material-catalog';
import * as T from 'three';
import { mapped } from '../../apps/web/src/lab-assets';
it('preserves numeric sample bindings while rejecting malformed or unknown instances', () => {
  for (let i = 0; i < 8; i++) expect(validBinding(i)).toBe(true);
  const v = instance(lookup('Wood051')!);
  for (const invalid of [
    8,
    -1,
    1.2,
    { ...v, scale: 0 },
    { ...v, asset: 'missing' },
    { ...v, baseColor: '#qqqqqq' },
    { ...v, rotation: Infinity },
  ])
    expect(validBinding(invalid)).toBe(false);
});
it('catalog has distinct asset ids and instances round trip', () => {
  expect(new Set(library.map((a) => a.id)).size).toBe(104);
  for (const asset of library) {
    expect(validBinding(JSON.parse(JSON.stringify(instance(asset))))).toBe(true);
    if (asset.metal) expect(asset.group).toBe(6);
  }
});
it('scales and rotates in millimeters without changing source UV', () => {
  const m = new T.Mesh(new T.PlaneGeometry(800, 400));
  const v = instance(lookup('Wood051')!);
  const g = mapped(m, v);
  expect(g.getAttribute('uv').getX(0)).toBeCloseTo(-0.5);
  const rotated = mapped(m, { ...v, rotation: Math.PI / 2, scale: 2, offset: [0.5, 0.5] });
  expect(rotated.getAttribute('uv').getY(0)).toBeCloseTo(0.25);
  expect(m.geometry.getAttribute('uv').getX(0)).toBe(0);
});

it('distinguishes a white swatch from native fabric and restores legacy overrides', () => {
  const original = instance(lookup('Fabric037')!);
  expect(usesSwatch(original)).toBe(false);
  expect(usesSwatch({ ...original, baseColor: '#325390' })).toBe(true);
  const white = { ...original, baseColor: '#ffffff', recolor: true };
  const saved = JSON.parse(JSON.stringify(white));
  expect(validBinding(saved)).toBe(true);
  expect(usesSwatch(saved)).toBe(true);
  expect(validBinding({ ...saved, recolor: 'true' })).toBe(false);
  expect(usesSwatch(instance(lookup('Fabric037')!))).toBe(false);
});
