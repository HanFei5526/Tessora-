import type { EvaluationResult, LayoutResult } from '@tessora/contracts';

/** Grid phase agreement only; not doorway reachability or a perceptual continuity score. */
export function evaluateGridContinuity(left: LayoutResult, right: LayoutResult): EvaluationResult {
  const result = (value: EvaluationResult['value']): EvaluationResult => ({
    metricId: 'grid-phase-deviation', unit: 'mm', value, layoutId: left.id,
    revision: left.input.domain.designRevision, scope: {kind: 'zone', id: left.input.domain.zoneId},
    evidence: value.state === 'measured' ? [left, right].flatMap(layout => layout.tiles[0]
      ? [{layoutId:layout.id,kind:'tile' as const,objectId:layout.tiles[0].id}] : []) : [],
  });
  const a = left.input, b = right.input;
  if (a.domain.planId !== b.domain.planId || a.domain.spaceRevision !== b.domain.spaceRevision
    || a.domain.designRevision !== b.domain.designRevision || a.domain.policyId !== b.domain.policyId
    || left.engineVersion !== right.engineVersion) return result({state:'invalid',reason:'Layouts must share one spatial/design revision, numeric policy and engine version.'});
  if (a.layout.pattern !== 'straight' || b.layout.pattern !== 'straight'
    || a.layout.angleDegrees % 360 !== 0 || b.layout.angleDegrees % 360 !== 0
    || a.tile.widthMm !== b.tile.widthMm || a.tile.heightMm !== b.tile.heightMm
    || a.layout.jointMm !== b.layout.jointMm) return result({state:'not-applicable',reason:'Phase comparison currently requires equal-sized 0 degree straight grids and equal joints.'});
  if (!left.tiles.length || !right.tiles.length) return result({state:'not-applicable',reason:'Both layouts need installed tile evidence.'});
  const pitches = [a.tile.widthMm+a.layout.jointMm,a.tile.heightMm+a.layout.jointMm];
  if (!pitches.every(value=>Number.isFinite(value)&&value>0) || ![...a.layout.offsetMm,...b.layout.offsetMm].every(Number.isFinite))
    return result({state:'invalid',reason:'Finite offsets and positive finite pitches required.'});
  const distances = pitches.map((pitch,index)=>{
    const distance = Math.abs(a.layout.offsetMm[index]-b.layout.offsetMm[index]) % pitch;
    return Math.min(distance,pitch-distance);
  });
  return result({state:'measured',value:Math.hypot(...distances)});
}
