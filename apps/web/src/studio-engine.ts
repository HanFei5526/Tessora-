import type { PatternLayoutView } from './pattern-model';
import { createStudioAdapter, studioPolicy } from '@tessora/geometry-adapter';
import { createStraightCoverageEngine } from '@tessora/geometry';
import { createSpatialEngine } from '@tessora/spatial';
import { evaluateLayout, metricIds, searchZone, surfaceArea } from '@tessora/design';
import type { EvaluationContext } from '@tessora/design';
import type {
  DesignSnapshot, EffectiveTilingDomain, EngineResult, EvaluationResult, FloorPlan, GeometryInput,
  LayoutParameters, LayoutResult, Polygon, TileInstance, TileSpec, TilingZone,
} from '@tessora/contracts';

export interface StudioResult {
  readonly pattern?:PatternLayoutView;
  readonly tile: TileSpec;
  readonly id: string;
  readonly zoneId: string;
  readonly layout: LayoutParameters;
  readonly domain: EffectiveTilingDomain;
  readonly tiles: readonly TileInstance[];
  readonly areaMm2: number;
  readonly evaluations: readonly EvaluationResult[];
}

let adapterPromise: ReturnType<typeof createStudioAdapter> | undefined;

function requireResult<T>(result: EngineResult<T>): T {
  if (!result.ok) throw new Error(result.issues.map(issue => issue.message).join(' / '));
  return result.value;
}

function present(
  result: LayoutResult,
  evaluations: readonly EvaluationResult[],
  id = result.id,
): StudioResult {
  return {
    tile: result.input.tile,
    id,
    zoneId: result.input.domain.zoneId,
    layout: result.input.layout,
    domain: result.input.domain,
    tiles: result.tiles,
    areaMm2: result.installedAreaMm2,
    evaluations,
  };
}

async function studioAdapter() {
  return await (adapterPromise ??= createStudioAdapter(async url => {
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.arrayBuffer();
  }).catch(error => {
    adapterPromise = undefined;
    throw error;
  }));
}

export async function findTilingRoomIds(plan: FloorPlan, boundary: Polygon): Promise<string[]> {
  const adapter = await studioAdapter();
  return plan.rooms.filter(room => surfaceArea(requireResult(adapter.boolean({
    policyId: studioPolicy, operation: 'intersection', subject: [room.boundary, ...plan.connections.filter(conn => conn.rooms.includes(room.id)).map(conn => conn.threshold)], clip: [boundary],
  }))) > 0.1).map(room => room.id);
}

export async function runZoneStudio(
  plan: FloorPlan,
  zone: TilingZone,
  tile: TileSpec,
  layout: LayoutParameters,
  optimize: boolean,
  focus?: Polygon,
): Promise<{ current: StudioResult; candidates: readonly StudioResult[] }> {
  if (!Number.isFinite(layout.angleDegrees) || layout.angleDegrees % 90 !== 0)
    throw new Error('当前支持 0°、90°、180°、270° 正铺，暂不支持任意角度或错缝。');
  layout = { ...layout, angleDegrees: ((layout.angleDegrees % 360) + 360) % 360 };
  const adapter = await studioAdapter();
  const geometry = createStraightCoverageEngine(adapter, 4000);
  const snapshot: DesignSnapshot = {
    id: JSON.stringify([plan.id, plan.revision, zone.id, tile, layout]),
    projectId: 'alpha-test-studio', planId: plan.id, spaceRevision: plan.revision,
    designRevision: JSON.stringify([zone, tile, layout, focus]), zones: [zone], intents: [],
  };
  const domain = requireResult(await createSpatialEngine(adapter).buildDomain({
    plan, zone, policyId: studioPolicy, designRevision: snapshot.designRevision,
  }));
  const input = { domain, tile, layout };
  const calculate = async (req: GeometryInput): Promise<EngineResult<LayoutResult>> => {
    const coverage = await geometry.calculateCoverage(req);
    if (!coverage.ok) return coverage;
    return { ok: true, value: { ...coverage.value, joints: [] } };
  };
  const evaluation: EvaluationContext = {
    scope: { kind: 'zone', id: zone.id },
    areaToleranceMm2: 0.1,
    edgeMode: 'envelope',
    focus: {
      surface: focus ? [focus] : domain.surface,
      intersectionArea: (subject, clip) => surfaceArea(requireResult(adapter.boolean({
        operation: 'intersection', policyId: studioPolicy, subject, clip,
      }))),
    },
  };
  if (!optimize) {
    const result = requireResult(await calculate(input));
    return { current: present(result, evaluateLayout(snapshot, result, evaluation)), candidates: [] };
  }
  const search = requireResult(await searchZone({
    snapshot, geometry: input, evaluation, maxCandidates: 16, samplesPerAxis: 4,
    objectives: [
      { metricId: metricIds.focus, direction: 'max' },
      { metricId: metricIds.envelope, direction: 'max' },
    ],
    objectiveSetId: focus ? 'studio-focus-edge-pareto-v1' : 'studio-integrity-edge-pareto-v1',
  }, calculate));
  const [initial] = search.evaluated;
  if (!initial) throw new Error('当前参数下没有可评估的布局。');
  // A layout with no cutting has no cut-width metric. Preserve that state rather than
  // inventing an infinite/zero width or discarding the fully intact layout.
  const noCutCandidates = search.evaluated.filter(candidate => {
    const integrity = candidate.evaluations.find(metric => metric.metricId === metricIds.focus)?.value;
    const edge = candidate.evaluations.find(metric => metric.metricId === metricIds.envelope)?.value;
    return integrity?.state === 'measured' && integrity.value === 1
      && edge?.state === 'not-applicable' && edge.reason === 'No cut component to measure.';
  });
  const recommended = noCutCandidates[0] ?? search.frontier[0] ?? initial;
  const visible = [...noCutCandidates, ...search.frontier];
  return {
    current: present(recommended.layouts[0], recommended.evaluations, recommended.id),
    candidates: visible.map(candidate => present(candidate.layouts[0], candidate.evaluations, candidate.id)),
  };
}

export async function runStudio(
  plan: FloorPlan, roomId: string, tile: TileSpec, layout: LayoutParameters, optimize: boolean, focus?: Polygon,
): Promise<{ current: StudioResult; candidates: readonly StudioResult[] }> {
  const zone: TilingZone = { id: 'studio-zone', roomIds: [roomId], tileId: tile.id, mode: 'independent' };
  return runZoneStudio(plan, zone, tile, layout, optimize, focus);
}
