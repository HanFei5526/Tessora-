import { isCurrentResponse, validateLayoutParameters, validatePolygon, validateTileSpec } from '@tessora/contracts';
import type {
  CalculationRequest, CalculationResponse, FloorPlan, LayoutParameters,
  Point, RequestVersion, TileSpec, ValidationResult,
} from '@tessora/contracts';
import type { Fixture } from '@tessora/fixtures';
import { inspectFixtureStub } from './fixture-stub';
import type { FixtureSummary } from './fixture-stub';

export interface Draft {
  readonly plan: FloorPlan;
  readonly tile: TileSpec;
  readonly layout: LayoutParameters;
}
export type Preview =
  | { readonly state: 'idle' }
  | { readonly state: 'running'; readonly version: RequestVersion }
  | { readonly state: 'ready'; readonly result: CalculationResponse<FixtureSummary>['result'] };

export interface Workspace {
  readonly snapshotId: string;
  readonly revision: number;
  readonly draft: Draft;
  readonly past: readonly Draft[];
  readonly future: readonly Draft[];
  readonly preview: Preview;
}

export type WorkspaceAction =
  | { readonly type: 'edit'; readonly draft: Draft }
  | { readonly type: 'undo' }
  | { readonly type: 'redo' }
  | { readonly type: 'run'; readonly version: RequestVersion }
  | { readonly type: 'response'; readonly response: CalculationResponse<FixtureSummary> };

export function openFixture(fixture: Fixture): Workspace {
  return {
    snapshotId: fixture.id, revision: 0,
    draft: { plan: fixture.input.plan, tile: fixture.tile, layout: fixture.layout },
    past: [], future: [], preview: { state: 'idle' },
  };
}

export function workspaceVersion(state: Workspace, requestId: string): RequestVersion {
  return {
    requestId, snapshotId: state.snapshotId,
    spaceRevision: state.draft.plan.revision,
    designRevision: String(state.revision),
  };
}

export function workspaceReducer(state: Workspace, action: WorkspaceAction): Workspace {
  switch (action.type) {
    case 'edit':
      return { ...state, revision: state.revision + 1, draft: action.draft,
        past: [...state.past, state.draft], future: [], preview: { state: 'idle' } };
    case 'undo': {
      const draft = state.past.at(-1);
      if (!draft) return state;
      return { ...state, revision: state.revision + 1, draft,
        past: state.past.slice(0, -1), future: [state.draft, ...state.future], preview: { state: 'idle' } };
    }
    case 'redo': {
      const draft = state.future[0];
      if (!draft) return state;
      return { ...state, revision: state.revision + 1, draft,
        past: [...state.past, state.draft], future: state.future.slice(1), preview: { state: 'idle' } };
    }
    case 'run':
      return isCurrentResponse(workspaceVersion(state, action.version.requestId), action.version)
        ? { ...state, preview: { state: 'running', version: action.version } } : state;
    case 'response':
      return state.preview.state === 'running' && isCurrentResponse(state.preview.version, action.response.version)
        ? { ...state, preview: { state: 'ready', result: action.response.result } } : state;
  }
}

export function editVertex(draft: Draft, roomId: string, vertex: number, point: Point, revision: string): ValidationResult<Draft> {
  const roomIndex = draft.plan.rooms.findIndex(room => room.id === roomId);
  const room = draft.plan.rooms[roomIndex];
  if (!room || !Number.isInteger(vertex) || vertex < 0 || vertex >= room.boundary.outer.length) {
    return { ok: false, issues: [{ code: 'missing', path: 'vertex', message: '请选择有效顶点。' }] };
  }
  const outer = room.boundary.outer.map((current, index) => index === vertex ? point : current);
  const boundary = validatePolygon({ ...room.boundary, outer });
  if (!boundary.ok) {
    return { ok: false, issues: [{ code: 'invalid', path: 'vertex', message: '顶点坐标须有效，且不得与其他顶点重合。' }] };
  }
  const rooms = draft.plan.rooms.map((current, index) => index === roomIndex ? { ...current, boundary: boundary.value } : current);
  return { ok: true, value: { ...draft, plan: { ...draft.plan, revision, rooms } } };
}

export async function runFixturePreview(request: CalculationRequest<Draft>): Promise<CalculationResponse<FixtureSummary>> {
  const issues = [validateTileSpec(request.input.tile), validateLayoutParameters(request.input.layout)]
    .flatMap(result => result.ok ? [] : result.issues);
  if (issues.length) return { version: request.version, result: { ok: false, kind: 'invalid', issues } };
  return inspectFixtureStub({ version: request.version, input: request.input.plan });
}
