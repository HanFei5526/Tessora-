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
  if (a.layout.pattern !== b.layout.pattern || ((a.layout.angleDegrees-b.layout.angleDegrees)%360)!==0
    || (a.layout.pattern==='staggered' && (a.layout.staggerRatio??.5)!==(b.layout.staggerRatio??.5))
    || a.tile.widthMm!==b.tile.widthMm || a.tile.heightMm!==b.tile.heightMm || a.layout.jointMm!==b.layout.jointMm)
    return result({state:'not-applicable',reason:'Phase comparison requires the same material dimensions, layout pattern, angle, stagger and joints.'});
  if (!left.tiles.length || !right.tiles.length) return result({state:'not-applicable',reason:'Both layouts need installed tile evidence.'});
  const pitches = [a.tile.widthMm+a.layout.jointMm,a.tile.heightMm+a.layout.jointMm];
  if (!pitches.every(value=>Number.isFinite(value)&&value>0) || ![...a.layout.offsetMm,...b.layout.offsetMm].every(Number.isFinite))
    return result({state:'invalid',reason:'Finite offsets and positive finite pitches required.'});
  const radians=a.layout.angleDegrees*Math.PI/180,c=Math.cos(radians),s=Math.sin(radians);
  const wx=a.layout.offsetMm[0]-b.layout.offsetMm[0],wy=a.layout.offsetMm[1]-b.layout.offsetMm[1];
  const dx=wx*c+wy*s,dy=-wx*s+wy*c;
  const shift=a.layout.pattern==='staggered'?a.tile.widthMm*(a.layout.staggerRatio??.5):0;
  const nearest=(distance:number,pitch:number)=>{const p=((distance%pitch)+pitch)%pitch;return Math.min(p,pitch-p);};
  const row=dy/pitches[1];
  const distance=Math.min(...[Math.floor(row),Math.ceil(row)].map(n=>Math.hypot(nearest(dx-n*shift,pitches[0]),dy-n*pitches[1])));
  return result({state:'measured',value:distance<1e-9?0:distance});
}
