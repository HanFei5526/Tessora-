import { describe, expect, it } from 'vitest';
import type { DesignSnapshot, GeometryInput, LayoutResult, MultiPolygon, Polygon } from '@tessora/contracts';
import { evaluateLayout, evaluateGridContinuity, metricIds, searchZone } from '@tessora/design';
import type { CalculateLayout, EvaluationContext } from '@tessora/design';

const rect = (x: number, y: number, w: number, h: number): Polygon => ({
  outer: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], holes: [],
});
const base: GeometryInput = {
  domain: { planId: 'plan', spaceRevision: 's1', designRevision: 'd1', zoneId: 'zone',
    policyId: 'synthetic-exact', surface: [rect(0, 0, 100, 100)] },
  tile: { id: 'tile', widthMm: 50, heightMm: 50 },
  layout: { pattern: 'straight', angleDegrees: 0, offsetMm: [0, 0], jointMm: 0 },
};
const snapshot: DesignSnapshot = {
  id: 'snap', projectId: 'project', planId: 'plan', spaceRevision: 's1', designRevision: 'd1',
  zones: [{ id: 'zone', roomIds: ['room'], tileId: 'tile', mode: 'independent' }], intents: [],
};
const context: EvaluationContext = {
  scope: { kind: 'zone', id: 'zone' }, areaToleranceMm2: 0,
  symmetry: { normal: 'x', coordinateMm: 50, spanMm: [0, 100] },
  alignment: { normal: 'x', coordinateMm: 45, spanMm: [10, 90] },
};
function makeLayout(input = base, x = 50): LayoutResult {
  return {
    id: 'layout-' + input.layout.offsetMm.join('-'), input, engineVersion: 'test fixture',
    joints: [[[x, 0], [x, 100]], [[10, 0], [10, 5]]],
    installedAreaMm2: 3750,
    tiles: [
      {
        id: 'full', grid: [0, 0], tileId: 'tile', localOrigin: [0, 0], angleDegrees: 0,
        nominal: rect(0, 0, 50, 50), components: [{ id: 'full-piece', shape: rect(0, 0, 50, 50) }],
      },
      {
        id: 'cut', grid: [1, 0], tileId: 'tile', localOrigin: [75, 0], angleDegrees: 0,
        nominal: rect(75, 0, 50, 50), components: [{ id: 'cut-piece', shape: rect(75, 0, 25, 50) }],
      },
    ],
  };
}

// Closed-form intersection for these deliberately rectangular test inputs.
function rectangleIntersectionArea(a: MultiPolygon, b: MultiPolygon): number {
  function bounds(polygon: Polygon) {
    const [left, bottom] = polygon.outer[0];
    const [right, top] = polygon.outer[2];
    return [left, bottom, right, top];
  }
  return a.reduce((sum, left) => sum + b.reduce((area, right) => {
    const [x1, y1, x2, y2] = bounds(left);
    const [u1, v1, u2, v2] = bounds(right);
    return area + Math.max(0, Math.min(x2, u2) - Math.max(x1, u1))
      * Math.max(0, Math.min(y2, v2) - Math.max(y1, v1));
  }, 0), 0);
}
const value = (number: number) => ({ state: 'measured', value: number });

describe('DES-002 metrics', () => {
  it('evaluates symmetry, alignment, confirmed focus and rectangular cuts with evidence', () => {
    const metrics = evaluateLayout(snapshot, makeLayout(), {
      ...context, focus: { surface: [rect(25, 0, 75, 50)], intersectionArea: rectangleIntersectionArea },
    });
    expect(metrics.map(metric => metric.value)).toEqual([value(0), value(5), value(1 / 3), value(25)]);
    expect(metrics.map(metric => metric.evidence.map(reference => reference.objectId))).toEqual([
      ['0'], ['0'], ['full-piece'], ['cut-piece'],
    ]);
  });

  it('distinguishes missing references, absent cuts and out-of-span joints', () => {
    const fixture = makeLayout();
    const layout = { ...fixture, tiles: [fixture.tiles[0]], joints: [fixture.joints[1]] };
    const metrics = evaluateLayout(snapshot, layout, { ...context, alignment: undefined });
    expect(metrics.map(metric => metric.value.state)).toEqual(['not-applicable', 'missing', 'missing', 'not-applicable']);
  });

  it('refuses unsupported scope and stale source revisions', () => {
    expect(evaluateLayout(snapshot, makeLayout(), { ...context, scope: { kind: 'room', id: 'room' } })
      .every(metric => metric.value.state === 'invalid')).toBe(true);
    expect(evaluateLayout({ ...snapshot, spaceRevision: 's2' }, makeLayout(), context)
      .every(metric => metric.value.state === 'invalid')).toBe(true);
  });

  it('keeps port failure separate from lack of overlap', () => {
    const focus = { surface: [rect(200, 0, 5, 10)], intersectionArea: rectangleIntersectionArea };
    expect(evaluateLayout(snapshot, makeLayout(), { ...context, focus })[2].value.state).toBe('not-applicable');
    const failing = { ...focus, intersectionArea: () => { throw new Error('test failure'); } };
    expect(evaluateLayout(snapshot, makeLayout(), { ...context, focus: failing })[2].value.state).toBe('failed');
  });
});

