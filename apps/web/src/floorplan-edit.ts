import type { FloorPlan, FloorPlanProposal, Point, Wall } from '@tessora/contracts';
import {
  deriveRoomBoundary,
  detectPlanConflicts,
  recomputeConnections,
  validateNetFloorPlan,
} from '@tessora/spatial';
import type { Draft } from './workspace';

export function generatedDraft(draft: Draft, proposal: FloorPlanProposal, revision: string): Draft {
  const { tile, layout } = draft;
  const plan = { ...proposal.plan, id: draft.plan.id, revision };
  const id = 'all-' + revision;
  return {
    plan,
    details: proposal.details,
    surfaces: draft.surfaces,
    tile,
    layout,
    activeZoneId: id,
    zoneDesigns: { [id]: { tile, layout } },
    zones: [{ id, name: '全部房间', mode: 'independent', tileId: tile.id, roomIds: plan.rooms.map((r) => r.id) }],
  };
}

// Move the entire connected run so a T or cross cannot tear. Transverse
// segments stretch at their attached end and retain centered hosted spans.
export function dragSharedWall(
  plan: FloorPlan,
  id: string,
  delta: Point,
  revision: string,
): FloorPlan | undefined {
  const wall = plan.walls.find((w) => w.id === id);
  if (
    !wall ||
    plan.rooms.filter((r) => r.wallBoundary?.kind === 'wall-loop' && r.wallBoundary.wallIds.includes(id))
      .length !== 2
  )
    return;
  const axis = wall.axis[0][0] === wall.axis[1][0] ? 0 : 1;
  const line = wall.axis[0][axis],
    shift = Math.round(delta[axis]);
  if (!shift || wall.axis[1][axis] !== line) return;
  const nodes = new Set(wall.axis.map((p) => p.join()));
  const attached = (p: Point) => nodes.has(p.join());
  let count = 0;
  while (count !== nodes.size) {
    count = nodes.size;
    for (const w of plan.walls)
      if (w.axis.every((p) => p[axis] === line) && w.axis.some(attached))
        w.axis.forEach((p) => nodes.add(p.join()));
  }
  const move = (p: Point): Point => (!attached(p) ? p : axis === 0 ? [line + shift, p[1]] : [p[0], line + shift]);
  const stretch = new Map<string, number>();
  const walls: Wall[] = [];
  for (const w of plan.walls) {
    const [a, b] = w.axis,
      u = move(a),
      v = move(b);
    if (u !== a || v !== b) {
      if (a[axis] !== b[axis]) {
        if (a[1 - axis] !== b[1 - axis] || Math.sign(v[axis] - u[axis]) !== Math.sign(b[axis] - a[axis])) return;
        const length = Math.abs(u[axis] - v[axis]);
        if (length < 400) return;
        const change = (length - Math.abs(a[axis] - b[axis])) / 2;
        if (
          [...plan.openings, ...(plan.windows ?? [])].some(
            (o) => o.wallId === w.id && (o.spanMm[0] + change < 150 || o.spanMm[1] + change > length - 150),
          )
        )
          return;
        stretch.set(w.id, change);
      }
      walls.push({ ...w, axis: [u, v] });
    } else walls.push(w);
  }
  const rooms = [];
  for (const r of plan.rooms) {
    const boundary = deriveRoomBoundary(r, walls);
    if (!boundary.ok) return;
    rooms.push({ ...r, boundary: boundary.value });
  }
  function reposition<T extends FloorPlan['openings'][number]>(o: T): T {
    const d = stretch.get(o.wallId);
    return d ? { ...o, spanMm: [o.spanMm[0] + d, o.spanMm[1] + d] } : o;
  }
  const next = {
    ...plan,
    revision,
    walls,
    rooms,
    openings: plan.openings.map(reposition),
    windows: plan.windows?.map(reposition),
  };
  const result = { ...next, connections: recomputeConnections(next) };
  if (!validateNetFloorPlan(result).ok || detectPlanConflicts(result).length) return;
  return result;
}
