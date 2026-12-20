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
function sweep(wall: Wall, center: number, half: number, flip: boolean, reverse: boolean) {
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

function mayCollide(a: ReturnType<typeof sweep>, b: ReturnType<typeof sweep>) {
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
  // Canonical east/north directed edges. Even a long straight run is split at every grid node.
  function add(start: Point, end: Point, left: string | null, right: string | null) {
    if (left === right) return;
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
  const aligned = new Map<string, { axis: number; coordinate: number }>();
  const sweeps: ReturnType<typeof sweep>[] = [];
  const openings = a.openings.map(({ id, between: [from, to], alignAxisId }): Opening => {
    const shared = alignAxisId && aligned.get(alignAxisId);
    const half = wide || !to ? 525 : 450;
    const edge = edges
      .filter(({ wall, left, right }) => {
        if (occupied.has(wall.id)) return false;
        if (!((left === from && right === to) || (left === to && right === from))) return false;
        const [start, end] = wall.axis;
        const axis = start[0] === end[0] ? 1 : 0;
        if (!to && axis !== 1) return false;
        return !shared || (axis === shared.axis && start[axis] + half + 200 <= shared.coordinate &&
          shared.coordinate <= end[axis] - half - 200);
      })
      .sort((l, r) => r.length - l.length)[0];
    if (!edge) throw Error('缺少门洞宿主墙 ' + id);
    const { wall, length } = edge;
    const axis = wall.axis[0][0] === wall.axis[1][0] ? 1 : 0;
    const base = wall.axis[0][axis];
    const mid = shared ? shared.coordinate - base : length / 2;
    const margin = half + 200;
    if (mid < margin || mid > length - margin) throw Error('角部墙垛不足');
    if (alignAxisId) aligned.set(alignAxisId, { axis, coordinate: base + mid });
    occupied.add(wall.id);
    // Keep the entrance inward and all declared sight lines fixed.
    const preferred = edge.right === (to ?? from);
    const centers = alignAxisId ? [mid] : [mid, margin, length - margin];
    for (const flip of to ? [preferred, !preferred] : [preferred])
      for (const center of centers)
        for (const reverse of [axis === 1 ? !flip : flip, axis === 1 ? flip : !flip]) {
          const sector = sweep(wall, center, half, flip, reverse);
          if (sweeps.some((other) => mayCollide(other, sector))) continue;
          sweeps.push(sector);
          details[id] = { height: 2100, frame, flip, reverse };
          return { id, wallId: wall.id, spanMm: [center - half, center + half] };
        }
    throw Error('门扇开启干涉 ' + id);
  });
  const windows: WallWindow[] = [];
  for (const room of rooms) {
    const facades = edges
      .filter(
        (e) =>
          e.wall.thickness === exteriorMm && room.wallBoundary!.wallIds.includes(e.wall.id) && !occupied.has(e.wall.id),
      )
      .sort((l, r) => r.length - l.length);
    // A through living space can have windows on opposite facades.
    for (const { wall, length } of facades) {
      const half = Math.min(room.id === 'S' || room.id === 'D' ? 450 : 1050, Math.floor(length * 0.32));
      windows.push({
        id: 'window-' + wall.id,
        wallId: wall.id,
        spanMm: [length / 2 - half, length / 2 + half],
        sillMm: 900,
        heightMm: 1400,
      });
      if (room.id !== 'L') break;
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
