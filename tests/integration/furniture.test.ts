import * as T from 'three';
import { editor, tag } from '../../apps/web/src/finishes';
import { release } from '../../apps/web/src/shell';

import { expect, it } from 'vitest';
import { catalog, pieces, sets } from '../../apps/web/src/catalog';
import { footprint } from '../../apps/web/src/lens';
import { separation } from '../../apps/web/src/layout-check';

it('keeps historical ids readable and new arrangements independent of the legacy library', () => {
  expect(new Set(catalog.map(i => i.id)).size).toBe(catalog.length);
  expect(catalog.map(i => i.id)).toEqual(expect.arrayContaining(['desk', 'sofa_01', 'plate_01']));
  expect(new Set(sets.map(s => s.id)).size).toBe(120);
  expect(new Set(sets.flatMap(s => s.items.map(i => i.asset)))).toEqual(new Set(pieces.map(p => p.id)));
});

it.each(['包豪斯','法式奶油风','现代简约','中国古典'])('%s has thirty unique, non-overlapping sets', style => {
  const groups = sets.filter(s => s.style === style);
  const ids = new Set(pieces.filter(p => p.style === style).map(p => p.id));
  expect(ids.size).toBe(32);
  expect(groups).toHaveLength(30);
  expect(new Set(groups.map(g => g.items.map(i => i.asset).sort().join(','))).size).toBe(30);
  for (const group of groups) {
    expect(group.items.length).toBeGreaterThan(1);
    const rings = group.items.map(i => {
      expect(ids.has(i.asset)).toBe(true);
      return footprint({...i, id: i.asset, scale: 1}).outer;
    });
    rings.forEach((a, i) => {
      for (const [x,y] of a) {
        expect(Math.abs(x)).toBeLessThanOrEqual(group.w / 2 + 0.5);
        expect(Math.abs(y)).toBeLessThanOrEqual(group.d / 2 + 0.5);
      }
      for (const b of rings.slice(i+1)) expect(separation(a,b),group.id).toBeGreaterThanOrEqual(0);
    });
  }
});

it('restores authored PBR maps after white model and a single slot override', () => {
  const scene = new T.Scene();
  const texture = new T.Texture();
  const original = new T.MeshPhysicalMaterial({
    map: new T.Texture(), normalMap: new T.Texture(), roughnessMap: texture,
    metalnessMap: texture, sheen: .6, color: 0x693e29,
  });
  let disposed = 0;
  texture.addEventListener('dispose', () => disposed++);
  const seat = new T.Mesh(new T.BoxGeometry(), original.clone());
  seat.userData.original = original;
  seat.userData.authored = true;
  tag(seat, 'chair', 'living', 'chair', 'seat', 'chair_ming:5');
  scene.add(seat);
  const view = editor(scene, {} as HTMLCanvasElement, () => new T.Camera(), () => {});
  const paint = { [seat.userData.slot.key]: 6 };
  view.display(paint, [], '', false);
  expect(seat.material.metalness).toBe(.72);
  expect(seat.material.metalnessMap).toBeNull();
  view.display(paint, [], '', true);
  expect(seat.material.color.getHex()).toBe(0xfcfcfc);
  expect(seat.material.sheen).toBe(0);
  expect(seat.material.normalMap).toBeNull();
  view.display({}, [], '', false);
  expect(seat.material.color.getHex()).toBe(original.color.getHex());
  expect(seat.material.sheen).toBe(original.sheen);
  for (const channel of ['map','normalMap','roughnessMap','metalnessMap'] as const)
    expect(seat.material[channel]).toBe(original[channel]);
  view.releaseBases();
  release(scene);
  expect(disposed).toBe(1);
});
