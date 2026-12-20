import type { ArchitecturalAudit, FloorPlan, FloorPlanProposal, PlanArchetype, Polygon } from '@tessora/contracts';
import { pointInPolygon, polygonArea } from '@tessora/spatial';
import { mayCollide, sweep } from './compiler';
import { accessible } from './solver';

// Orthogonal net polygons. Grow a horizontal interval over consecutive
// strips only while all its cells remain inside, including at wall steps.
export function clearRectangles(polygon: Polygon) {
  const coords = (axis: number) => [...new Set(polygon.outer.map((p) => p[axis]))].sort((a, b) => a - b);
  const xs = coords(0), ys = coords(1);
  const rectangles = [];
  for (let j = 0; j < ys.length - 1; j++) {
    const clear = xs.slice(1).map(() => true);
    for (let k = j + 1; k < ys.length; k++) {
      let start = 0;
      for (let i = 0; i < xs.length; i++) {
        if (clear[i] && pointInPolygon([(xs[i] + xs[i + 1]) / 2, (ys[k - 1] + ys[k]) / 2], polygon)) continue;
        clear[i] = false;
        if (i > start) rectangles.push({ x: xs[start], y: ys[j], w: xs[i] - xs[start], h: ys[k] - ys[j] });
        start = i + 1;
      }
    }
  }
  return rectangles;
}

function circulation(plan: FloorPlan, a: PlanArchetype) {
  const transit = new Set(a.rooms.filter((r) => ['living', 'hall', 'dining'].includes(r.role)).map((r) => r.id));
  function path(start: string, end: string) {
    const queue = [[start]], seen = new Set([start]);
    for (const route of queue) {
      const node = route.at(-1)!;
      if (node === end) return route;
      if (!transit.has(node)) continue;
      for (const { rooms } of plan.connections) {
        if (!rooms.includes(node)) continue;
        for (const next of rooms) if (next && !seen.has(next)) {
          seen.add(next);
          queue.push([...route, next]);
        }
      }
    }
    return [];
  }
  const meal = transit.has('M') ? 'M' : 'L';
  const entry = path('H', meal);
  const living = path(meal, 'L');
  const kitchen = path(meal, plan.rooms.some((r) => r.id === 'K') ? 'K' : meal);
  const bedrooms = a.rooms.filter((r) => r.role === 'bedroom').map((r) => path(meal, r.id));
  const connected = [entry, living, kitchen, ...bedrooms].every((r) => r.length > 0)
    && bedrooms.every((r) => !r.includes('H'));
  return { public: [...entry, ...living.slice(1)], domestic: [...entry, ...kitchen.slice(1)], private: bedrooms, connected };
}

