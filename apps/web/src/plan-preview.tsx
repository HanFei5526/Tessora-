import type { MouseEvent } from 'react';
import type { FloorPlan, Point, Polygon, TileInstance } from '@tessora/contracts';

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

export type ShapeSelection = { kind: 'room' | 'element'; id: string };

interface PreviewProps {
  readonly plan: FloorPlan;
  readonly name: string;
  readonly selected: ShapeSelection | null;
  readonly tiles: readonly TileInstance[];
  readonly drawing?: readonly Point[];
  readonly onAdd: (point: Point) => void;
  readonly onSelect: (selection: ShapeSelection | null) => void;
  readonly onVertex: (index: number) => void;
}

export function PlanPreview({ plan, name, selected, tiles, drawing, onAdd, onSelect, onVertex }: PreviewProps) {
  const shapes = [
    ...plan.rooms.map(room => ({ id: room.id, shape: room.boundary, kind: 'room' as const })),
    ...plan.elements.filter(element => element.id !== 'studio-focus').map(element => ({ id: element.id, shape: element.footprint, kind: 'element' as const })),
  ];
  const selectedShape = shapes.find(shape => shape.id === selected?.id && shape.kind === selected.kind)?.shape;
  const viewBox = previewBox([...shapes.map(item => item.shape), ...plan.connections.map(edge => edge.threshold)]);
  const markRadius = Number(viewBox.split(' ')[2]) * 0.008;

  function handleClick(event: MouseEvent<SVGSVGElement>) {
    if (!drawing) {
      onSelect(null);
      return;
    }
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    onAdd([Math.round(point.x), Math.round(-point.y)]);
  }

  return (
    <svg className={drawing ? 'plan drawing' : 'plan'} role="group" aria-label={name + '二维画布'} viewBox={viewBox} onClick={handleClick}>
      {plan.connections.map(edge => <path key={edge.openingId} className="threshold" d={polygonPath(edge.threshold)} fillRule="evenodd" />)}
      {shapes.map(({ id, shape, kind }) =>
        <path key={kind + ':' + id} className={kind + (id === selected?.id && kind === selected.kind ? ' selected' : '')}
          d={polygonPath(shape)} fillRule="evenodd" vectorEffect="non-scaling-stroke" onClick={event => {
            if (!drawing) { event.stopPropagation(); onSelect({ kind, id }); }
          }} />,
      )}
      <g className="tiles" aria-hidden="true">
        {tiles.flatMap(tile => tile.components.map(component =>
          <path key={tile.id + ':' + component.id} d={polygonPath(component.shape)} fillRule="evenodd" vectorEffect="non-scaling-stroke" />,
        ))}
      </g>
      {plan.elements.filter(element => element.id === 'studio-focus').map(element =>
        <path key={element.id} className="focus-region" d={polygonPath(element.footprint)} vectorEffect="non-scaling-stroke" />,
      )}
      {!drawing && selectedShape?.outer.map(([x, y], index) => <circle key={index} className="vertex"
        cx={x} cy={-y} r={markRadius} vectorEffect="non-scaling-stroke" onClick={event => {
          event.stopPropagation(); onVertex(index);
        }} />)}
      {drawing && <g className="draft-geometry" pointerEvents="none">
        <polyline points={drawing.map(point => toSvgPoint(point).join(',')).join(' ')} vectorEffect="non-scaling-stroke" />
        {drawing.map(([x, y], index) => <circle key={index} cx={x} cy={-y} r={markRadius} />)}
      </g>}
    </svg>
  );
}
