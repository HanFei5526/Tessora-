import type {
  FloorPlan,
  FloorPlanProposal,
  Opening,
  PlanArchetype,
  Point,
  Room,
  Wall,
  WallWindow,
} from '@tessora/contracts';
import { deriveRoomBoundary, recomputeConnections, validateNetFloorPlan } from '@tessora/spatial';
import { exteriorMm, partitionMm, type solveGrid } from './solver';

// A quarter disc is contained in both its axis-aligned box and its
// hinge-centred disc. Only accept pairs proven disjoint, including the arc
// between samples used by the workbench. Grid walls run east or north.
const frame = 45;
export function sweep(wall: Wall, center: number, half: number, flip: boolean, reverse: boolean) {
  const [[x, y], [u]] = wall.axis;
  const radius = 2 * (half - frame);
  const sign = flip ? -1 : 1;
  const hinge = center + (reverse ? 1 : -1) * radius / 2;
  const normal = sign * wall.thickness / 2;
  const hx = x + (u === x ? -normal : hinge);
  const hy = y + (u === x ? hinge : normal);
  const along = reverse ? -radius : radius;
  const endX = hx + (u === x ? -sign * radius : along);
  const endY = hy + (u === x ? along : sign * radius);
  return { hx, hy, radius, left: Math.min(hx, endX), right: Math.max(hx, endX),
    bottom: Math.min(hy, endY), top: Math.max(hy, endY) };
}

export function mayCollide(a: ReturnType<typeof sweep>, b: ReturnType<typeof sweep>) {
  const left = Math.max(a.left, b.left), right = Math.min(a.right, b.right);
  const bottom = Math.max(a.bottom, b.bottom), top = Math.min(a.top, b.top);
  if (left >= right || bottom >= top) return false;
  return [a, b].every(({ hx, hy, radius }) =>
    Math.hypot(Math.max(left - hx, 0, hx - right), Math.max(bottom - hy, 0, hy - top)) < radius,
  );
}

