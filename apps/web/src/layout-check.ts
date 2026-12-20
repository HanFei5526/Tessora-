import type { FloorPlan, Point, Ring } from '@tessora/contracts';
import { axis, holes, inside, level, type Details } from './building';
import { dimensions, footprint, type Item } from './lens';
import { catalog } from './catalog';

// Separating axes of convex footprints. Touching edges are allowed.
export function separation(a: Ring, b: Ring) {
  let gap = -Infinity;
  for (const ring of [a, b])
    ring.forEach(([x, y], i) => {
      const [u, v] = ring[(i + 1) % ring.length],
        len = Math.hypot(u - x, v - y);
      if (!len) return;
      const project = ([m, n]: Point) => ((m - x) * (v - y) - (n - y) * (u - x)) / len;
      const p = a.map(project),
        q = b.map(project);
      gap = Math.max(gap, Math.min(...p) - Math.max(...q), Math.min(...q) - Math.max(...p));
    });
  return gap;
}
export function swings(p: FloorPlan, d: Details) {
  return p.walls.flatMap((w) =>
    holes(p, w, d)
      .filter((o) => !o.pane && !o.id.startsWith('portal-'))
      .map((o) => {
        const [l, r] = o.spanMm,
          f = o.frame,
          width = r - l,
          y = ((o.flip ? -1 : 1) * w.thickness) / 2,
          sign = o.flip ? -1 : 1;
        const { point } = axis(w);
        if (width >= 1600) {
          const leaf = (width - 2 * f) / 2;
          return [
            point(l + f, y),
            point(r - f, y),
            point(r - f, y + sign * leaf),
            point(l + f, y + sign * leaf),
          ];
        }
        const radius = width - 2 * f,
          x = o.reverse ? r - f : l + f;
        return [
          point(x, y),
          ...Array.from({ length: 19 }, (_, i) =>
            point(
              x + (o.reverse ? -1 : 1) * radius * Math.cos((i * Math.PI) / 36),
              y + sign * radius * Math.sin((i * Math.PI) / 36),
            ),
          ),
        ];
      }),
  );
}
export function diagnostics(p: FloorPlan, d: Details, items: Item[]) {
  const notes = new Set<string>(),
    doors = swings(p, d);
  const boxes = items.map((i) => footprint(i).outer);
  items.forEach((i, k) => {
    const a = boxes[k],
      name = catalog.find((v) => v.id === i.asset)!.name;
    const room = p.rooms.find((r) =>
      a.every((q, j) => {
        const b = a[(j + 1) % 4];
        return [0, 0.25, 0.5, 0.75].every((t) =>
          inside([q[0] * (1 - t) + b[0] * t, q[1] * (1 - t) + b[1] * t], r.boundary),
        );
      }),
    );
    if (!room) notes.add(name + '超出房间边界');
    else if (dimensions(i).h > level(room, d).height) notes.add(name + '超过层高');
    if (doors.some((b) => separation(a, b) < 0)) notes.add(name + '可能妨碍开门');
    if (p.elements.some((e) => e.id !== 'studio-focus' && separation(a, e.footprint.outer) < 0))
      notes.add(name + '与构件重叠');
    for (const b of boxes.slice(k + 1)) {
      const gap = separation(a, b);
      if (gap < -0.01) notes.add(name + '与其他家具重叠');
      else if (gap > 100 && gap < 450) notes.add('局部间隙约 ' + Math.round(gap) + ' mm，请核对通行需要');
    }
  });
  return [...notes];
}
export function snapFurniture(i: Item, p: FloorPlan) {
  const room = p.rooms.find((r) => inside([i.x, i.y], r.boundary));
  if (!room) return i;
  const { w, d } = dimensions(i),
    a = (i.angle * Math.PI) / 180;
  const ring = room.boundary.outer;
  let { x, y } = i;
  ring.forEach(([u, v], k) => {
    const [m, n] = ring[(k + 1) % ring.length],
      len = Math.hypot(m - u, n - v);
    if (!len) return;
    const dx = (m - u) / len,
      dy = (n - v) / len;
    const t = (x - u) * dx + (y - v) * dy;
    if (t < 0 || t > len) return;
    const delta = (y - v) * dx - (x - u) * dy;
    const extent =
      (w * Math.abs(Math.sin(a) * dx - Math.cos(a) * dy) +
        d * Math.abs(Math.cos(a) * dx + Math.sin(a) * dy)) /
      2;
    const shift = Math.sign(delta) * (extent + 1) - delta;
    if (Math.abs(shift) < 65) {
      x -= dy * shift;
      y += dx * shift;
    }
  });
  return { ...i, x, y };
}
