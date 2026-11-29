import { validateFrame, validatePolygon } from '@tessora/contracts';
import type { CalculationRequest, CalculationResponse, FloorPlan } from '@tessora/contracts';

export interface FixtureSummary { readonly rooms: number; readonly connections: number }

/** Development stub. Checks payload shape and reports counts from the input. */
export function inspectFixtureStub(request: CalculationRequest<FloorPlan>): CalculationResponse<FixtureSummary> {
  const issues = [validateFrame(request.input.frame), ...request.input.rooms.map(room => validatePolygon(room.boundary))]
    .flatMap(result => result.ok ? [] : result.issues);
  const result = issues.length
    ? { ok: false, kind: 'invalid' as const, issues } as const
    : { ok: true, value: { rooms: request.input.rooms.length, connections: request.input.connections.length } } as const;
  return { version: request.version, result };
}
