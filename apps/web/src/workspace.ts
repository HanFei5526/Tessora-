import type { PatternLayoutView } from './pattern-model';
import type { SurfaceProject } from './tile-surfaces';
import { isCurrentResponse, validateLayoutParameters, validatePolygon, validateTileSpec } from '@tessora/contracts';
import type {
  CalculationRequest, CalculationResponse, FloorPlan, LayoutParameters,
  Point, Polygon, RequestVersion, TileSpec, TilingZone, ValidationResult,
} from '@tessora/contracts';
import type { Fixture } from '@tessora/fixtures';
import { inspectFixtureStub } from './fixture-stub';
import type { FixtureSummary } from './fixture-stub';

export interface ZoneDesign {
  readonly materialConditions?: { readonly kerfMm:number; readonly allowRotation:boolean };
  readonly appliedPattern?: {readonly sourceKey:string;readonly value:PatternLayoutView};
  readonly tile: TileSpec;
  readonly layout: LayoutParameters;
  readonly focus?: Polygon;
}

export type PlanOrigin = 'manual' | 'optimization' | 'assistant';

export interface AppliedZonePlan {
  readonly origin?: PlanOrigin;
  readonly sourceKey:string;
  readonly plan:FloorPlan;
  readonly zone:TilingZone;
  readonly design:ZoneDesign;
  readonly surfaces?:SurfaceProject;
}
export interface Draft {
  readonly scene?:import('./lens').SceneData;
  readonly details?:import('./building').Details;
  readonly appliedPlans?:Readonly<Record<string,AppliedZonePlan>>;
  readonly pendingDesigns?:Readonly<Record<string,ZoneDesign>>;
  readonly surfaces?: SurfaceProject;
  readonly plan: FloorPlan;
  readonly tile: TileSpec;
  readonly layout: LayoutParameters;
  readonly zones?: readonly TilingZone[];
  readonly activeZoneId?: string;
  readonly zoneDesigns?: Readonly<Record<string, ZoneDesign>>;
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
  | { readonly type: 'open-project'; readonly draft: Draft }
  | { readonly type: 'stage-design'; readonly zoneId:string;readonly design:ZoneDesign }
  | { readonly type: 'activate-zone'; readonly zoneId: string }
  | { readonly type: 'record-applied'; readonly zoneId:string;readonly snapshot:AppliedZonePlan }
  | { readonly type: 'edit'; readonly draft: Draft }
  | { readonly type: 'apply-calculated-layout'; readonly zoneId: string; readonly layout: LayoutParameters }
  | { readonly type: 'undo' }
  | { readonly type: 'redo' }
  | { readonly type: 'run'; readonly version: RequestVersion }
  | { readonly type: 'response'; readonly response: CalculationResponse<FixtureSummary> };

export function openFixture(fixture: Fixture): Workspace {
  const zones = fixture.zones ?? [fixture.input.zone];
  const tiles = [fixture.tile, ...(fixture.additionalTiles ?? [])];
  const zoneDesigns: Record<string, ZoneDesign> = {};
  for (const zone of zones) {
    const tile = tiles.find(item => item.id === zone.tileId) ?? fixture.tile;
    zoneDesigns[zone.id] = { tile, layout: fixture.layout };
  }
  const activeZoneId = zones[0]?.id ?? fixture.input.zone.id;
  const activeDesign = zoneDesigns[activeZoneId] ?? { tile: fixture.tile, layout: fixture.layout };
  return {
    snapshotId: fixture.id, revision: 0,
    draft: {
      plan: fixture.input.plan,
      tile: activeDesign.tile,
      layout: activeDesign.layout,
      zones,
      activeZoneId,
      zoneDesigns,
    },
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
    case 'open-project':
      return {...state, snapshotId: action.draft.plan.id, revision: state.revision + 1, draft: action.draft, past: [], future: [], preview: {state: 'idle'}};
    case 'stage-design':
      return {...state,draft:{...state.draft,pendingDesigns:{...state.draft.pendingDesigns,[action.zoneId]:action.design}}};
    case 'activate-zone': {
      const design = state.draft.zoneDesigns?.[action.zoneId];
      if (!design || state.draft.activeZoneId === action.zoneId) return state;
      return { ...state, draft: { ...state.draft, activeZoneId: action.zoneId, tile: design.tile, layout: design.layout } };
    }
    case 'record-applied':
      return {...state,draft:{...state.draft,appliedPlans:{...state.draft.appliedPlans,[action.zoneId]:action.snapshot}}};
    case 'edit':
      return { ...state, revision: state.revision + 1, draft: action.draft,
        past: [...state.past, state.draft], future: [], preview: { state: 'idle' } };
    case 'apply-calculated-layout': {
      const { zoneId, layout } = action;
      const design = state.draft.zoneDesigns?.[zoneId];
      if (!design) return state;
      return { ...state, draft: {
        ...state.draft,
        layout: zoneId === state.draft.activeZoneId ? layout : state.draft.layout,
        zoneDesigns: { ...state.draft.zoneDesigns, [zoneId]: { ...design, layout } },
      } };
    }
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
