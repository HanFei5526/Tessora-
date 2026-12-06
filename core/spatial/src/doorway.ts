import type { FloorPlan, Point, TilingZone } from '@tessora/contracts';
import { openingFootprint } from './hybrid';
import { pointInPolygon } from './polygon';

export interface DoorwayFloorTarget {
  readonly openingId: string;
  readonly roomId: string;
  readonly faceCenter: Point;
  readonly inward: Point;
  readonly floorPoint: Point;
}

const midpoint = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

export function doorwayFloorTargets(plan: FloorPlan, zone: TilingZone): DoorwayFloorTarget[] {
  return plan.connections.flatMap(connection => {
    const opening = plan.openings.find(item => item.id === connection.openingId);
    if (!opening) return [];
    const wall = plan.walls.find(item => item.id === opening.wallId);
    const footprint = wall && openingFootprint(wall, opening.spanMm);
    if (!footprint) return [];
    const [a, b, c, d] = footprint.outer;
    const faces = [midpoint(a, b), midpoint(c, d)];
    return faces.flatMap((faceCenter, index) => {
      const otherFace = faces[1 - index];
      const dx = faceCenter[0] - otherFace[0], dy = faceCenter[1] - otherFace[1];
      const thickness = Math.hypot(dx, dy);
      if (thickness <= 0) return [];
      const inward: Point = [dx / thickness, dy / thickness];
      // Sample just inside the room-side face, separately from the threshold surface.
      const floorPoint: Point = [faceCenter[0] + inward[0], faceCenter[1] + inward[1]];
      const room = plan.rooms.find(item => connection.rooms.includes(item.id) && zone.roomIds.includes(item.id)
        && pointInPolygon(floorPoint, item.boundary));
      return room ? [{ openingId: connection.openingId, roomId: room.id, faceCenter, inward, floorPoint }] : [];
    });
  });
}
