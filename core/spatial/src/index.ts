import type { DomainInput, EffectiveTilingDomain, EngineResult, FloorPlan, ValidationResult } from '@tessora/contracts';
import type { GeometryAdapter } from '@tessora/geometry-adapter';
import { validateNetFloorPlan } from './validation';
import { deriveRoomBoundary } from './hybrid';

export interface SpatialEngine {
  validatePlan(input: unknown): ValidationResult<FloorPlan>;
  buildDomain(input: DomainInput): Promise<EngineResult<EffectiveTilingDomain>>;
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
      if (!room) return { ok: false, kind: 'invalid', issues: [{
        code: 'unknown-room', path: 'zone.roomIds', message: 'The selected room is missing.',
      }] };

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
export { deriveRoomBoundary, updateRectangularRoom } from './hybrid';
export type { RectangularRoomInput } from './hybrid';
