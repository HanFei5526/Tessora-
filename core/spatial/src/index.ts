import type {
  DomainInput, EffectiveTilingDomain, EngineResult, FloorPlan, MultiPolygon, Polygon, ValidationResult,
} from '@tessora/contracts';
import type { GeometryAdapter } from '@tessora/geometry-adapter';
import { validateNetFloorPlan } from './validation';
import { validateNetPolygon } from './polygon';
import { deriveRoomBoundary } from './hybrid';
import { wallPieces } from './wall-footprints';
export { wallPieces } from './wall-footprints';
export { validateNetFloorPlan } from './validation';

export interface SpatialEngine {
  validatePlan(input: unknown): ValidationResult<FloorPlan>;
  buildDomain(input: DomainInput): Promise<EngineResult<EffectiveTilingDomain>>;
}

function invalid(code: string, path: string, message: string): EngineResult<never> {
  return { ok: false, kind: 'invalid', issues: [{ code, path, message }] };
}

function unionSurfaces(
  adapter: GeometryAdapter,
  policyId: string,
  polygons: readonly Polygon[],
): EngineResult<MultiPolygon> {
  if (polygons.length === 0) return { ok: true, value: [] };
  let current: MultiPolygon = [polygons[0]];
  for (let i = 1; i < polygons.length; i++) {
    const merged = adapter.boolean({
      policyId, operation: 'union', subject: current, clip: [polygons[i]],
    });
    if (!merged.ok) return merged;
    current = merged.value;
  }
  return { ok: true, value: current };
}

function areRoomsConnected(
  roomIds: readonly string[],
  connections: readonly { readonly openingId: string; readonly rooms: readonly [string, string | null] }[],
): boolean {
  if (roomIds.length <= 1) return true;
  const target = new Set(roomIds);
  const adj = new Map<string, string[]>();
  for (const id of roomIds) adj.set(id, []);
  for (const conn of connections) {
    const [a, b] = conn.rooms;
    if (b !== null && target.has(a) && target.has(b)) {
      adj.get(a)?.push(b);
      adj.get(b)?.push(a);
    }
  }
  const visited = new Set<string>([roomIds[0]]);
  const queue = [roomIds[0]];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const next of adj.get(cur) ?? []) {
      if (!visited.has(next)) { visited.add(next); queue.push(next); }
    }
  }
  return visited.size === target.size;
}

export function createNetSpatialEngine(adapter: GeometryAdapter): SpatialEngine {
  return {
    validatePlan: validateNetFloorPlan,
    async buildDomain(input) {
      const plan = validateNetFloorPlan(input.plan);
      if (!plan.ok) return { ok: false, kind: 'invalid', issues: plan.issues };
      if (input.zone.mode !== 'independent' || input.zone.roomIds.length !== 1) {
        return { ok: false, kind: 'unsupported', issues: [{
          code: 'single-net-room', path: 'zone', message: 'Select one room in an independent zone.',
        }] };
      }
      const room = plan.value.rooms.find(({ id }) => id === input.zone.roomIds[0]);
      if (!room) return invalid('unknown-room', 'zone.roomIds', 'The selected room is missing.');

      const boundary = deriveRoomBoundary(room, plan.value.walls);
      if (!boundary.ok) return { ok: false, kind: 'invalid', issues: boundary.issues };
      const clip = plan.value.elements.filter(({ role }) => role === 'confirmed-exclusion').map(({ footprint }) => footprint);
      const result = adapter.boolean({
        policyId: input.policyId, operation: 'difference', subject: [boundary.value], clip,
      });
      if (!result.ok) return result;
      return { ok: true, value: {
        planId: plan.value.id,
        spaceRevision: plan.value.revision,
        designRevision: input.designRevision,
        zoneId: input.zone.id,
        policyId: input.policyId,
        surface: result.value,
      } };
    },
  };
}

