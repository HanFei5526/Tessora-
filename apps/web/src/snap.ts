import type { FloorPlan, Point, Polygon } from '@tessora/contracts';

export interface SnapOptions {
  readonly endpoint: boolean;
  readonly edge: boolean;
  readonly ortho: boolean;
  readonly perpendicular?: boolean;
}

export interface SnapGuide {
  readonly kind: 'endpoint' | 'edge' | 'ortho';
  readonly point: Point;
  readonly segment?: readonly [Point, Point];
  readonly label?: string;
}

export interface SnapResult {
  readonly point: Point;
  readonly guides: readonly SnapGuide[];
  readonly kind?: 'endpoint' | 'edge' | 'ortho';
}

function projectOnSegment(p: Point, a: Point, b: Point): { point: Point; distance: number; t: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) return { point: a, distance: Math.hypot(p[0] - a[0], p[1] - a[1]), t: 0 };
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  const proj: Point = [a[0] + t * dx, a[1] + t * dy];
  return { point: proj, distance: Math.hypot(p[0] - proj[0], p[1] - proj[1]), t };
}

export function snapPoint(
  raw: Point,
  plan: FloorPlan,
  draftPoints: readonly Point[],
  toleranceMm: number,
  options: SnapOptions,
  scope: 'model' | 'interior' = 'model',
  visibleBoundaries: readonly Polygon[] = [],
): SnapResult {
  if (scope === 'interior') plan = { ...plan, walls: [], elements: [] };
  const candidates: Point[] = [
    ...draftPoints,
    ...visibleBoundaries.flatMap(shape => shape.outer),
    ...plan.walls.flatMap(w => w.axis),
    ...plan.rooms.flatMap(r => r.boundary.outer),
    ...plan.elements.filter(e => e.id !== 'studio-focus').flatMap(e => e.footprint.outer),
  ];

  const anchor = draftPoints.at(-1);
  if (anchor && (options.perpendicular ?? options.ortho)) {
    const targets: (readonly [Point, Point])[] = scope === 'model'
      ? plan.walls.map(wall => wall.axis)
      : [...visibleBoundaries, ...plan.rooms.map(room => room.boundary)]
        .flatMap(shape => shape.outer.map((a, i) => [a, shape.outer[(i + 1) % shape.outer.length]] as const));
    let best: {point: Point; distance: number; target: readonly [Point, Point]} | undefined;
    for (const target of targets) {
      const [a, b] = target;
      const dx = b[0]-a[0], dy = b[1]-a[1], lengthSq = dx*dx+dy*dy;
      if (lengthSq <= 1) continue;
      const t = ((anchor[0]-a[0])*dx+(anchor[1]-a[1])*dy)/lengthSq;
      if (t < 0 || t > 1) continue; // No perpendicular point on an imaginary wall extension.
      const point: Point = [a[0]+t*dx,a[1]+t*dy];
      if (Math.hypot(point[0]-anchor[0],point[1]-anchor[1]) <= toleranceMm) continue;
      const distance = Math.hypot(raw[0]-point[0],raw[1]-point[1]);
      if (distance <= toleranceMm && (!best || distance < best.distance)) best = {point,distance,target};
    }
    if (best) return {point:best.point,kind:'ortho',guides:[
      {kind:'ortho',point:best.point,segment:[anchor,best.point],label:'垂直交汇 · 90°'},
      {kind:'edge',point:best.point,segment:best.target},
    ]};
  }

  if(scope==='model'&&options.endpoint)for(const {axis:[a,b]} of plan.walls){
    const point:Point=[(a[0]+b[0])/2,(a[1]+b[1])/2]
    if(Math.hypot(raw[0]-point[0],raw[1]-point[1])<=toleranceMm&&Math.hypot(a[0]-b[0],a[1]-b[1])>4*toleranceMm)
      return {point,kind:'edge',guides:[{point,kind:'edge',label:'墙中点',segment:[a,b]}]}
  }
  if (options.endpoint) {
    let bestPt: Point | undefined;
    let bestDist = toleranceMm;
    for (const pt of candidates) {
      const dist = Math.hypot(raw[0] - pt[0], raw[1] - pt[1]);
      if (dist <= bestDist) {
        bestDist = dist;
        bestPt = scope === 'interior' ? pt : [Math.round(pt[0]), Math.round(pt[1])];
      }
    }
    if (bestPt) {
      return { point: bestPt, kind: 'endpoint', guides: [{ kind: 'endpoint', point: bestPt, label: scope === 'interior' ? (visibleBoundaries.length ? '墙边角点' : '墙内角点') : '端点' }] };
    }
  }

  let working: Point = [Math.round(raw[0]), Math.round(raw[1])];
  const guides: SnapGuide[] = [];
  let kind: SnapResult['kind'];

  if (options.edge) {
    const segments: (readonly [Point, Point])[] = [
      ...visibleBoundaries.flatMap(shape => shape.outer.map((pt, i) => [pt, shape.outer[(i + 1) % shape.outer.length]] as const)),
      ...plan.walls.map(w => w.axis),
      ...plan.rooms.flatMap(r => r.boundary.outer.map((pt, i) => [pt, r.boundary.outer[(i + 1) % r.boundary.outer.length]] as const)),
    ];
    let bestProj: { point: Point; distance: number; seg: readonly [Point, Point] } | undefined;
    for (const seg of segments) {
      const proj = projectOnSegment(raw, seg[0], seg[1]);
      if (proj.distance <= toleranceMm && (!bestProj || proj.distance < bestProj.distance)) {
        bestProj = { ...proj, seg };
      }
    }
    if (bestProj) {
      working = bestProj.point;
      kind = 'edge';
      guides.push({ kind: 'edge', point: working, segment: bestProj.seg, label: scope === 'interior' ? (visibleBoundaries.length ? '墙边线' : '墙内边线') : '边线' });
      return { point: working, kind, guides };
    }
  }

  if (options.ortho && anchor) {
    const refs = candidates.filter(point => point[0] !== anchor[0] || point[1] !== anchor[1]);
    const closest = (axis: 0 | 1) => refs.filter(point => Math.abs(point[axis] - raw[axis]) <= toleranceMm)
      .sort((a, b) => Math.abs(a[axis] - raw[axis]) - Math.abs(b[axis] - raw[axis]))[0];
    const xRef = closest(0);
    const yRef = closest(1);
    if ((xRef && (yRef || Math.abs(raw[1] - anchor[1]) <= toleranceMm))
      || (yRef && Math.abs(raw[0] - anchor[0]) <= toleranceMm)) {
      const x = xRef?.[0] ?? (Math.abs(raw[0] - anchor[0]) <= toleranceMm ? anchor[0] : raw[0]);
      const y = yRef?.[1] ?? (Math.abs(raw[1] - anchor[1]) <= toleranceMm ? anchor[1] : raw[1]);
      const point: Point = [x, y];
      const refsAndLabels = [
        ...(xRef ? [{ reference: xRef, label: '与顶点垂直对齐' }] : []),
        ...(yRef ? [{ reference: yRef, label: '与顶点水平对齐' }] : []),
      ];
      return { point, kind: 'ortho', guides: refsAndLabels.map(({ reference, label }) => ({
        kind: 'ortho', point, segment: [reference, point], label,
      })) };
    }
  }
  // Prefer a right-angle continuation of the last wall, including slanted walls.
  if ((options.perpendicular ?? options.ortho) && anchor && draftPoints.length >= 2) {
    const previous = draftPoints[draftPoints.length - 2];
    const dx = anchor[0] - previous[0], dy = anchor[1] - previous[1];
    const length = Math.hypot(dx, dy);
    if (length > 1) {
      const ux = -dy / length, uy = dx / length;
      const along = (raw[0] - anchor[0]) * ux + (raw[1] - anchor[1]) * uy;
      const point: Point = [anchor[0] + along * ux, anchor[1] + along * uy];
      if (Math.abs(along) > toleranceMm && Math.hypot(raw[0] - point[0], raw[1] - point[1]) <= toleranceMm) {
        return {point, kind: 'ortho', guides: [{kind: 'ortho', point, segment: [anchor, point], label: '垂直 · 90°'}]};
      }
    }
  }
  if (options.ortho && anchor) {
    const segments: (readonly [Point, Point])[] = [
      ...plan.walls.map(wall => wall.axis),
      ...plan.rooms.flatMap(room => room.boundary.outer.map((a, i) => [a, room.boundary.outer[(i + 1) % room.boundary.outer.length]] as const)),
      ...draftPoints.slice(1).map((b, i) => [draftPoints[i], b] as const),
    ];
    let best: { point: Point; distance: number; label: string } | undefined;
    for (const [a, b] of segments) {
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const length = Math.hypot(dx, dy);
      if (!(length > 0)) continue;
      for (const [ux, uy, label] of [[dx / length, dy / length, '平行'], [-dy / length, dx / length, '垂直']] as const) {
        if (label === '垂直' && options.perpendicular === false) continue;
        const along = (raw[0] - anchor[0]) * ux + (raw[1] - anchor[1]) * uy;
        if (Math.abs(along) < 1) continue;
        const point: Point = [anchor[0] + along * ux, anchor[1] + along * uy];
        const distance = Math.hypot(raw[0] - point[0], raw[1] - point[1]);
        if (distance <= toleranceMm && (!best || distance < best.distance)) best = { point, distance, label };
      }
    }
    if (best) return { point: best.point, kind: 'ortho', guides: [
      { kind: 'ortho', point: best.point, segment: [anchor, best.point], label: best.label },
    ] };
  }
  if (options.ortho && anchor) {
    const dx = raw[0] - anchor[0];
    const dy = raw[1] - anchor[1];
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      const angle = Math.atan2(dy, dx);
      const step = Math.PI / 4; // Snap to 0/45/90/135...
      const snappedIndex = Math.round(angle / step);
      const snappedAngle = snappedIndex * step;
      const angleDiff = Math.abs(angle - snappedAngle);
      const perpDist = Math.abs(len * Math.sin(angleDiff));
      if (perpDist <= Math.max(toleranceMm * 0.9, len * 0.09)) {
        const projLen = len * Math.cos(angleDiff);
        if (snappedIndex % 4 === 0 || Math.abs(snappedIndex % 4) === 2) {
          working = [Math.round(anchor[0] + projLen * Math.sign(Math.cos(snappedAngle))), Math.round(anchor[1])];
        } else if (Math.abs(snappedIndex % 4) === 1 || Math.abs(snappedIndex % 4) === 3) {
          if (Math.abs(Math.cos(snappedAngle)) < 0.1) {
            working = [Math.round(anchor[0]), Math.round(anchor[1] + projLen * Math.sign(Math.sin(snappedAngle)))];
          } else {
            working = [
              Math.round(anchor[0] + projLen * Math.cos(snappedAngle)),
              Math.round(anchor[1] + projLen * Math.sin(snappedAngle)),
            ];
          }
        }
        kind = 'ortho';
        guides.push({ kind: 'ortho', point: working, segment: [anchor, working], label: `${Math.round((snappedAngle * 180) / Math.PI)}°` });
      }
    }
  }

  return { point: working, kind, guides };
}

