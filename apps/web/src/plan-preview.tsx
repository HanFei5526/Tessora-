import type { FloorPlan, Point, Polygon } from '@tessora/contracts';

export function toSvgPoint([x, y]: Point): Point {
  return [x, -y];
}

export function polygonPath(polygon: Polygon): string {
  return [polygon.outer, ...polygon.holes].map(ring =>
    'M ' + ring.map(point => toSvgPoint(point).join(' ')).join(' L ') + ' Z').join(' ');
}

export function previewBox(polygons: readonly Polygon[]): string {
  const points = polygons.flatMap(polygon => [polygon.outer, ...polygon.holes].flatMap(ring => ring.map(toSvgPoint)));
  if (points.length === 0) return '0 0 1000 1000';
  let [left, top] = points[0];
  let right = left;
  let bottom = top;
  for (const [x, y] of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  const width = right - left;
  const height = bottom - top;
  const padding = Math.max(width, height, 100) * 0.08;
  return [left - padding, top - padding, width + 2 * padding, height + 2 * padding].join(' ');
}

interface PreviewProps {
  readonly plan: FloorPlan;
  readonly name: string;
  readonly activeRoom?: string;
}
export function PlanPreview({ plan, name, activeRoom }: PreviewProps) {
  const shapes = [
    ...plan.rooms.map(room => ({ id: room.id, shape: room.boundary, kind: room.id === activeRoom ? 'active-room' : 'room' })),
    ...plan.connections.map(edge => ({ id: edge.openingId, shape: edge.threshold, kind: 'threshold' })),
    ...plan.elements.map(element => ({ id: element.id, shape: element.footprint, kind: element.role })),
  ];
  return (
    <figure className="plan-preview">
      <svg role="img" aria-label={name + '空间轮廓'} viewBox={previewBox(shapes.map(item => item.shape))}>
        {shapes.map(({ id, shape, kind }) =>
          <path key={kind + ':' + id} className={kind} d={polygonPath(shape)} fillRule="evenodd" vectorEffect="non-scaling-stroke" />,
        )}
      </svg>
      <figcaption>
        <span><i className="legend-room" aria-hidden="true" />房间轮廓</span>
        {plan.elements.some(element => element.role === 'confirmed-exclusion') &&
          <span><i className="legend-exclusion" aria-hidden="true" />物理排除区</span>}
        {plan.connections.length > 0 &&
          <span><i className="legend-threshold" aria-hidden="true" />连接门槛</span>}
      </figcaption>
    </figure>
  );
}