type Evidence = Pick<FloorPlanProposal, 'plan' | 'details' | 'archetype' | 'metrics' | 'axiomPlan' | 'courtyards'>;
export function auditArchitecturalPlan(input: Evidence): ArchitecturalAudit {
  const { plan, details, archetype: a, metrics: m, axiomPlan: { constraints: c, program: p } } = input;
  const wide = accessible(a, c);
  const host = (id: string) => plan.walls.find((w) => w.id === id)!;
  const role = (id: string | null) => a.rooms.find((r) => r.id === id)?.role;
  const bedroomDoors: Record<string, number> = {};
  const entries = plan.connections.filter((v) => v.rooms.includes(null));
  const entry = entries[0]?.rooms[0];
  let entranceBuffered = entries.length === 1 && entry === 'H';
  for (const r of a.rooms.filter((r) => r.role === 'bedroom')) {
    const external = plan.connections.filter((v) => v.rooms.includes(r.id) && !v.rooms.some((id) =>
      role(id) === 'bathroom' && plan.connections.filter((q) => q.rooms.includes(id)).length === 1));
    bedroomDoors[r.id] = external.length;
    if (!entry || external.some((v) => v.rooms.includes(entry) || v.rooms.includes(null))) entranceBuffered = false;
  }
  let swingCollisions = 0, anchored = true, clearance = true;
  const sectors = plan.openings.map((o) => {
    const w = host(o.wallId), [u, v] = w.axis, [l, r] = o.spanMm;
    const length = Math.hypot(v[0] - u[0], v[1] - u[1]);
    const d = details[o.id];
    if (wide && r - l < 1000) clearance = false;
    const rooms = plan.connections.find((q) => q.openingId === o.id)!.rooms;
    if (rooms.some((id) => ['bedroom', 'study', 'bathroom', 'kitchen'].includes(role(id) ?? ''))) {
      const near = Math.min(l, length - r);
      if (near < 180 || near > 240 || Math.max(l, length - r) < 750) anchored = false;
    }
    return sweep(w, (l + r) / 2, (r - l) / 2, !!d.flip, !!d.reverse);
  });
  for (const [i, sector] of sectors.entries())
    for (const other of sectors.slice(i + 1)) if (mayCollide(sector, other)) swingCollisions++;
  let fragmentedWindows = 0, realFacade = true, furnitureFeasible = true, daylight = true;
  for (const room of plan.rooms) {
    const walls = plan.walls.filter((w) => room.wallBoundary?.wallIds.includes(w.id));
    const panes = (plan.windows ?? []).filter((o) => walls.some((w) => w.id === o.wallId));
    const facades = new Set<string>();
    for (const pane of panes) {
      const wall = host(pane.wallId), [u, v] = wall.axis;
      const vertical = u[0] === v[0];
      if ((vertical && a.buildingType === 'apartment') || wall.thickness !== 200) realFacade = false;
      const midpoint = (pane.spanMm[0] + pane.spanMm[1]) / 2;
      const insideLeft = pointInPolygon(vertical ? [u[0] - 110, u[1] + midpoint] : [u[0] + midpoint, u[1] + 110], room.boundary);
      const line = (vertical ? 'x' : 'y') + insideLeft;
      if (facades.has(line)) fragmentedWindows++;
      facades.add(line);
    }
    const kind = role(room.id);
    const rectangles = clearRectangles(room.boundary);
    const fits = (x: number, y: number) => rectangles.some((r) => r.w >= x && r.h >= y);
    if (wide && (kind === 'hall' || kind === 'bathroom') && !fits(1500, 1500)) clearance = false;
    if (kind === 'bedroom' || kind === 'study' || kind === 'living') {
      if (!panes.length) daylight = false;
      if (kind === 'bedroom' && !fits(2500, 2700)) furnitureFeasible = false;
      if (kind === 'study' && !fits(2400, 2400)) furnitureFeasible = false;
      if (kind === 'living' && !fits(3100, 3000)) furnitureFeasible = false;
      const solid = walls.some((w) => {
        const [u, v] = w.axis;
        const cuts = [...panes, ...plan.openings].filter((o) => o.wallId === w.id).sort((a,b) => a.spanMm[0] - b.spanMm[0]);
        let last = 100;
        for (const o of cuts) {
          if (o.spanMm[0] - last >= 1800) return true;
          last = o.spanMm[1];
        }
        return Math.hypot(v[0] - u[0], v[1] - u[1]) - 100 - last >= 1800;
      });
      if (!solid && kind !== 'living') furnitureFeasible = false;
    }
  }
  const circulationSummary = circulation(plan, a);
  const service = a.rooms.filter((r) => ['bathroom', 'kitchen', 'utility'].includes(r.role));
  const net = plan.rooms.reduce((sum, r) => sum + polygonArea(r.boundary), 0) / 1e6;
  const outdoors = input.courtyards.reduce((sum, r) => sum + polygonArea(r.boundary), 0) / 1e6;
  const envelope = [0, 1].map((i) => Math.max(...plan.walls.flatMap((w) => w.axis.map((pt) => pt[i]))));
  for (const r of input.courtyards) for (const pt of r.boundary.outer)
    for (const i of [0, 1]) envelope[i] = Math.max(envelope[i], pt[i]);
  const checks = {
    'AX-1': realFacade && Math.abs(m.grossAreaM2 + outdoors - envelope[0] * envelope[1] / 1e6) < 1e-6 &&
      (!c.courtyard || outdoors > 0) &&
      (a.buildingType !== 'apartment' || !input.courtyards.length),
    'AX-2': service.every((r) => r.cells.every(([, y]) => y === a.rows.length - 1)) &&
      service.filter((r) => r.role === 'bathroom').length === p.bathrooms &&
      service.some((r) => r.role === 'kitchen') === (c.kitchen !== 'open'),
    'AX-3': circulationSummary.connected && (!c.gallery || m.sightAxes.length > 0),
    'AX-4': entranceBuffered && Object.keys(bedroomDoors).length === p.bedrooms &&
      Object.values(bedroomDoors).every((n) => n === 1),
    'AX-5': anchored, 'AX-6': clearance && !swingCollisions,
    'AX-7': realFacade && daylight && !fragmentedWindows,
    'AX-8': furnitureFeasible && Math.abs(net - m.netAreaM2) < 1e-6 && Math.abs(net / p.areaM2 - 1) <= 0.03 &&
      (!c.study || a.rooms.some((r) => r.role === 'study' && r.name === '工作室')),
  };
  return { checks, bedroomDoors, entranceBuffered, swingCollisions, fragmentedWindows, furnitureFeasible, circulationSummary };
}