const search = {
  snapshot, geometry: base, evaluation: context, maxCandidates: 3, objectiveSetId: 'symmetry-v-alignment',
  objectives: [{ metricId: metricIds.symmetry, direction: 'min' as const },
    { metricId: metricIds.alignment, direction: 'min' as const }],
};
const table: CalculateLayout = async input => {
  const [x, y] = input.layout.offsetMm;
  return { ok: true, value: makeLayout(input, x === 25 ? 45 : y === 25 ? 10 : 50) };
};

describe('DES-002 candidate search', () => {
  it('keeps non-dominated tradeoffs and applies the phase budget deterministically', async () => {
    const result = await searchZone(search, table);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.evaluated.map(option => option.layouts[0].input.layout.offsetMm)).toEqual([[0, 0], [25, 0], [0, 25]]);
    expect(result.value.frontier.map(option => option.evaluations.slice(0, 2).map(metric => metric.value)))
      .toEqual([[value(0), value(5)], [value(10), value(0)]]);
  });

  it('filters hard constraints and gives unmeasured candidates an explicit exclusion', async () => {
    const result = await searchZone({
      ...search, constraints: [{ kind: 'hard', metricId: metricIds.alignment, relation: 'at-most', value: 0, unit: 'mm' }],
    }, table);
    if (!result.ok) throw new Error('Expected a completed search');
    expect(result.value.excluded.map(exclusion => exclusion.reason)).toEqual(['constraint', 'constraint']);
    expect(result.value.frontier).toHaveLength(1);
    const missing = await searchZone({ ...search, evaluation: { ...context, symmetry: undefined } }, table);
    if (!missing.ok) throw new Error('Expected a completed search');
    expect(missing.value.frontier).toEqual([]);
    expect(missing.value.excluded.every(exclusion => exclusion.reason === 'unmeasured')).toBe(true);
  });

  it('keeps ties and avoids repeating equal grid phases', async () => {
    const result = await searchZone({
      ...search, geometry: { ...base, layout: { ...base.layout, offsetMm: [-50, 100] } }, maxCandidates: 10, samplesPerAxis: 2,
    }, async input => ({ ok: true, value: makeLayout(input) }));
    if (!result.ok) throw new Error('Expected a completed search');
    expect(result.value.evaluated).toHaveLength(4);
    expect(result.value.frontier).toHaveLength(4);
    expect(result.value.evaluated[0].layouts[0].input.layout.offsetMm).toEqual([-50, 100]);
  });

  it('rejects mismatched engine results and invalid budgets', async () => {
    expect(await searchZone({ ...search, maxCandidates: 0 }, table)).toMatchObject({ ok: false, kind: 'invalid' });
    expect(await searchZone(search, async () => ({
      ok: true, value: makeLayout({ ...base, layout: { ...base.layout, angleDegrees: 90 } }),
    }))).toMatchObject({ ok: false, kind: 'invalid', issues: [{ path: 'geometry.result' }] });
  });
});


describe('DES-003 bounded visual analysis', () => {
  it('expands sampling beyond five phases while obeying the caller budget and keeping stable output', async () => {
    const request = {snapshot,geometry:base,evaluation:context,maxCandidates:12,samplesPerAxis:4,
      objectives:[{metricId:metricIds.alignment,direction:'min' as const}],objectiveSetId:'alignment-only'};
    const calls: string[]=[];
    const calculate: CalculateLayout=async input=>{calls.push(JSON.stringify(input.layout.offsetMm));return {ok:true,value:makeLayout(input)};};
    const first=await searchZone(request,calculate);
    expect(first.ok).toBe(true);
    if(!first.ok)return;
    expect(first.value.evaluated).toHaveLength(12);
    expect(new Set(calls).size).toBe(12);
    const second=await searchZone(request,calculate);
    expect(second).toEqual(first);
    expect((await searchZone({...request,samplesPerAxis:1000},calculate)).ok).toBe(false);
  });
  it('measures triangular cuts by convex support width with component evidence, without claiming local neck width', () => {
    const layout=makeLayout();
    const triangle: Polygon={outer:[[0,0],[30,0],[0,40]],holes:[]};
    const irregular={...layout,tiles:[{...layout.tiles[0],components:[{id:'triangle-cut',shape:triangle}]}]};
    const metrics=evaluateLayout(snapshot,irregular,{...context,edgeMode:'envelope'});
    expect(metrics.at(-1)).toMatchObject({metricId:metricIds.envelope,unit:'mm',value:{state:'measured',value:24},evidence:[{objectId:'triangle-cut'}]});
    expect(evaluateLayout(snapshot,{...irregular,joints:[]},context)[0].value.state).toBe('not-applicable');
  });
  it('compares lattice phases periodically, rejecting version mismatch and unsupported material geometry', () => {
    const left=makeLayout();
    const right=makeLayout({...base,layout:{...base.layout,offsetMm:[-100,50]}});
    expect(evaluateGridContinuity(left,right)).toMatchObject({value:{state:'measured',value:0}});
    const shifted=makeLayout({...base,layout:{...base.layout,offsetMm:[10,0]}});
    expect(evaluateGridContinuity(left,shifted)).toMatchObject({value:{state:'measured',value:10}});
    expect(evaluateGridContinuity(left,{...right,input:{...right.input,domain:{...right.input.domain,spaceRevision:'other'}}}).value.state).toBe('invalid');
    expect(evaluateGridContinuity(left,{...right,tiles:[]}).value.state).toBe('not-applicable');
    expect(evaluateGridContinuity(left,{...right,input:{...right.input,tile:{...right.input.tile,widthMm:60}}}).value.state).toBe('not-applicable');
  });
});