export function createSpatialEngine(adapter: GeometryAdapter): SpatialEngine {
  return {
    validatePlan: validateNetFloorPlan,
    async buildDomain(input) {
      const plan = validateNetFloorPlan(input.plan);
      if (!plan.ok) return { ok: false, kind: 'invalid', issues: plan.issues };
      const { zone } = input;
      if (zone.roomIds.length === 0) {
        return invalid('empty-zone-rooms', 'zone.roomIds', '铺设区域至少需要关联一个房间。');
      }

      const derivedRooms: Polygon[] = [];
      for (const roomId of zone.roomIds) {
        const room = plan.value.rooms.find(({ id }) => id === roomId);
        if (!room) return invalid('unknown-room', 'zone.roomIds', `未找到房间 ${roomId}。`);
        const boundary = deriveRoomBoundary(room, plan.value.walls);
        if (!boundary.ok) return { ok: false, kind: 'invalid', issues: boundary.issues };
        derivedRooms.push(boundary.value);
      }

      const roomSet = new Set(zone.roomIds);
      const allowedConns = zone.connectionIds ? new Set(zone.connectionIds) : undefined;
      const activeConnections = plan.value.connections.filter(conn =>
        conn.rooms[1] !== null && roomSet.has(conn.rooms[0]) && roomSet.has(conn.rooms[1])
        && (!allowedConns || allowedConns.has(conn.openingId)));

      if (zone.mode === 'continuous' && zone.roomIds.length > 1 && !areRoomsConnected(zone.roomIds, activeConnections)) {
        return invalid('disconnected-continuous-zone', 'zone.roomIds', '连续通铺需要通过已确认的门洞连接所选房间。');
      }

      // A user-drawn boundary explicitly selects doorway floor, even for a single room.
      // Include only adjacent threshold geometry; the boundary below limits its extent.
      const thresholds = zone.boundary
        ? plan.value.connections.filter(conn => conn.rooms.some(id => id !== null && roomSet.has(id)) && (!allowedConns || allowedConns.has(conn.openingId)))
        : zone.mode === 'continuous' ? activeConnections : [];
      const pieces = [...derivedRooms, ...thresholds.map(conn => conn.threshold)];
      const unioned = unionSurfaces(adapter, input.policyId, pieces);
      if (!unioned.ok) return unioned;

      let surface = unioned.value;
      if (zone.boundary) {
        const boundaryIssues = validateNetPolygon(zone.boundary, 'zone.boundary');
        if (boundaryIssues.length > 0) return { ok: false, kind: 'invalid', issues: boundaryIssues };
        const clipped = adapter.boolean({
          policyId: input.policyId, operation: 'intersection', subject: surface, clip: [zone.boundary],
        });
        if (!clipped.ok) return clipped;
        if (clipped.value.length === 0) {
          return invalid('empty-zone-domain', 'zone.boundary', '所绘制的铺设区域与选定房间净面没有有效交集。');
        }
        surface = clipped.value;
      }

      const exclusions = [
        ...plan.value.walls.flatMap(wall => wallPieces(wall, plan.value)),
        ...plan.value.elements.filter(({ role }) => role === 'confirmed-exclusion').map(({ footprint }) => footprint),
      ];
      const result = exclusions.length > 0
        ? adapter.boolean({ policyId: input.policyId, operation: 'difference', subject: surface, clip: exclusions })
        : { ok: true as const, value: surface };
      if (!result.ok) return result;
      if (result.value.length === 0) {
        return invalid('empty-domain', 'domain.surface', '扣除墙体与排除区后没有可铺贴面积。');
      }

      return { ok: true, value: {
        planId: plan.value.id,
        spaceRevision: plan.value.revision,
        designRevision: input.designRevision,
        zoneId: zone.id,
        policyId: input.policyId,
        surface: result.value,
      } };
    },
  };
}

export {
  recognizeWallRooms, addWallSegment, convertRoomMode, createWallLoopRoom, deriveRoomBoundary, detectPlanConflicts,
  openingFootprint, placeOpening, recomputeConnections, rectangle, removeOpening, removeWall, updateRectangularRoom, updateWallProperties,
} from './hybrid';
export type { PlanIssue, RectangularRoomInput } from './hybrid';
export { extractWallLoops, planarizeWalls } from './wall-network';
export { ensureCCW, pointInPolygon, polygonArea, ringCentroid, segmentsIntersect, validateNetPolygon } from './polygon';
export { doorwayFloorTargets } from './doorway';
export type { DoorwayFloorTarget } from './doorway';
