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
