import { it, expect } from 'vitest';
import { linear, rgb, hex, encode, oklch, fromLch, lab65, deltaE00 } from '../../apps/web/src/color-science';
it('D65 red and white, CSS Color 4 sRGB transfer and OKLab', () => {
  const r = rgb('#ff0000');
  expect(oklch(r)[0]).toBeCloseTo(0.627955, 5);
  expect(oklch(r)[1]).toBeCloseTo(0.257683, 5);
  expect(oklch(r)[2]).toBeCloseTo(29.234, 3);
  expect(lab65(r)[0]).toBeCloseTo(53.2408, 3);
  expect(lab65([1, 1, 1])[0]).toBeCloseTo(100, 4);
  expect(linear([0.5, 0, 0])[0]).toBeCloseTo(0.21404114, 7);
});
it('roundtrips sRGB and reports out of gamut adjustments', () => {
  for (let i = 0; i < 256; i++) {
    const v = rgb('#' + [i, 255 - i, (i * 3) % 256].map((x) => x.toString(16).padStart(2, '0')).join(''));
    expect(hex(encode(linear(v)))).toBe(hex(v));
    expect(hex(fromLch(oklch(v)).rgb)).toBe(hex(v));
  }
  expect(fromLch([0.7, 0.5, 80]).mapped).toBe(true);
  expect(() => hex([1.1, 0, 0])).toThrow();
});
// Sharma, Wu & Dalal supplementary pairs, parametric factors 1.
it('CIEDE2000 near neutral and chromatic pairs', () => {
  expect(deltaE00([50, 2.6772, -79.7751], [50, 0, -82.7485])).toBeCloseTo(2.0425, 4);
  expect(deltaE00([50, 0, 0], [50, -1, 2])).toBeCloseTo(2.3669, 4);
});
