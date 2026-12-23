import type {
  DomainInput, EffectiveTilingDomain, EngineResult, FloorPlan, Id, MultiPolygon, Polygon, Room, ValidationResult,
} from '@tessora/contracts';
import type { GeometryAdapter } from '@tessora/geometry-adapter';
import { validateNetFloorPlan } from './validation';
import { polygonArea, polygonsOverlap, validateNetPolygon } from './polygon';
import { deriveRoomBoundary, outerWallEnvelope, recomputeConnections } from './hybrid';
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

export interface ClipOverlappingRoomsOptions {
  readonly priorityRoomId?: Id;
  readonly revision: string;
  readonly makeId: () => string;
}

export interface ClipOverlappingRoomsResult {
  readonly plan: FloorPlan;
  readonly clippedRoomIds: readonly Id[];
  readonly removedRoomIds: readonly Id[];
  readonly splitRoomIds: readonly Id[];
}

function sameRingCoords(a: readonly (readonly [number, number])[], b: readonly (readonly [number, number])[]): boolean {
  if (a.length !== b.length) return false;
  return a.every(([ax, ay]) => b.some(([bx, by]) => Math.hypot(ax - bx, ay - by) <= 0.5));
}

/**
 * Resolves room-overlap conflicts via exact boolean difference (subject \ clip).
 * - If priorityRoomId is provided, that room acts as the cutter against overlapping rooms.
 * - Otherwise, for each overlapping pair, the smaller (or wall-backed) room cuts out of the larger room
 *   so interior islands become exact holes rather than erasing the smaller room.
 */
export function clipOverlappingRooms(
  plan: FloorPlan,
  adapter: GeometryAdapter,
  policyId: string,
  options: ClipOverlappingRoomsOptions,
): EngineResult<ClipOverlappingRoomsResult> {
  const rooms: Room[] = plan.rooms.map(r => ({ ...r }));
  const clippedSet = new Set<Id>();
  const removedSet = new Set<Id>();
  const splitSet = new Set<Id>();

  const clipPolyFor = (room: Room): Polygon => {
    if (room.wallBoundary) {
      const env = outerWallEnvelope(room, plan.walls);
      if (env) return { outer: env, holes: [] };
    }
    return room.boundary;
  };

  const chooseVictimIndex = (i: number, j: number): { keeperIdx: number; victimIdx: number } => {
    const a = rooms[i];
    const b = rooms[j];
    if (options.priorityRoomId) {
      if (a.id === options.priorityRoomId) return { keeperIdx: i, victimIdx: j };
      if (b.id === options.priorityRoomId) return { keeperIdx: j, victimIdx: i };
    }
    // Prefer preserving the smaller room (e.g. interior island) and cutting it out of the larger enclosing room.
    const areaA = polygonArea(a.boundary);
    const areaB = polygonArea(b.boundary);
    if (Math.abs(areaA - areaB) > 100) {
      return areaA < areaB ? { keeperIdx: i, victimIdx: j } : { keeperIdx: j, victimIdx: i };
    }
    if (Boolean(a.wallBoundary) !== Boolean(b.wallBoundary)) {
      return a.wallBoundary ? { keeperIdx: i, victimIdx: j } : { keeperIdx: j, victimIdx: i };
    }
    return { keeperIdx: j, victimIdx: i };
  };

  let guard = 0;
  let changed = true;
  while (changed && guard < 64) {
    changed = false;
    guard++;
    outer: for (let i = 0; i < rooms.length; i++) {
      for (let j = i + 1; j < rooms.length; j++) {
        if (!polygonsOverlap(rooms[i].boundary, rooms[j].boundary)) continue;
        const { keeperIdx, victimIdx } = chooseVictimIndex(i, j);
        const keeper = rooms[keeperIdx];
        const victim = rooms[victimIdx];
        const diff = adapter.boolean({
          policyId,
          operation: 'difference',
          subject: [victim.boundary],
          clip: [clipPolyFor(keeper)],
        });
        if (!diff.ok) return diff;

        const validPieces = diff.value
          .filter(poly => polygonArea(poly) > 100 && validateNetPolygon(poly, 'room.boundary').length === 0)
          .sort((u, v) => polygonArea(v) - polygonArea(u));

        if (validPieces.length === 0) {
          rooms.splice(victimIdx, 1);
          removedSet.add(victim.id);
        } else {
          const primary = validPieces[0];
          const outerUnchanged = sameRingCoords(primary.outer, victim.boundary.outer);
          const updatedVictim: Room = {
            id: victim.id,
            ...(victim.name ? { name: victim.name } : {}),
            ...(victim.wallBoundary && outerUnchanged ? { wallBoundary: victim.wallBoundary } : {}),
            boundary: primary,
          };
          rooms[victimIdx] = updatedVictim;
          clippedSet.add(victim.id);
          if (validPieces.length > 1) {
            for (let k = 1; k < validPieces.length; k++) {
              const splitId = options.makeId();
              rooms.push({
                id: splitId,
                ...(victim.name ? { name: `${victim.name}（分块 ${k + 1}）` } : {}),
                boundary: validPieces[k],
              });
              splitSet.add(splitId);
            }
          }
        }
        changed = true;
        break outer;
      }
    }
  }

  const nextPlan: FloorPlan = {
    ...plan,
    revision: options.revision,
    rooms,
    connections: [],
  };
  return {
    ok: true,
    value: {
      plan: { ...nextPlan, connections: recomputeConnections(nextPlan) },
      clippedRoomIds: [...clippedSet],
      removedRoomIds: [...removedSet],
      splitRoomIds: [...splitSet],
    },
  };
}

export {
  recognizeWallRooms, addWallSegment, convertRoomMode, createWallLoopRoom, deriveRoomBoundary, detectPlanConflicts,
  openingFootprint, outerWallEnvelope, placeOpening, recomputeConnections, rectangle, removeOpening, removeWall, updateRectangularRoom, updateWallProperties,
} from './hybrid';
export type { PlanIssue, RectangularRoomInput } from './hybrid';
export { extractWallLoops, planarizeWalls } from './wall-network';
export { ensureCCW, pointInPolygon, polygonArea, polygonsOverlap, ringCentroid, segmentsIntersect, validateNetPolygon } from './polygon';
export { doorwayFloorTargets } from './doorway';
export type { DoorwayFloorTarget } from './doorway';
