import type {
  DesignScope, DesignSnapshot, EvaluationResult, EvidenceRef, LayoutResult,
  MetricValue, MultiPolygon, Point, Polygon, Ring,
} from '@tessora/contracts';

export const metricIds = {
  symmetry: 'joint-mirror-deviation',
  alignment: 'reference-joint-distance',
  focus: 'focus-full-tile-coverage',
  edge: 'min-rectangular-cut-width',
  envelope: 'min-cut-envelope-width',
  doorway: 'doorway-full-tile',
} as const;

type Axis = 'x' | 'y';
type Measure = Pick<EvaluationResult, 'value' | 'evidence'>;
type IntersectionArea = (left: MultiPolygon, right: MultiPolygon) => number;
export interface EvaluationContext {
  readonly scope: DesignScope;
  /** Outer convex envelope width; does not measure local necks or hole clearances. */
  readonly edgeMode?: 'rectangular' | 'envelope';
  readonly areaToleranceMm2: number;
  readonly symmetry?: { readonly normal: Axis; readonly coordinateMm: number; readonly spanMm: readonly [number, number] };
  readonly alignment?: { readonly normal: Axis; readonly coordinateMm: number; readonly spanMm: readonly [number, number] };
  readonly focus?: { readonly surface: MultiPolygon; readonly intersectionArea: IntersectionArea };
  readonly doorways?: {
    readonly targets: readonly { readonly openingId: string; readonly roomId: string; readonly floorPoint: Point }[];
    readonly contains: (point: Point, shape: Polygon) => boolean;
  };
}

const state = (value: Exclude<MetricValue, { state: 'measured' }>): Measure => ({ value, evidence: [] });
const measured = (value: number, evidence: readonly EvidenceRef[]): Measure =>
  Number.isFinite(value) && value >= 0
    ? { value: { state: 'measured', value }, evidence }
    : state({ state: 'invalid', reason: 'Metric result is outside the finite nonnegative range.' });

function jointEvidence(layout: LayoutResult, index: number): EvidenceRef {
  return { layoutId: layout.id, kind: 'joint', objectId: String(index) };
}

function jointMeasure(
  layout: LayoutResult, reference: EvaluationContext['symmetry'], mode: 'mirror' | 'alignment',
): Measure {
  if (!reference) return state({ state: 'missing', reason: 'A confirmed reference is required.' });
  const [start, end] = reference.spanMm;
  if (![start, end, reference.coordinateMm].every(Number.isFinite) || start >= end) {
    return state({ state: 'invalid', reason: 'Reference must specify a finite, positive span.' });
  }
  const normal = reference.normal === 'x' ? 0 : 1;
  const tangent = 1 - normal;
  const joints = layout.joints.flatMap(([a, b], index) => {
    const coversReference = Math.min(a[tangent], b[tangent]) <= start && Math.max(a[tangent], b[tangent]) >= end;
    return a[normal] === b[normal] && coversReference ? [{ index, coordinate: a[normal] }] : [];
  });
  if (joints.length === 0) {
    return state({ state: 'not-applicable', reason: 'No parallel joint covers the full reference span.' });
  }
  if (mode === 'alignment') {
    const nearest = joints.reduce((best, joint) =>
      Math.abs(joint.coordinate - reference.coordinateMm) < Math.abs(best.coordinate - reference.coordinateMm) ? joint : best);
    return measured(Math.abs(nearest.coordinate - reference.coordinateMm), [jointEvidence(layout, nearest.index)]);
  }
  const ordered = [...joints].sort((a, b) => a.coordinate - b.coordinate);
  const sum = ordered.reduce((total, joint, index) => total + Math.abs(
    (joint.coordinate - reference.coordinateMm) + (ordered[ordered.length - index - 1].coordinate - reference.coordinateMm),
  ), 0);
  return measured(sum / ordered.length, ordered.map(joint => jointEvidence(layout, joint.index)));
}

function ringArea(ring: Ring): number {
  const [originX, originY] = ring[0] ?? [0, 0];
  return Math.abs(ring.reduce((sum, [x, y], index) => {
    const [nextX, nextY] = ring[(index + 1) % ring.length];
    return sum + (x - originX) * (nextY - originY) - (y - originY) * (nextX - originX);
  }, 0)) / 2;
}

export function surfaceArea(surface: MultiPolygon): number {
  return surface.reduce((sum, polygon) => sum + ringArea(polygon.outer)
    - polygon.holes.reduce((removed, hole) => removed + ringArea(hole), 0), 0);
}

function doorwayMeasure(layout: LayoutResult, doorways: NonNullable<EvaluationContext['doorways']>, tolerance: number): Measure {
  const { targets, contains } = doorways;
  if (!targets.some(target => layout.input.domain.surface.some(shape => contains(target.floorPoint, shape)))) {
    return { value: { state: 'not-applicable', reason: 'Doorway floor points lie outside the effective tiling surface.' },
      evidence: targets.flatMap(target => doorwayEvidence(layout, target, contains, tolerance)) };
  }
  const evidence = targets.flatMap(target => doorwayEvidence(layout, target, contains, tolerance));
  return measured(evidence.filter(ref => ref.kind === 'tile').length, evidence);
}

