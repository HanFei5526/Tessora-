import type { FloorPlan, Id, Opening, Point, Polygon, Room, ValidationResult, Wall } from '@tessora/contracts';

type WallIds = readonly [south: Id, east: Id, north: Id, west: Id];

export function rectangle(origin: Point, width: number, height: number): Polygon {
  const [x, y] = origin;
  return { outer: [[x, y], [x + width, y], [x + width, y + height], [x, y + height]], holes: [] };
}

function invalid(path: string, message: string): ValidationResult<never> {
  return { ok: false, issues: [{ code: 'invalid-wall-model', path, message }] };
}

export function deriveRoomBoundary(room: Room, walls: readonly Wall[]): ValidationResult<Polygon> {
  if (!room.wallBoundary) return { ok: true, value: room.boundary };
  if (room.wallBoundary.kind !== 'rectangular-wall-axes' || !Array.isArray(room.wallBoundary.wallIds)
      || room.wallBoundary.wallIds.length !== 4 || new Set(room.wallBoundary.wallIds).size !== 4) {
    return invalid('room.wallBoundary', '矩形墙组需要四道不同的墙。');
  }
  const [south, east, north, west] = room.wallBoundary.wallIds.map(id => walls.find(wall => wall.id === id));
  if (!south || !east || !north || !west) return invalid('room.wallBoundary', '房间引用的墙体缺失。');
  const group = [south, east, north, west];
  const closed = group.every((wall, i) => {
    const end = wall.axis[1];
    const start = group[(i + 1) % 4].axis[0];
    return end[0] === start[0] && end[1] === start[1];
  });
  const [x, y] = south.axis[0];
  const right = south.axis[1][0];
  const top = east.axis[1][1];
  if (!closed || south.axis[1][1] !== y || east.axis[1][0] !== right
      || north.axis[1][1] !== top || west.axis[0][0] !== x || right <= x || top <= y
      || group.some(wall => !Number.isFinite(wall.thickness) || wall.thickness <= 0)) {
    return invalid('walls', '墙轴线须组成闭合的逆时针矩形，墙厚须为正数。');
  }
  const leftFace = x + west.thickness / 2;
  const lowerFace = y + south.thickness / 2;
  const width = right - east.thickness / 2 - leftFace;
  const height = top - north.thickness / 2 - lowerFace;
  if (width <= 0 || height <= 0) return invalid('walls.thickness', '墙厚使房间没有可用净面。');
  return { ok: true, value: rectangle([leftFace, lowerFace], width, height) };
}

export interface RectangularRoomInput {
  readonly id: Id;
  readonly origin: Point;
  readonly width: number;
  readonly height: number;
  readonly thickness: number;
  readonly southOpening?: { readonly offset: number; readonly width: number };
}

/** Width and height reference the wall axes when thickness is positive. */
export function updateRectangularRoom(
  plan: FloorPlan, input: RectangularRoomInput, revision: string,
): ValidationResult<FloorPlan> {
  const { id, origin, width, height, thickness, southOpening } = input;
  if (![...origin, width, height, thickness, origin[0] + width, origin[1] + height].every(Number.isFinite) || width <= 0 || height <= 0 || thickness < 0) {
    return invalid('dimensions', '请输入有限坐标、正数长宽及非负墙厚。');
  }
  const oldRoom = plan.rooms.find(room => room.id === id);
  const previousIds = oldRoom?.wallBoundary?.wallIds ?? [];
  const oldOpeningIds = new Set(plan.openings.filter(opening => previousIds.some(wall => wall === opening.wallId)).map(item => item.id));
  const walls = plan.walls.filter(wall => !previousIds.some(id => id === wall.id));
  const openings = plan.openings.filter(opening => !oldOpeningIds.has(opening.id));
  const connections = plan.connections.filter(item => !oldOpeningIds.has(item.openingId));
  const axisBoundary = rectangle(origin, width, height);
  let room: Room = { id, boundary: axisBoundary };
  if (thickness > 0) {
    const wallIds: WallIds = [id + '-south', id + '-east', id + '-north', id + '-west'];
    const group = wallIds.map((id, index): Wall => ({
      id, thickness, axis: [axisBoundary.outer[index], axisBoundary.outer[(index + 1) % 4]],
    }));
    room = { ...room, wallBoundary: { kind: 'rectangular-wall-axes', wallIds } };
    const boundary = deriveRoomBoundary(room, group);
    if (!boundary.ok) return boundary;
    room = { ...room, boundary: boundary.value };
    walls.push(...group);
    if (southOpening) {
      const { offset, width: gap } = southOpening;
      if (![offset, gap].every(Number.isFinite) || gap <= 0 || offset < thickness / 2
          || offset + gap > width - thickness / 2) {
        return invalid('southOpening', '门洞须落在南墙内侧两端之间，并保留完整墙角。');
      }
      const opening: Opening = { id: id + '-door', wallId: wallIds[0], spanMm: [offset, offset + gap] };
      openings.push(opening);
      connections.push({
        openingId: opening.id, rooms: [id, null],
        threshold: rectangle([origin[0] + offset, origin[1] - thickness / 2], gap, thickness),
      });
    }
  }
  const rooms = oldRoom ? plan.rooms.map(previous => previous.id === id ? room : previous) : [...plan.rooms, room];
  return { ok: true, value: { ...plan, revision, rooms, walls, openings, connections } };
}
