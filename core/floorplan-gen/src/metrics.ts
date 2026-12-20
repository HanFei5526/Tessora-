import type { FloorPlan, FloorPlanMetrics, PlanArchetype } from '@tessora/contracts';
import { polygonArea } from '@tessora/spatial';

export function measurePlan(plan: FloorPlan, a: PlanArchetype, grossAreaM2: number, courtyardAreaM2: number): FloorPlanMetrics {
  const rooms = plan.rooms.map(({ id, boundary, wallBoundary }) => {
    const extent = (i: number) => {
      const values = boundary.outer.map((pt) => pt[i]);
      return Math.max(...values) - Math.min(...values);
    };
    return {
      id,
      role: a.rooms.find((r) => r.id === id)!.role,
      areaM2: polygonArea(boundary) / 1e6,
      widthMm: extent(0),
      depthMm: extent(1),
      windowIds: (plan.windows ?? []).filter((w) => wallBoundary?.wallIds.includes(w.wallId)).map((w) => w.id),
    };
  });
  const area = (rs: typeof rooms) => rs.reduce((sum, r) => sum + r.areaM2, 0);
  const netAreaM2 = area(rooms);
  // Two parallel doors on the same centerline across one common room.
  const doors = plan.openings.map((o) => {
    const [u, v] = plan.walls.find((w) => w.id === o.wallId)!.axis;
    const axis = u[0] === v[0] ? 0 : 1;
    return {
      id: o.id,
      axis,
      pos: u[axis],
      line: u[1 - axis] + (o.spanMm[0] + o.spanMm[1]) / 2,
      rooms: plan.connections.find((c) => c.openingId === o.id)!.rooms,
    };
  });
  const sightAxes = doors.flatMap((d, i) =>
    doors
      .slice(i + 1)
      .filter(
        (e) =>
          d.axis === e.axis &&
          d.pos !== e.pos &&
          Math.abs(d.line - e.line) < 1 &&
          d.rooms.some((r) => r && e.rooms.includes(r)),
      )
      .map((e) => ({ openingIds: [d.id, e.id], lengthMm: Math.abs(d.pos - e.pos) })),
  );
  const corridorAreaM2 = a.corridorBoxes?.length
    ? (a.corridorBoxes.reduce((sum, [x, y, u, v]) => sum + (u - x) * (v - y), 0) / 1e6) * (netAreaM2 / grossAreaM2)
    : area(rooms.filter((r) => r.role === 'hall'));
  return {
    grossAreaM2, courtyardAreaM2,
    netAreaM2,
    rooms,
    sightAxes,
    corridorRatio: corridorAreaM2 / netAreaM2,
    daylightRatio: area(rooms.filter((r) => r.windowIds.length > 0)) / netAreaM2,
  };
}