function doorwayEvidence(
  layout: LayoutResult, target: NonNullable<EvaluationContext['doorways']>['targets'][number],
  contains: NonNullable<EvaluationContext['doorways']>['contains'], tolerance: number,
): EvidenceRef[] {
  const { floorPoint, openingId, roomId } = target;
  const evidence: EvidenceRef[] = [
    { layoutId: layout.id, kind: 'opening', objectId: openingId },
    { layoutId: layout.id, kind: 'room', objectId: roomId },
  ];
  // Reject a point lying on a tile joint or on the boundary of a clipped component.
  const [x, y] = floorPoint;
  const cross: readonly Point[] = [[x, y], [x - 0.01, y], [x + 0.01, y], [x, y - 0.01], [x, y + 0.01]];
  const fullTile = layout.tiles.find(tile => {
    const [component] = tile.components;
    return tile.components.length === 1 && component.shape.holes.length === 0
      && Math.abs(surfaceArea([tile.nominal]) - surfaceArea([component.shape])) <= tolerance
      && cross.every(point => contains(point, component.shape));
  });
  if (fullTile) evidence.push({ layoutId: layout.id, kind: 'tile', objectId: fullTile.id });
  return evidence;
}

function focusMeasure(layout: LayoutResult, focus: EvaluationContext['focus'], tolerance: number): Measure {
  if (!focus) return state({ state: 'missing', reason: 'A confirmed focus region and intersection port are required.' });
  if (!Number.isFinite(tolerance) || tolerance < 0) {
    return state({ state: 'invalid', reason: 'Area tolerance must be finite and nonnegative.' });
  }
  try {
    const domain = layout.input.domain.surface;
    const denominator = focus.intersectionArea(domain, focus.surface);
    if (!Number.isFinite(denominator) || denominator < 0) {
      return state({ state: 'invalid', reason: 'Focus intersection area is invalid.' });
    }
    if (denominator <= tolerance) return state({ state: 'not-applicable', reason: 'Focus region has no measurable area in the domain.' });
    let numerator = 0;
    const evidence: EvidenceRef[] = [];
    for (const tile of layout.tiles) {
      if (tile.components.length !== 1) continue;
      const component = tile.components[0];
      const nominalArea = surfaceArea([tile.nominal]);
      const actualArea = surfaceArea([component.shape]);
      if (![actualArea, nominalArea].every(area => Number.isFinite(area) && area > 0)
        || actualArea - nominalArea > tolerance) {
        return state({ state: 'invalid', reason: 'Nominal and installed tile area disagree with the clipping contract.' });
      }
      if (nominalArea - actualArea > tolerance) continue;
      const overlap = focus.intersectionArea([component.shape], focus.surface);
      if (!Number.isFinite(overlap) || overlap < 0 || overlap - actualArea > tolerance) {
        return state({ state: 'invalid', reason: 'Tile intersection area is invalid.' });
      }
      if (overlap > 0) {
        numerator += overlap;
        evidence.push({ layoutId: layout.id, kind: 'component', objectId: component.id });
      }
    }
    return numerator - denominator > tolerance
      ? state({ state: 'invalid', reason: 'Focus coverage exceeds the domain intersection.' })
      : measured(Math.min(numerator / denominator, 1), evidence);
  } catch {
    return state({ state: 'failed', reason: 'The polygon intersection port failed.' });
  }
}

function rectangle(polygon: Polygon): readonly [width: number, height: number] | undefined {
  if (polygon.holes.length || polygon.outer.length !== 4) return undefined;
  const x = [...new Set(polygon.outer.map(point => point[0]))].sort((a, b) => a - b);
  const y = [...new Set(polygon.outer.map(point => point[1]))].sort((a, b) => a - b);
  const edgeIsAxisAligned = ([a, b]: readonly [Point, Point]) =>
    (a[0] === b[0]) !== (a[1] === b[1]);
  if (x.length !== 2 || y.length !== 2 || ![...x, ...y].every(Number.isFinite)
    || !polygon.outer.every((point, index) => edgeIsAxisAligned([point, polygon.outer[(index + 1) % 4]]))) {
    return undefined;
  }
  return [x[1] - x[0], y[1] - y[0]];
}