export function pointAtLength(anchor: Point, directionTarget: Point, lengthMm: number): Point | null {
  if (!Number.isFinite(lengthMm) || lengthMm <= 0) return null;
  const dx = directionTarget[0] - anchor[0];
  const dy = directionTarget[1] - anchor[1];
  const dist = Math.hypot(dx, dy);
  const ux = dist > 1e-6 ? dx / dist : 1;
  const uy = dist > 1e-6 ? dy / dist : 0;
  return [Math.round(anchor[0] + ux * lengthMm), Math.round(anchor[1] + uy * lengthMm)];
}

export function findWallHit(
  point: Point,
  plan: FloorPlan,
  extraToleranceMm = 80,
): { readonly wallId: string; readonly alongMm: number; readonly wallLengthMm: number } | null {
  let best: { wallId: string; alongMm: number; wallLengthMm: number; dist: number } | undefined;
  for (const wall of plan.walls) {
    const [a, b] = wall.axis;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len <= 1) continue;
    const proj = projectOnSegment(point, a, b);
    const limit = Math.max(wall.thickness / 2 + extraToleranceMm, extraToleranceMm);
    if (proj.distance <= limit && (!best || proj.distance < best.dist)) {
      best = { wallId: wall.id, alongMm: Math.round(proj.t * len), wallLengthMm: len, dist: proj.distance };
    }
  }
  return best ? { wallId: best.wallId, alongMm: best.alongMm, wallLengthMm: best.wallLengthMm } : null;
}
