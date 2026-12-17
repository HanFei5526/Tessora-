import type { FloorPlan, Point } from '@tessora/contracts';
import { bounds, center, inside, level, type Details } from './building';
import { clearOf, dimensions, type Item } from './lens';

export const groups = ['基础照明', '重点照明', '间接照明', '装饰照明'] as const;
export const moods = [
  { name: '自然明亮', kelvin: 4000, spacing: 2200, watts: [10, 2, 3, 0] },
  { name: '温馨居家', kelvin: 3000, spacing: 2600, watts: [4, 3, 4, 1] },
  { name: '无主灯设计', kelvin: 3500, spacing: 1600, watts: [3, 3, 5, 0] },
  { name: '酒店氛围', kelvin: 2700, spacing: 3200, watts: [0.45, 2.4, 1.1, 0.85] },
  { name: '艺术展厅', kelvin: 4000, spacing: 2800, watts: [2, 4, 1, 3] },
  { name: '静谧夜景', kelvin: 2400, spacing: 3500, watts: [0, 0.25, 0.45, 0.65] },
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
    // Use interior grid cells so even furniture against a wall receives a broad wash.
    const accents = new Set<Point>();
    for (const item of furniture) {
      const distance = ([x,y]: Point) => Math.hypot(x-item.x, y-item.y);
      if (grid.length) accents.add(grid.reduce((a,b) => distance(a) < distance(b) ? a : b));
    }
    const perimeter = grid.filter(point => !clearOf(point, shape, spacing * .8));
    const locations = [grid, accents.size ? [...accents] : grid, grid, perimeter.length ? perimeter : grid];
    const diameter = Math.min(2400, box.w / nx, box.h / ny);
    // Allocate flux per square metre, independent of fixture count.
    const area = box.w * box.h * grid.length / Math.max(1,nx*ny) / 1e6;
    for (const [group, points] of locations.entries()) {
      if (!points.length || !enabled[group] || !mood.watts[group]) continue;
      // Wide diffuse sources illuminate more of the room than the previous narrow beams.
      const energy = .62 * mood.watts[group] * area / points.length;
      const upward = group >= 2;
      const z = base + height * [.89, .82, .55, .34][group];
      for (const point of points) {
        const [x,y] = point;
        let size = diameter * (group === 1 ? .56 : .68);
        while (size > 50 && !clearOf(point, shape, size * .72)) size *= .8;
        lights.push({
          type: 'RectAreaLight', diffuseDisk: true, group, room: room.id,
          matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1],
          target: [x,y,upward ? ceiling : base],
          width: size, height: size,
          decay: 2, shadow: true, color: [1,1,1],
          power: energy / (Math.PI*size*size/1e6),
        });
      }
    }
  }
  return lights;
}

type SceneLight = { type: string; power: number; decay?: number };

// Preserve the camera and window fill balance from the captured scene.
// A small diffuse contribution keeps the four independently editable groups.
export function sceneMood(lights: unknown[], fixtures: ReturnType<typeof indoorLights>, roomId: string) {
  const source = lights as SceneLight[];
  const sky = source.filter(light => light.type === 'HemisphereLight');
  const fills = source.filter(light => light.type === 'PointLight' && light.power > 0);
  if (!fills.length) return [...sky, ...fixtures];
  const local = fixtures.filter(light => light.room === roomId);
  if (!local.length) return [...sky, ...fixtures];
  const flux = local.reduce((sum, light) =>
    sum + light.power * Math.PI * light.width * light.height / 1e6, 0);
  const original = fills.reduce((sum, light) =>
    sum + light.power * 4 * Math.PI / 1000 ** (light.decay ?? 2), 0);
  return [
    ...sky,
    ...fills.map(light => ({
      ...light, power: light.power * flux / original * .78, softFill: true, shadow: false,
    })),
    ...fixtures.map(light => ({ ...light, power: light.power * (light.room === roomId ? .22 : 1) })),
  ];
}
