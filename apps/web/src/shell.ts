import * as T from 'three';
import type { GeometryAdapter } from '@tessora/geometry-adapter';
import type { FloorPlan, Polygon, Ring } from '@tessora/contracts';
import type { ZoneTileLayer } from './plan-preview';
import { axis, level, holes, section, inside, type Details } from './building';

function solid(p: Polygon, height: number) {
  const loop = (r: Ring) => r.map(([x, y]) => new T.Vector2(x, y));
  const shape = new T.Shape(loop(p.outer));
  shape.holes = p.holes.map((h) => new T.Path(loop(h)));
  return new T.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
}
export function shell(plan: FloorPlan, d: Details, geo: GeometryAdapter) {
  const group = new T.Group(),
    ceiling = new T.Group();
  group.add(ceiling);
  const materials = new Map<number, T.MeshStandardMaterial>();
  function add(id: string, g: T.BufferGeometry, z: number, color = 0xf4f3ef, parent = group) {
    if (!materials.has(color)) materials.set(color, new T.MeshStandardMaterial({ color, roughness: 0.85 }));
    const m = new T.Mesh(g, materials.get(color));
    m.position.z = z;
    m.name = id;
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  }
  const levels = new Set([0, 2800]);
  for (const r of plan.rooms) {
    const { base, height } = level(r, d);
    levels.add(base);
    levels.add(base + height);
    add(r.id, solid(r.boundary, 90), base - 90, 0xd8d6d1);
    add(r.id, solid(r.boundary, 60), base + height, 0xfafafa, ceiling);
  }
  for (const e of plan.elements)
    if (e.id !== 'studio-focus') {
      const r = plan.rooms.find((r) => inside(e.footprint.outer[0], r.boundary)),
        l = r ? level(r, d) : { base: 0, height: 2800 };
      add(e.id, solid(e.footprint, d[e.id]?.height ?? l.height), l.base, 0xe7e6e4);
    }
  for (const w of plan.walls)
    for (const o of holes(plan, w, d)) {
      levels.add(o.bottom);
      levels.add(o.top);
      const { point, a } = axis(w),
        [l, r] = o.spanMm,
        f = o.frame,
        h = o.top - o.bottom,
        n = r - l - 2 * f;
      function box(
        t: number,
        y: number,
        z: number,
        width: number,
        depth: number,
        height: number,
        color = 0xccccca,
        angle = 0,
      ) {
        const m = add(o.id, new T.BoxGeometry(width, depth, height), z + height / 2, color);
        const [u, v] = point(t, y);
        m.position.set(u, v, z + height / 2);
        m.rotation.z = a + angle;
        return m;
      }
      const depth = o.pane ? 75 : w.thickness;
      for (const t of [l + f / 2, r - f / 2]) box(t, 0, o.bottom, f, depth, h);
      box((l + r) / 2, 0, o.top - f, n, depth, f);
      if (o.pane) {
        box((l + r) / 2, 0, o.bottom, n, depth, f);
        box((l + r) / 2, 0, o.bottom + f, 38, depth, h - 2 * f);
        const glass = box((l + r) / 2, 0, o.bottom + f, n, 8, h - 2 * f);
        glass.userData.operation = o.casement
          ? { hinges: 'side', outward: o.flip, primaryRight: o.reverse }
          : { hinges: 'fixed' };
        if (o.casement) {
          for (const t of [l + f + 17, r - f - 17, (l + r) / 2 - 36, (l + r) / 2 + 36])
            box(t, 0, o.bottom + f, 32, 52, h - 2 * f, 0xdfdede);
          for (const z of [o.bottom + f, o.top - f - 32]) box((l + r) / 2, 0, z, n, 52, 32, 0xdfdede);
          box(
            (l + r) / 2 + (o.reverse ? 36 : -36),
            o.flip ? -42 : 42,
            o.bottom + h / 2,
            14,
            42,
            106,
            0x999999,
          );
        }
        glass.material = new T.MeshStandardMaterial({
          transparent: true,
          opacity: 0.14,
          depthWrite: false,
          color: 0xeeeeee,
        });
        glass.castShadow = false;
      } else {
        const sign = o.flip ? -1 : 1,
          t = o.reverse ? r - f - 18 : l + f + 18;
        box(t, (sign * (depth + n)) / 2, o.bottom + 8, 36, n, h - f - 8, 0xe4e3df);
        box(t, sign * (depth / 2 + n - 75), o.bottom + 960, 96, 40, 36, 0x999999);
      }
    }
  const zs = [...levels].sort((a, b) => a - b);
  for (let i = 1; i < zs.length; i++) {
    const z = zs[i - 1],
      top = zs[i];
    for (const p of section(plan, geo, d, (z + top) / 2)) {
      const m = add('wall', solid(p, top - z), z);
      m.userData.sources = plan.walls
        .filter((w) => {
          const { point, length } = axis(w);
          return [0, 0.25, 0.5, 0.75, 1].some((k) => inside(point(k * length, 0), p));
        })
        .map((w) => w.id);
    }
  }
  const caps = new T.Group();
  group.add(caps);
  for (const poly of section(plan, geo, d, 1050)) add('section', solid(poly, 2), 1049, 0xd8d7d4, caps);
  return { group, ceiling, caps };
}
export function joints(layers: readonly ZoneTileLayer[], p: FloorPlan, d: Details) {
  const points: number[] = [];
  for (const layer of layers)
    for (const tile of layer.tiles)
      for (const c of tile.components) {
        const r = p.rooms.find((r) => c.shape.outer.some((q) => inside(q, r.boundary)));
        const z = (r ? level(r, d).base : 0) + 1;
        for (const ring of [c.shape.outer, ...c.shape.holes])
          ring.forEach((a, i) => points.push(...a, z, ...ring[(i + 1) % ring.length], z));
      }
  return new T.LineSegments(
    new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(points, 3)),
    new T.LineBasicMaterial({ color: 0xaaa9a6 }),
  );
}
export function release(root: T.Object3D) {
  root.traverse((o) => {
    if (o instanceof T.Mesh || o instanceof T.Line) {
      o.geometry.dispose();
      o.userData.original?.dispose();
      for (const m of [o.material].flat()) m.dispose();
    }
  });
}
