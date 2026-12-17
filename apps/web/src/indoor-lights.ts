import type { FloorPlan, Point } from '@tessora/contracts';
import { bounds, center, inside, level, type Details } from './building';
import { clearOf, dimensions, type Item } from './lens';

export const groups = ['基础照明', '重点照明', '间接照明', '装饰照明'] as const;
export const moods = [
  { name: '自然明亮', kelvin: 4000, spacing: 2200, beam: 68, watts: [10, 2, 3, 0] },
  { name: '温馨居家', kelvin: 3000, spacing: 2600, beam: 55, watts: [4, 3, 4, 1] },
  { name: '无主灯设计', kelvin: 3500, spacing: 1600, beam: 52, watts: [3, 3, 5, 0] },
  { name: '酒店氛围', kelvin: 2700, spacing: 3200, beam: 40, watts: [0.45, 2.4, 1.1, 0.85] },
  { name: '艺术展厅', kelvin: 4000, spacing: 2800, beam: 32, watts: [2, 4, 1, 3] },
  { name: '静谧夜景', kelvin: 2400, spacing: 3500, beam: 60, watts: [0, 0.25, 0.45, 0.65] },
] as const;

export function indoorLights(plan: FloorPlan, details: Details, items: Item[], index: number, enabled: boolean[]) {
  const mood = moods[index];
  const lights = [];
  for (const room of plan.rooms) {
    const { base, height } = level(room, details);
    const shape = room.boundary;
    const box = bounds(shape.outer);
    const ceiling = base + height;
    const spacing = mood.spacing * Math.max(.6, height / 2800);
    const nx = Math.min(24, Math.ceil(box.w / spacing));
    const ny = Math.min(24, Math.ceil(box.h / spacing));
    const usable = (point: Point) => inside(point, shape) &&
      !plan.elements.some(e => inside(point, e.footprint));
    const grid: Point[] = [];
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        const point: Point = [box.x + (i + .5) * box.w / nx, box.y + (j + .5) * box.h / ny];
        if (usable(point) && clearOf(point, shape, 150)) grid.push(point);
      }
    }
    if (!grid.length && usable(center(room))) grid.push(center(room));
    const furniture = items.filter(i => /^(sofa|coffee|table|dining|bed|desk|club)(_|$)/.test(i.asset)
      && usable([i.x, i.y]) && dimensions(i).h + 200 < height);
    const edges: Point[] = [];
    const strips = new Map<Point, { length: number; angle: number }>();
    for (const [i, [x,y]] of shape.outer.entries()) {
      const [u,v] = shape.outer[(i+1) % shape.outer.length];
      const length = Math.hypot(u-x,v-y);
      if (length < 650) continue;
      const count = Math.min(12, Math.ceil(length / spacing));
      for (let j = 0; j < count; j++) {
        const t = (j+.5) / count;
        for (const offset of [320,-320]) {
          const point: Point = [x+(u-x)*t-(v-y)*offset/length,y+(v-y)*t+(u-x)*offset/length];
          if (!inside(point, shape)) continue;
          if (usable(point) && clearOf(point, shape, 100)) {
            const angle = Math.atan2(v-y, u-x);
            let span = Math.min(2400, length/count * .94);
            const fits = (distance: number) => {
              const sample: Point = [point[0]+Math.cos(angle)*distance, point[1]+Math.sin(angle)*distance];
              return usable(sample) && clearOf(sample, shape, 70);
            };
            while (span > 180 && ![-.5,-.25,.25,.5].every(f => fits(f*span))) span *= .5;
            strips.set(point, { length: span, angle });
            edges.push(point);
          }
          break;
        }
      }
    }
    const accents: Point[] = furniture.map(i => [i.x, i.y]);
    const locations = [grid, accents.length ? accents : grid.slice(0,1), edges, edges.filter((_,i)=>i%2===0)];
    // Allocate flux per square metre, independent of fixture count.
    const area = box.w * box.h * grid.length / Math.max(1,nx*ny) / 1e6;
    for (const [group, points] of locations.entries()) {
      if (!points.length || !enabled[group] || !mood.watts[group]) continue;
      const energy = mood.watts[group] * area / points.length;
      const spot = group === 1 || (group === 0 && index === 2) || (group === 3 && index === 4);
      const upward = group === 2 || (group === 3 && index !== 4);
      const size = group === 0 ? 600 : 180;
      for (const point of points) {
        const [x,y] = point;
        const strip = group === 2 ? strips.get(point) : undefined;
        const width = strip?.length ?? size;
        const depth = strip ? 80 : size;
        const z = group === 2 ? ceiling - 350 : upward ? base + 380 : ceiling - 80;
        lights.push({
          type: spot ? 'SpotLight' : 'RectAreaLight', group, room: room.id,
          matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1],
          target: [x,y,upward ? ceiling : base],
          width, height: depth, stripAngle: strip?.angle, angle: mood.beam * Math.PI / 360,
          decay: 2, shadow: true, color: [1,1,1],
          power: spot ? energy * 1e6 / (4*Math.PI) : energy / (Math.PI*width*depth/1e6),
        });
      }
    }
  }
  return lights;
}
