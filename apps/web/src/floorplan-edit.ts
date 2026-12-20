import type { FloorPlan, FloorPlanProposal, Point, Wall } from '@tessora/contracts';
import {
  deriveRoomBoundary,
  detectPlanConflicts,
  recomputeConnections,
  validateNetFloorPlan,
} from '@tessora/spatial';
import type { Draft } from './workspace';
import { buildProposalScene } from './floorplan-furnish';

export function generatedDraft(draft: Draft, proposal: FloorPlanProposal, revision: string): Draft {
  const { tile, layout } = draft;
  const plan = { ...proposal.plan, id: draft.plan.id, revision };
  const id = 'all-' + revision;
  return {
    plan,
    details: proposal.details,
    scene: buildProposalScene({ ...proposal, plan }, revision),
    surfaces: draft.surfaces,
    tile,
    layout,
    activeZoneId: id,
    zoneDesigns: { [id]: { tile, layout } },
    zones: [{ id, name: '全部房间', mode: 'independent', tileId: tile.id, roomIds: plan.rooms.map((r) => r.id) }],
  };
}

// Move the entire connected run so a T or cross cannot tear. Transverse
// segments stretch at their attached end and retain corner-anchored doors and centered windows.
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
        const previous = Math.abs(a[axis] - b[axis]);
        // A segment between two T nodes is only part of a continuous
        // wall. Protect the joint rather than imposing a whole-wall minimum.
        const internal = w.axis.every(p => plan.walls.some(other =>
          other.id !== w.id && other.axis.some(q => q.join() === p.join()) &&
          other.axis[0][1-axis] === other.axis[1][1-axis]));
        if (length < Math.min(previous, internal ? 200 : 400)) return;
        for (const o of [...plan.openings, ...(plan.windows ?? [])]) {
          if (o.wallId !== w.id) continue;
          const [l, r] = o.spanMm;
          const near = Math.min(l, previous - r);
          const anchored = !('sillMm' in o) && near >= 180 && near <= 240 && Math.max(l, previous - r) >= 750;
          const change = (length - previous) * (anchored ? (near === l ? 0 : 1) : 0.5);
          if (l + change < 150 || r + change > length - 150) return;
          if (anchored && Math.max(l + change, length - r - change) < 750) return;
          stretch.set(o.id, change);
        }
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
    const d = stretch.get(o.id);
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
