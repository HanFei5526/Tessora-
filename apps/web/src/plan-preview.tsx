import { useRef } from 'react';
import type { MouseEvent, PointerEvent } from 'react';
import type { FloorPlan, Point, Polygon, TileInstance, Wall } from '@tessora/contracts';

export function toSvgPoint([x, y]: Point): Point {
  return [x, -y];
}

export function polygonPath(polygon: Polygon): string {
  return [polygon.outer, ...polygon.holes].map(ring =>
    'M ' + ring.map(point => toSvgPoint(point).join(' ')).join(' L ') + ' Z').join(' ');
}

export function previewBox(polygons: readonly Polygon[]): string {
  const points = polygons.flatMap(polygon => [polygon.outer, ...polygon.holes].flatMap(ring => ring.map(toSvgPoint)));
  if (points.length === 0) return '0 -4500 6000 4500';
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

function wallPieces(wall: Wall, plan: FloorPlan): Polygon[] {
  const [start, end] = wall.axis;
  const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
  if (!(length > 0)) return [];
  const dx = (end[0] - start[0]) / length;
  const dy = (end[1] - start[1]) / length;
  const half = wall.thickness / 2;
  const openings = plan.openings.filter(opening => opening.wallId === wall.id)
    .map(opening => opening.spanMm).sort((a, b) => a[0] - b[0]);
  const pieces: Polygon[] = [];
  const point = (along: number, normal: number): Point =>
    [start[0] + along * dx - normal * dy, start[1] + along * dy + normal * dx];
  function append(from: number, to: number) {
    if (to > from) pieces.push({ outer: [point(from, -half), point(to, -half), point(to, half), point(from, half)], holes: [] });
  }
  let from = -half;
  for (const [openingStart, openingEnd] of openings) {
    append(from, openingStart);
    from = Math.max(from, openingEnd);
  }
  append(from, length + half);
  return pieces;
}

export type ShapeSelection = { kind: 'room' | 'element'; id: string };

interface PreviewProps {
  readonly plan: FloorPlan;
  readonly name: string;
  readonly selected: ShapeSelection | null;
  readonly roomId?: string;
  readonly tiles: readonly TileInstance[];
  readonly drawing?: readonly Point[];
  readonly onAdd: (point: Point) => void;
  readonly onSelect: (selection: ShapeSelection | null) => void;
  readonly onVertex: (index: number) => void;
  readonly onGridDrag: (delta: Point, phase: 'move' | 'end' | 'cancel') => void;
}

export function PlanPreview({ plan, name, selected, roomId, tiles, drawing, onAdd, onSelect, onVertex, onGridDrag }: PreviewProps) {
  const gesture = useRef<{ id: number; origin: Point; transform: DOMMatrix; moved: boolean }>(undefined);
  const ignoreClick = useRef(false);

  function startGrid(event: PointerEvent<SVGSVGElement>) {
    if (drawing || gesture.current || event.button !== 0 || !(event.target as Element).closest('.tiles path')) return;
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return;
    gesture.current = { id: event.pointerId, origin: [event.clientX, event.clientY], transform: matrix.inverse(), moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function updateGrid(event: PointerEvent<SVGSVGElement>, phase: 'move' | 'end' | 'cancel') {
    const drag = gesture.current;
    if (!drag || drag.id !== event.pointerId) return;
    if (phase !== 'move') {
      gesture.current = undefined;
      if (drag.moved) {
        ignoreClick.current = true;
        setTimeout(() => { ignoreClick.current = false; }, 0);
      }
    }
    const x = event.clientX - drag.origin[0];
    const y = event.clientY - drag.origin[1];
    if (!drag.moved && Math.hypot(x, y) < 3) return;
    drag.moved = true;
    const delta = new DOMPoint(x, y, 0, 0).matrixTransform(drag.transform);
    onGridDrag([delta.x, -delta.y], phase);
  }
  const shapes = [
    ...plan.rooms.map(room => ({ id: room.id, shape: room.boundary, kind: 'room' as const })),
    ...plan.elements.filter(element => element.id !== 'studio-focus').map(element => ({ id: element.id, shape: element.footprint, kind: 'element' as const })),
  ];
  const selectedShape = shapes.find(shape => shape.id === selected?.id && shape.kind === selected.kind)?.shape;
  const wallShapes = plan.walls.flatMap(wall => wallPieces(wall, plan).map((shape, index) => ({
    id: wall.id + ':' + index, shape,
    room: plan.rooms.find(room => room.wallBoundary?.wallIds.some(id => id === wall.id)),
  })));
  const viewBox = previewBox([...shapes.map(item => item.shape), ...plan.connections.map(edge => edge.threshold), ...wallShapes.map(wall => wall.shape)]);
  const markRadius = Number(viewBox.split(' ')[2]) * 0.008;

  function handleClick(event: MouseEvent<SVGSVGElement>) {
    if (ignoreClick.current) return;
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
    <svg className={drawing ? 'plan drawing' : 'plan'} role="group" aria-label={name + '二维画布'} viewBox={viewBox} onClick={handleClick}
      onPointerDown={startGrid} onPointerMove={event => updateGrid(event, 'move')}
      onPointerUp={event => updateGrid(event, 'end')} onPointerCancel={event => updateGrid(event, 'cancel')}
      onLostPointerCapture={event => updateGrid(event, 'cancel')}>
      {plan.connections.map(edge => <path key={edge.openingId} className="threshold" d={polygonPath(edge.threshold)} fillRule="evenodd" />)}
      {shapes.map(({ id, shape, kind }) =>
        <path key={kind + ':' + id} className={kind + (id === selected?.id && kind === selected.kind ? ' selected' : '')}
          d={polygonPath(shape)} fillRule="evenodd" vectorEffect="non-scaling-stroke" onClick={event => {
            if (ignoreClick.current) return;
            if (!drawing) { event.stopPropagation(); onSelect({ kind, id }); }
          }} />,
      )}
      {wallShapes.map(wall => <path key={wall.id} className="wall" d={polygonPath(wall.shape)} onClick={event => {
        if (!drawing && wall.room) { event.stopPropagation(); onSelect({ kind: 'room', id: wall.room.id }); }
      }} />)}
      <g className="tiles" aria-hidden="true" onClick={event => {
        event.stopPropagation();
        if (!ignoreClick.current && !drawing && roomId) onSelect({ kind: 'room', id: roomId });
      }}>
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
