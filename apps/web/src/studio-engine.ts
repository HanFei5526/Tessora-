import { createStudioAdapter, studioPolicy } from '@tessora/geometry-adapter';
import { createStraightCoverageEngine } from '@tessora/geometry';
import { createNetSpatialEngine } from '@tessora/spatial';
import { evaluateLayout, metricIds, searchZone, surfaceArea } from '@tessora/design';
import type { EvaluationContext } from '@tessora/design';
import type {
  DesignSnapshot, EngineResult, EvaluationResult, FloorPlan, GeometryInput,
  LayoutParameters, LayoutResult, Polygon, TileInstance, TileSpec, TilingZone,
} from '@tessora/contracts';

export interface StudioResult {
  readonly id: string;
  readonly layout: LayoutParameters;
  readonly tiles: readonly TileInstance[];
  readonly areaMm2: number;
  readonly evaluations: readonly EvaluationResult[];
}

let adapterPromise: ReturnType<typeof createStudioAdapter> | undefined;

function requireResult<T>(result: EngineResult<T>): T {
  if (!result.ok) throw new Error(result.issues.map(issue => issue.message).join(' / '));
  return result.value;
}

function present(result: LayoutResult, evaluations: readonly EvaluationResult[], id = result.id): StudioResult {
  return { id, layout: result.input.layout, tiles: result.tiles, areaMm2: result.installedAreaMm2, evaluations };
}

export async function runStudio(
  plan: FloorPlan, roomId: string, tile: TileSpec, layout: LayoutParameters, optimize: boolean, focus?: Polygon,
): Promise<{ current: StudioResult; candidates: readonly StudioResult[] }> {
  if (layout.angleDegrees % 360 !== 0) throw new Error('当前真实裁切仅支持 0° 正铺。');
  const adapter = await (adapterPromise ??= createStudioAdapter(async url => {
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.arrayBuffer();
  }).catch(error => {
    adapterPromise = undefined;
    throw error;
  }));
  const geometry = createStraightCoverageEngine(adapter, 4000);
  const zone: TilingZone = { id: 'studio-zone', roomIds: [roomId], tileId: tile.id, mode: 'independent' };
  const snapshot: DesignSnapshot = {
    id: JSON.stringify([plan.id, plan.revision, roomId, tile, layout]),
    projectId: 'alpha-test-studio', planId: plan.id, spaceRevision: plan.revision,
    designRevision: JSON.stringify([tile, layout, focus]), zones: [zone], intents: [],
  };
  const domain = requireResult(await createNetSpatialEngine(adapter).buildDomain({
    plan, zone, policyId: studioPolicy, designRevision: snapshot.designRevision,
  }));
  const input = { domain, tile, layout };
  const calculate = async (input: GeometryInput): Promise<EngineResult<LayoutResult>> => {
    const coverage = await geometry.calculateCoverage(input);
    if (!coverage.ok) return coverage;
    // The DES port currently requires this field. No joint-dependent reference is passed.
    return { ok: true, value: { ...coverage.value, joints: [] } };
  };
  const evaluation: EvaluationContext = {
    scope: { kind: 'zone', id: zone.id },
    areaToleranceMm2: 0.1,
    ...(focus ? {
      focus: {
        surface: [focus],
        intersectionArea: (subject, clip) => surfaceArea(requireResult(adapter.boolean({
          operation: 'intersection', policyId: studioPolicy, subject, clip,
        }))),
      },
    } : {}),
  };
  if (!optimize) {
    const result = requireResult(await calculate(input));
    return { current: present(result, evaluateLayout(snapshot, result, evaluation)), candidates: [] };
  }
  const search = requireResult(await searchZone({
    snapshot, geometry: input, evaluation, maxCandidates: 5,
    objectives: [focus ? { metricId: metricIds.focus, direction: 'max' } : { metricId: metricIds.edge, direction: 'max' }],
    objectiveSetId: focus ? 'studio-focus-alpha' : 'studio-edge-alpha',
  }, calculate));
  const [initial] = search.evaluated;
  if (!initial) throw new Error('当前参数下没有可评估的布局。');
  return {
    current: present(initial.layouts[0], initial.evaluations),
    candidates: search.frontier.map(candidate => present(candidate.layouts[0], candidate.evaluations, candidate.id)),
  };
}