export function compilePlan(a: PlanArchetype, grid: ReturnType<typeof solveGrid>, wide: boolean) {
  const { x, y } = grid;
  const cells = new Map(a.rooms.flatMap((r) => r.cells.map((c) => [c.join(), r.id] as const)));
  const owner = (i: number, j: number) => cells.get([i, j].join()) ?? null;
  const edges: { wall: Wall; left: string | null; right: string | null; length: number }[] = [];
  // Extend only runs with identical owners on both faces. Changes of
  // ownership retain every T-junction and thickness transition.
  function add(start: Point, end: Point, left: string | null, right: string | null) {
    if (left === right) return;
    const previous = edges.find((e) => e.left === left && e.right === right &&
      e.wall.axis[1][0] === start[0] && e.wall.axis[1][1] === start[1] &&
      (e.wall.axis[0][0] === start[0]) === (start[0] === end[0]));
    if (previous) {
      previous.wall = { ...previous.wall, axis: [previous.wall.axis[0], end] };
      previous.length += end[0] - start[0] + end[1] - start[1];
      return;
    }
    const wall: Wall = { id: 'wall-' + edges.length, axis: [start, end], thickness: left && right ? partitionMm : exteriorMm };
    edges.push({ wall, left, right, length: end[0] - start[0] + end[1] - start[1] });
  }
  x.forEach((u, i) =>
    y.forEach((v, j) => {
      if (i + 1 < x.length) add([u, v], [x[i + 1], v], owner(i, j), owner(i, j - 1));
      if (j + 1 < y.length) add([u, v], [u, y[j + 1]], owner(i - 1, j), owner(i, j));
    }),
  );
  const walls = edges.map((e) => e.wall);
  const details: Record<string, FloorPlanProposal['details'][string]> = {};
  const rooms = a.rooms.map(({ id, name }) => {
    const wallIds = edges.filter((e) => e.left === id || e.right === id).map((e) => e.wall.id);
    const room: Room = {
      id,
      name,
      wallBoundary: { kind: 'wall-loop', wallIds },
      boundary: { outer: [], holes: [] },
    };
    const boundary = deriveRoomBoundary(room, walls);
    if (!boundary.ok) throw Error(name + boundary.issues[0].message);
    details[id] = { height: 2800, base: 0 };
    return { ...room, boundary: boundary.value };
  });
  const occupied = new Set<string>();
  const sweeps: ReturnType<typeof sweep>[] = [];
  const openings: Opening[] = [];
  const width = wide ? 1000 : 900;
  const corner = new Set(a.rooms.filter((r) =>
    ['bedroom', 'study', 'bathroom', 'kitchen', 'utility'].includes(r.role)).map((r) => r.id));
  function place(index: number): boolean {
    if (index === a.openings.length) return true;
    const { id, between: [from, to], anchor, alignAxisId } = a.openings[index];
    const half = (to ? width : 1050) / 2;
    const hosts = edges.filter(({ left, right, wall, length }) =>
      !occupied.has(wall.id) && length >= 2 * half + (to && corner.has(to) ? 950 : 400) &&
      ((left === from && right === to) || (right === from && left === to)) &&
      (to || wall.axis[0][1] === y[y.length - 1] && wall.axis[1][1] === y[y.length - 1]))
      .sort((l, r) => r.length - l.length);
    for (const edge of hosts) {
      const { wall, length } = edge;
      const margin = half + 200;
      const centers = [margin, length - margin];
      if (anchor === 'end') centers.reverse();
      if (!to || (anchor === 'center' && !corner.has(to))) centers.unshift(length / 2);
      const preferred = edge.right === (to ?? from);
      for (const center of alignAxisId ? [length / 2] : centers)
        for (const flip of to ? [preferred, !preferred] : [preferred])
          for (const reverse of [center > length / 2, center <= length / 2]) {
            const sector = sweep(wall, center, half, flip, reverse);
            if (sweeps.some((other) => mayCollide(other, sector))) continue;
            occupied.add(wall.id);
            sweeps.push(sector);
            openings.push({ id, wallId: wall.id, spanMm: [center - half, center + half] });
            details[id] = { height: 2100, frame, flip, reverse };
            if (place(index + 1)) return true;
            occupied.delete(wall.id);
            sweeps.pop();
            openings.pop();
          }
    }
    return false;
  }
  if (!place(0)) throw new RangeError('门洞净距或开启方向不可行');
  const windows: WallWindow[] = [];
  for (const room of rooms) {
    const role = a.rooms.find((r) => r.id === room.id)!.role;
    // A deep corner studio may have a longer side wall. Preserve the
    // north light of the work bay before ranking continuous lengths.
    const facadeRank = (edge: typeof edges[number]) => {
      const north = edge.wall.axis.every((pt) => pt[1] === y[y.length - 1]);
      const south = edge.wall.axis.every((pt) => pt[1] === 0);
      if (role === 'study' && north) return 2;
      if (role === 'bedroom' && south) return 1;
      return 0;
    };
    const facades = edges.filter((e) =>
      e.wall.thickness === exteriorMm && room.wallBoundary!.wallIds.includes(e.wall.id) &&
      !occupied.has(e.wall.id) && (a.buildingType === 'detached' || e.wall.axis[0][1] === e.wall.axis[1][1]))
      .sort((l, r) => facadeRank(r) - facadeRank(l) || r.length - l.length);
    const used = new Set<string>();
    for (const { wall, length, left } of facades) {
      const facing = (wall.axis[0][0] === wall.axis[1][0] ? 'v' : 'h') + Boolean(left);
      if (used.has(facing)) continue;
      used.add(facing);
      const living = role === 'living' || role === 'dining';
      const wet = role === 'bathroom' || role === 'utility';
      const half = Math.min(living ? 2100 : wet ? 450 : 1100, Math.floor(length * 0.36));
      windows.push({
        id: 'window-' + wall.id, wallId: wall.id, spanMm: [length / 2 - half, length / 2 + half],
        sillMm: living ? 300 : wet ? 1400 : 900, heightMm: living ? 2100 : wet ? 900 : 1400,
      });
      if (!living) break;
    }
  }
  const base: FloorPlan = {
    id: a.id,
    revision: 'generated-1',
    rooms,
    walls,
    windows,
    openings,
    elements: [],
    connections: [],
    frame: { unit: 'mm', origin: [0, 0], axes: 'x-right-y-up', angle: 'degrees-counterclockwise' },
  };
  const plan = { ...base, connections: recomputeConnections(base) };
  const validated = validateNetFloorPlan(plan);
  if (!validated.ok) throw Error(validated.issues[0].message);
  if (
    plan.connections.length !== openings.length ||
    plan.connections.some((c, i) => !c.rooms.every((r) => a.openings[i].between.includes(r)))
  )
    throw Error('门洞连接不匹配');
  return { plan, details };
}