function edgeMeasure(layout: LayoutResult): Measure {
  let minimum = Infinity;
  let evidence: EvidenceRef[] = [];
  for (const tile of layout.tiles) {
    const nominal = rectangle(tile.nominal);
    if (!nominal || tile.components.length !== 1) {
      return state({ state: 'not-applicable', reason: 'Rectangular cut width requires one axis-aligned rectangular component per tile.' });
    }
    const component = tile.components[0];
    const size = rectangle(component.shape);
    if (!size) return state({ state: 'not-applicable', reason: 'A non-rectangular component requires a different width measure.' });
    if (size.some((length, index) => !Number.isFinite(length) || length > nominal[index])) {
      return state({ state: 'invalid', reason: 'Installed dimensions exceed nominal dimensions.' });
    }
    const cut = Math.min(...size.filter((length, index) => length < nominal[index]));
    if (cut === Infinity) continue;
    const reference: EvidenceRef = { layoutId: layout.id, kind: 'component', objectId: component.id };
    if (cut < minimum) {
      minimum = cut;
      evidence = [reference];
    } else if (cut === minimum) {
      evidence.push(reference);
    }
  }
  return minimum === Infinity
    ? state({ state: 'not-applicable', reason: 'The evaluated layout contains no measurable rectangular cuts.' })
    : measured(minimum, evidence);
}

function envelopeMeasure(layout: LayoutResult, tolerance: number): Measure {
  if (!Number.isFinite(tolerance) || tolerance < 0) return state({state:'invalid',reason:'A finite nonnegative area tolerance is required.'});
  let minimum = Infinity;
  let evidence: EvidenceRef[] = [];
  for (const tile of layout.tiles) {
    const nominal = surfaceArea([tile.nominal]);
    const actual = surfaceArea(tile.components.map(component=>component.shape));
    if (!Number.isFinite(actual) || !Number.isFinite(nominal) || nominal <= 0 || actual > nominal+tolerance)
      return state({state:'invalid',reason:'Installed and nominal areas disagree.'});
    if (tile.components.length === 1 && Math.abs(nominal-actual) <= tolerance) continue;
    for (const component of tile.components) {
      const points = [...component.shape.outer].sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
      const cross = (a: Point,b: Point,c: Point)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
      const half = (values: readonly Point[])=>{
        const hull: Point[]=[];
        for (const point of values) {
          if (!point.every(Number.isFinite)) return [];
          while(hull.length>1 && cross(hull[hull.length-2],hull[hull.length-1],point)<=0) hull.pop();
          hull.push(point);
        }
        return hull.slice(0,-1);
      };
      const hull=[...half(points),...half([...points].reverse())];
      if(hull.length<3) return state({state:'invalid',reason:'Cut component has no valid convex envelope.'});
      const width=Math.min(...hull.map((a,i)=>{
        const b=hull[(i+1)%hull.length],length=Math.hypot(b[0]-a[0],b[1]-a[1]);
        const projections=hull.map(p=>((p[0]-a[0])*(b[1]-a[1])-(p[1]-a[1])*(b[0]-a[0]))/length);
        return Math.max(...projections)-Math.min(...projections);
      }));
      const reference: EvidenceRef={layoutId:layout.id,kind:'component',objectId:component.id};
      if(width<minimum){minimum=width;evidence=[reference];}
      else if(width===minimum)evidence.push(reference);
    }
  }
  return minimum===Infinity ? state({state:'not-applicable',reason:'No cut component to measure.'}) : measured(minimum,evidence);
}

export function evaluateLayout(snapshot: DesignSnapshot, layout: LayoutResult, context: EvaluationContext): readonly EvaluationResult[] {
  const domain = layout.input.domain;
  const sameRevision = snapshot.planId === domain.planId && snapshot.spaceRevision === domain.spaceRevision
    && snapshot.designRevision === domain.designRevision && snapshot.zones.some(zone => zone.id === domain.zoneId);
  const supportedScope = context.scope.kind === 'zone' && context.scope.id === domain.zoneId;
  const doorways = context.doorways;
  function metric(metricId: string, unit: string, calculate: () => Measure): EvaluationResult {
    const measure = sameRevision && supportedScope
      ? calculate()
      : state({ state: 'invalid', reason: 'The snapshot or zone scope does not match the layout.' });
    return { metricId, unit, ...measure, layoutId: layout.id, revision: snapshot.designRevision, scope: context.scope };
  }
  return [
    metric(metricIds.symmetry, 'mm', () => jointMeasure(layout, context.symmetry, 'mirror')),
    metric(metricIds.alignment, 'mm', () => jointMeasure(layout, context.alignment, 'alignment')),
    metric(metricIds.focus, 'ratio', () => focusMeasure(layout, context.focus, context.areaToleranceMm2)),
    context.edgeMode === 'envelope'
      ? metric(metricIds.envelope, 'mm', () => envelopeMeasure(layout, context.areaToleranceMm2))
      : metric(metricIds.edge, 'mm', () => edgeMeasure(layout)),
    ...(doorways?.targets.length ? [metric(metricIds.doorway, 'count', () =>
      doorwayMeasure(layout, doorways, context.areaToleranceMm2))] : []),
  ];
}
