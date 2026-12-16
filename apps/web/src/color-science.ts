// Normalized sRGB, D65 throughout. Lab values are not CSS D50 Lab.
export type Triple = [number, number, number];
export function rgb(hex: string): Triple {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw Error('请输入六位 HEX');
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Triple;
}
export function hex(v: Triple) {
  if (v.some((x) => !Number.isFinite(x) || x < 0 || x > 1)) throw RangeError('超出 sRGB');
  return (
    '#' +
    v
      .map((x) =>
        Math.round(255 * x)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}
export const linear = (rgb: Triple) =>
  rgb.map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)) as Triple;
export const encode = (rgb: Triple) =>
  rgb.map((x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)) as Triple;
const rad = Math.PI / 180;
export function oklch(rgb: Triple): Triple {
  const [r, g, b] = linear(rgb);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b),
    m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b),
    s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    c = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    Math.hypot(a, c),
    Math.hypot(a, c) < 1e-7 ? 0 : (Math.atan2(c, a) / rad + 360) % 360,
  ];
}
export function fromLch([L, C, H]: Triple) {
  if (![L, C, H].every(Number.isFinite) || L < 0 || L > 1 || C < 0 || C > 1) throw RangeError('无效 OKLCH');
  function convert(c: number) {
    const a = c * Math.cos(H * rad),
      b = c * Math.sin(H * rad);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3,
      m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3,
      s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return encode([
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ]);
  }
  const valid = (c: number) => convert(c).every((v) => v >= -2e-6 && v <= 1.000002);
  let lo = 0,
    hi = C;
  const mapped = !valid(C);
  if (mapped)
    for (let i = 0; i < 26; i++) {
      const mid = (lo + hi) / 2;
      if (valid(mid)) lo = mid;
      else hi = mid;
    }
  return { mapped, rgb: convert(mapped ? lo : C).map((v) => Math.min(1, Math.max(0, v))) as Triple };
}
export function lab65(rgb: Triple): Triple {
  const [r, g, b] = linear(rgb);
  const f = (v: number) => (v > (6 / 29) ** 3 ? Math.cbrt(v) : (v * 841) / 108 + 4 / 29);
  const x = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047),
    y = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b),
    z = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
export function deltaE00([l, a, b]: Triple, [L, A, B]: Triple) {
  const { hypot, cos, sin, sqrt, abs, exp } = Math;
  const ratio = (x: number) => sqrt(x ** 7 / (x ** 7 + 25 ** 7));
  const k = 1 + 0.5 * (1 - ratio((hypot(a, b) + hypot(A, B)) / 2));
  const c = hypot(a * k, b),
    C = hypot(A * k, B);
  const hue = (u: number, v: number) => (Math.atan2(v, u * k) / rad + 360) % 360;
  const h = hue(a, b),
    H = hue(A, B),
    d = H - h;
  const dh = !c || !C ? 0 : abs(d) <= 180 ? d : d > 0 ? d - 360 : d + 360;
  const mean = !c || !C ? h + H : abs(d) <= 180 ? (h + H) / 2 : (h + H + (h + H < 360 ? 360 : -360)) / 2;
  const t =
    1 -
    0.17 * cos((mean - 30) * rad) +
    0.24 * cos(2 * mean * rad) +
    0.32 * cos((3 * mean + 6) * rad) -
    0.2 * cos((4 * mean - 63) * rad);
  const m = (c + C) / 2,
    q = ((l + L) / 2 - 50) ** 2;
  const dl = (L - l) / (1 + (0.015 * q) / sqrt(20 + q)),
    dc = (C - c) / (1 + 0.045 * m),
    du = (2 * sqrt(c * C) * sin((dh * rad) / 2)) / (1 + 0.015 * m * t);
  return sqrt(
    dl ** 2 + dc ** 2 + du ** 2 - 2 * ratio(m) * sin(60 * rad * exp(-(((mean - 275) / 25) ** 2))) * dc * du,
  );
}
