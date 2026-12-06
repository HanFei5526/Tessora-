import type {
  CandidateSolution, DesignConstraint, DesignObjective, DesignSnapshot, EngineResult, GeometryInput,
  LayoutParameters, LayoutResult, Point,
} from '@tessora/contracts';
import { evaluateLayout } from './metrics';
import type { EvaluationContext } from './metrics';

interface SearchInput {
  readonly snapshot: DesignSnapshot;
  readonly geometry: GeometryInput;
  readonly evaluation: EvaluationContext;
  readonly objectives: readonly DesignObjective[];
  readonly constraints?: readonly DesignConstraint[];
  readonly objectiveSetId: string;
  readonly maxCandidates: number;
  /** Optional sampling density per pitch; no aesthetic defaults or weights. */
  readonly samplesPerAxis?: number;
  readonly seedOffsets?: readonly Point[];
}

interface SearchResult {
  readonly evaluated: readonly CandidateSolution[];
  readonly frontier: readonly CandidateSolution[];
  readonly excluded: readonly { readonly candidateId: string; readonly reason: 'constraint' | 'unmeasured' }[];
}

export type CalculateLayout = (input: GeometryInput) => Promise<EngineResult<LayoutResult>>;

function invalid(path: string, message: string): EngineResult<never> {
  return { ok: false, kind: 'invalid', issues: [{ code: 'invalid-search-input', path, message }] };
}

function uniqueOffsets(input: GeometryInput, samples: number, seeds: readonly Point[]): readonly Point[] {
  const { tile, layout } = input;
  const pitchX = tile.widthMm + layout.jointMm;
  const pitchY = tile.heightMm + layout.jointMm;
  const angle = ((layout.angleDegrees % 360) + 360) % 360;
  const radians = angle * Math.PI / 180;
  const c = angle === 90 || angle === 270 ? 0 : angle === 0 ? 1 : angle === 180 ? -1 : Math.cos(radians);
  const s = angle === 0 || angle === 180 ? 0 : angle === 90 ? 1 : angle === 270 ? -1 : Math.sin(radians);
  const toWorld = ([x,y]:Point):Point => [c*x-s*y,s*x+c*y];
  const toLocal = ([x,y]:Point):Point => [c*x+s*y,-s*x+c*y];
  const offsets: Point[] = [layout.offsetMm, ...seeds, ...[[0,0],[pitchX/2,0],[0,pitchY/2],[pitchX/2,pitchY/2]].map(p=>toWorld(p as unknown as Point))];
  for (let y=0;y<samples;y++) for(let x=0;x<samples;x++) offsets.push(toWorld([pitchX*x/samples,pitchY*y/samples]));
  const phase=(value:number,pitch:number)=>{const p=((value%pitch)+pitch)%pitch;return p<1e-8||pitch-p<1e-8?0:p;};
  const unique=new Map<string,Point>();
  for(const offset of offsets){
    const [x,y]=toLocal(offset),rows=Math.floor((y+1e-8)/pitchY);
    // Shifting the row origin changes stagger phase. Preserve that coupling when deduplicating.
    const rowShift=layout.pattern==='staggered'?rows*tile.widthMm*(layout.staggerRatio??.5):0;
    const canonical=[phase(x-rowShift,pitchX),phase(y,pitchY)].map(n=>Math.round(n*1e9)/1e9);
    const key=JSON.stringify(canonical);if(!unique.has(key))unique.set(key,offset);
  }
  return [...unique.values()];
}

function checkCandidate(candidate: CandidateSolution, input: SearchInput) {
  const metrics = new Map(candidate.evaluations.map(metric => [metric.metricId, metric]));
  const score: number[] = [];
  for (const constraint of input.constraints ?? []) {
    if (constraint.kind !== 'hard') continue;
    const metric = metrics.get(constraint.metricId);
    if (metric?.value.state !== 'measured' || metric.unit !== constraint.unit) {
      return { reason: 'unmeasured' } as const;
    }
    const value = metric.value.value;
    if (constraint.relation === 'at-most' ? value > constraint.value : value < constraint.value) {
      return { reason: 'constraint' } as const;
    }
  }
  for (const objective of input.objectives) {
    const value = metrics.get(objective.metricId)?.value;
    if (value?.state !== 'measured') return { reason: 'unmeasured' } as const;
    score.push(objective.direction === 'max' ? -value.value : value.value);
  }
  return { score } as const;
}

function dominates(left: readonly number[], right: readonly number[]): boolean {
  return left.every((score, index) => score <= right[index]) && left.some((score, index) => score < right[index]);
}

/** A bounded straight-lay search for one zone at a caller-chosen finite orientation and laying pattern. */
export async function searchZone(input: SearchInput, calculateLayout: CalculateLayout): Promise<EngineResult<SearchResult>> {
  const { geometry, snapshot, objectives, constraints } = input;
  const { tile, layout, domain } = geometry;
  const samples = input.samplesPerAxis ?? 4;
  if (!Number.isSafeInteger(samples) || samples < 1 || samples > 32) return invalid('samplesPerAxis', 'Sampling density must be an integer from 1 to 32.');
  if (input.seedOffsets?.some(point => !point.every(Number.isFinite))) return invalid('seedOffsets', 'Offsets must be finite.');
  if (!Number.isSafeInteger(input.maxCandidates) || input.maxCandidates <= 0 || input.maxCandidates > 1024) {
    return invalid('maxCandidates', 'Expected a positive safe-integer candidate budget.');
  }
  if (!objectives.length || new Set(objectives.map(objective => objective.metricId)).size !== objectives.length
    || !input.objectiveSetId.trim() || constraints?.some(constraint => !Number.isFinite(constraint.value))) {
    return invalid('objectives', 'Require a named set of distinct objectives and finite constraints.');
  }
  if (!Number.isFinite(layout.angleDegrees) || !layout.offsetMm.every(Number.isFinite)
    || !Number.isFinite(tile.widthMm + layout.jointMm) || !Number.isFinite(tile.heightMm + layout.jointMm)
    || tile.widthMm <= 0 || tile.heightMm <= 0 || layout.jointMm < 0) {
    return invalid('geometry.layout', 'Require finite inputs, positive dimensions, nonnegative joint, and finite orientation.');
  }
  if (snapshot.planId !== domain.planId || snapshot.spaceRevision !== domain.spaceRevision
    || snapshot.designRevision !== domain.designRevision || !snapshot.zones.some(zone => zone.id === domain.zoneId && zone.tileId === tile.id)
    || input.evaluation.scope.kind !== 'zone' || input.evaluation.scope.id !== domain.zoneId) {
    return invalid('snapshot', 'Domain and evaluation scope must match the requested snapshot and tile.');
  }

  const evaluated: CandidateSolution[] = [];
  const excluded: SearchResult['excluded'][number][] = [];
  const comparable: { candidate: CandidateSolution; score: readonly number[] }[] = [];
  for (const offsetMm of uniqueOffsets(geometry, samples, input.seedOffsets ?? []).slice(0, input.maxCandidates)) {
    const parameters: LayoutParameters = { ...layout, offsetMm };
    let result: EngineResult<LayoutResult>;
    try {
      result = await calculateLayout({ ...geometry, layout: parameters });
    } catch {
      return { ok: false, kind: 'failed', issues: [{ code: 'layout-port-failed', path: 'geometry', message: 'Layout port failed.' }] };
    }
    if (!result.ok) return result;
    const actual = result.value.input;
    if (actual.domain.planId !== domain.planId || actual.domain.zoneId !== domain.zoneId
      || actual.domain.spaceRevision !== domain.spaceRevision || actual.domain.designRevision !== domain.designRevision
      || actual.domain.policyId !== domain.policyId || actual.tile.id !== tile.id
      || actual.tile.widthMm !== tile.widthMm || actual.tile.heightMm !== tile.heightMm
      || actual.layout.pattern !== parameters.pattern || actual.layout.staggerRatio !== parameters.staggerRatio || actual.layout.jointMm !== parameters.jointMm
      || actual.layout.angleDegrees !== parameters.angleDegrees
      || actual.layout.offsetMm.some((value, index) => value !== offsetMm[index])) {
      return invalid('geometry.result', 'Layout port returned a different domain or parameters than requested.');
    }
    if (evaluated.length && evaluated[0].layouts[0].engineVersion !== result.value.engineVersion) {
      return invalid('geometry.result.engineVersion', 'A comparison must use one geometry engine version.');
    }
    const candidate: CandidateSolution = {
      id: JSON.stringify([snapshot.id, domain.zoneId, domain.spaceRevision, domain.designRevision,
        domain.policyId, result.value.engineVersion, input.objectiveSetId, tile.id,
        tile.widthMm, tile.heightMm, parameters.pattern, parameters.staggerRatio, parameters.angleDegrees, parameters.jointMm, offsetMm]),
      snapshotId: snapshot.id,
      objectiveSetId: input.objectiveSetId,
      layouts: [result.value],
      evaluations: evaluateLayout(snapshot, result.value, input.evaluation),
    };
    evaluated.push(candidate);
    const comparison = checkCandidate(candidate, input);
    if (comparison.reason) excluded.push({ candidateId: candidate.id, reason: comparison.reason });
    else comparable.push({ candidate, score: comparison.score });
  }
  const frontier = comparable.filter(option => !comparable.some(other => dominates(other.score, option.score)));
  return { ok: true, value: { evaluated, frontier: frontier.map(option => option.candidate), excluded } };
}
