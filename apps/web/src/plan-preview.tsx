import type { MaterialEstimate } from '@tessora/geometry';
import { TileTextureLayer } from './tile-texture-layer';
import type { SurfaceProject } from './tile-surfaces';
import { gridWallAlignment } from './grid-alignment';
import { summarizeTiles } from './tile-summary';
import { useEffect, useRef, useState } from 'react';
import type { MouseEvent, PointerEvent, WheelEvent } from 'react';
import type { FloorPlan, Point, Polygon, TileInstance, TileSpec, TilingZone } from '@tessora/contracts';
import { openingFootprint, wallPieces } from '@tessora/spatial';
import { findWallHit, snapPoint } from './snap';
import type { SnapGuide, SnapOptions } from './snap';

import {toSvgPoint,polygonPath} from './svg-path'
export {toSvgPoint,polygonPath}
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

function parseViewBox(box: string): [number, number, number, number] {
  const parts = box.split(' ').map(Number);
  return parts.length === 4 && parts.every(Number.isFinite) ? [parts[0], parts[1], parts[2], parts[3]] : [0, -4500, 6000, 4500];
}

export type ShapeSelection =
  | { kind: 'room'; id: string }
  | { kind: 'element'; id: string }
  | { kind: 'wall'; id: string }
  | { kind: 'opening'; id: string }
  | { kind: 'zone'; id: string };

export type CanvasToolMode =
  | 'select'
  | 'pan'
  | 'wall'
  | 'opening'
  | 'window'
  | 'column'
  | 'net-rect'
  | 'net-poly'
  | 'exclusion'
  | 'zone-rect'
  | 'zone-poly'
  | 'calibrate';

export interface UnderlayConfig {
  readonly url: string;
  readonly origin: Point;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly opacity: number;
  readonly visible: boolean;
}

export interface ZoneTileLayer {
  readonly surfaces?:SurfaceProject|null;
  readonly assignments?:readonly {readonly tileInstanceId:string;readonly faceId:string}[];
  readonly zoneId: string;
  readonly tiles: readonly TileInstance[];
  readonly tile?: TileSpec;
  readonly materialEstimate?:MaterialEstimate;
  readonly doorwayFullTileIds?: readonly string[];
  readonly narrowComponents?: readonly string[];
}

export type DoorDragTarget = Pick<NonNullable<ReturnType<typeof findWallHit>>, 'wallId' | 'wallLengthMm'> & {
  readonly offsetMm: number;
};

export const defaultColumnSizeMm = 400;

import {dimensions, footprint} from './lens'
import {Drawing} from './drawing'
interface PreviewProps {
  editor?:import('./layout-editor').LayoutEditor;
  furniture?:import('./lens').Item[];
  measure?:boolean;
  paper?:import('./building').Details;
  readonly surfaces?: SurfaceProject;
  readonly plan: FloorPlan;
  readonly name: string;
  readonly selected: ShapeSelection | null;
  readonly marqueeMode?: boolean;
  readonly selections?: readonly ShapeSelection[];
  readonly onBoxSelect?: (items: ShapeSelection[], additive: boolean) => void;
  readonly activeZoneId?: string;
  readonly zones?: readonly TilingZone[];
  readonly zoneTiles: readonly ZoneTileLayer[];
  readonly toolMode: CanvasToolMode;
  readonly drawing?: readonly Point[];
  readonly snapOptions: SnapOptions;
  readonly underlay?: UnderlayConfig;
  readonly fitTrigger?: number;
  readonly zoomStep?: { readonly id: number; readonly factor: number };
  readonly onHoverPoint?: (point: Point | undefined) => void;
  readonly onAdd: (point: Point) => void;
  readonly narrowThresholdMm?: number;
  readonly onWallDrag?: (wallId:string, delta:Point, phase:'move'|'end'|'cancel')=>void;
  readonly onOpeningDrag?: (openingId: string, target: DoorDragTarget | null, phase: 'move' | 'end' | 'cancel') => void;
  readonly onPlaceOpening?: (wallId: string, alongMm: number) => void;
  readonly onSelect: (selection: ShapeSelection | null) => void;
  readonly onVertex: (index: number) => void;
  readonly onVertexDrag?: (index: number, point: Point, phase: 'move' | 'end' | 'cancel') => void;
  readonly onGridDrag: (delta: Point, phase: 'move' | 'end' | 'cancel') => void;
}

export function PlanPreview({
  editor, furniture, measure, paper, surfaces, plan, name, selected, marqueeMode = false, selections = [], onBoxSelect, activeZoneId, zones = [], zoneTiles, toolMode, drawing,
  snapOptions, underlay, fitTrigger = 0, zoomStep, narrowThresholdMm = 50,
  onHoverPoint, onAdd, onPlaceOpening, onOpeningDrag, onWallDrag, onSelect, onVertex, onVertexDrag, onGridDrag,
}: PreviewProps) {
  const [ruler,setRuler]=useState<Point[]>([])
  useEffect(()=>setRuler([]),[measure,plan])
  const boxGesture = useRef<{id: number; x: number; y: number; additive: boolean} | undefined>(undefined);
  const [selectionBox, setSelectionBox] = useState<{x: number; y: number; width: number; height: number} | undefined>();
  const isSelected = (kind: ShapeSelection['kind'], id: string) => selections.length
    ? selections.some(item => item.kind === kind && item.id === id)
    : selected?.kind === kind && selected.id === id;
  const svgRef = useRef<SVGSVGElement>(null);
  const wallGesture = useRef<{id:number;wallId:string;origin:Point;inverse:DOMMatrix;moved:boolean}>(undefined);
  const doorGesture = useRef<{
    id: number; openingId: string; wallId: string; origin: Point; width: number; grabMm: number; moved: boolean;
  }>(undefined);
  const gridGesture = useRef<{ id: number; origin: Point; transform: DOMMatrix; moved: boolean }>(undefined);
  const panGesture = useRef<{ id: number; origin: Point; startBox: [number, number, number, number]; transform: DOMMatrix; moved: boolean }>(undefined);
  const vertexGesture = useRef<{ id: number; index: number; moved: boolean }>(undefined);
  const ignoreClick = useRef(false);
  const [customBox, setCustomBox] = useState<[number, number, number, number] | null>(null);
  const [hoverSnap, setHoverSnap] = useState<{ point: Point; guides: readonly SnapGuide[] } | null>(null);
  const [wallHoverId, setWallHoverId] = useState<string | null>(null);
  const [showAlignHints, setShowAlignHints] = useState(false);
  const alignHintTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    setCustomBox(null);
  }, [fitTrigger]);

  useEffect(() => () => clearTimeout(alignHintTimer.current), []);

  const shapes = [
    ...plan.rooms.map(room => ({ id: room.id, shape: room.boundary, kind: 'room' as const, isWall: Boolean(room.wallBoundary), isColumn: false })),
    ...plan.elements.filter(element => element.id !== 'studio-focus').map(element => ({
      id: element.id, shape: element.footprint, kind: 'element' as const, isWall: false, isColumn: element.kind === 'column',
    })),
  ];
  const wallShapes = plan.walls.flatMap(wall => wallPieces(wall, plan).map((shape, index) => ({
    key: wall.id + ':' + index, wallId: wall.id, shape,
  })));
  const zonePolygons = zones.flatMap(zone => zone.boundary ? [zone.boundary] : []);
  const underlayPoly: Polygon[] = underlay?.visible
    ? [{ outer: [
      underlay.origin,
      [underlay.origin[0] + underlay.widthMm, underlay.origin[1]],
      [underlay.origin[0] + underlay.widthMm, underlay.origin[1] + underlay.heightMm],
      [underlay.origin[0], underlay.origin[1] + underlay.heightMm],
    ], holes: [] }]
    : [];
  const autoBoxStr = previewBox([
    ...shapes.map(item => item.shape),
    ...plan.connections.map(edge => edge.threshold),
    ...wallShapes.map(wall => wall.shape),
    ...zonePolygons,
    ...underlayPoly,
  ]);
  const [baseX, baseY, baseWidth, baseHeight] = parseViewBox(autoBoxStr);
  const padX = paper ? 0.44 : 0.28;
  const padY = paper ? 0.30 : 0.25;
  const activeBox = customBox ?? [baseX - baseWidth * padX, baseY - baseHeight * padY,
    baseWidth * (1 + 2 * padX), baseHeight * (1 + 2 * padY)] as [number, number, number, number];
  useEffect(() => {
    if (!zoomStep || zoomStep.id === 0) return;
    setCustomBox(current => {
      const [vx, vy, vw, vh] = current ?? [baseX - baseWidth * padX, baseY - baseHeight * padY,
        baseWidth * (1 + 2 * padX), baseHeight * (1 + 2 * padY)];
      const nextW = Math.max(200, Math.min(200000, vw * zoomStep.factor));
      const nextH = Math.max(200, Math.min(200000, vh * zoomStep.factor));
      return [vx + (vw - nextW) / 2, vy + (vh - nextH) / 2, nextW, nextH];
    });
  }, [zoomStep]);
  const isDrawing = Boolean(drawing);
  useEffect(() => {
    if (isDrawing) setCustomBox(current => current ?? activeBox);
  }, [isDrawing]);
  const alignedWalls = showAlignHints && !drawing && toolMode === 'select'
    ? gridWallAlignment(zoneTiles.find(layer => layer.zoneId === activeZoneId)?.tiles ?? [],
      plan.rooms.filter(room => zones.find(zone => zone.id === activeZoneId)?.roomIds.includes(room.id)), [0, 0], 0.1) : [];
  const viewBox = activeBox.join(' ');
  const markRadius = Math.max(activeBox[2], activeBox[3]) * 0.0085;
  const isDrawingTool = Boolean(drawing);

  const selectedShape = selected?.kind === 'zone'
    ? zones.find(z => z.id === selected.id)?.boundary
    : shapes.find(shape => shape.id === selected?.id && shape.kind === selected.kind && !shape.isColumn)?.shape;

  function clientToWorld(clientX: number, clientY: number): Point | null {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (!matrix) return null;
    const pt = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    return [pt.x, -pt.y];
  }

  function snapWorld(raw: Point): { point: Point; guides: readonly SnapGuide[] } {
    const tol = Math.max(activeBox[2], activeBox[3]) * 0.018;
    const isZone = toolMode === 'zone-rect' || toolMode === 'zone-poly';
    return snapPoint(raw, plan, drawing ?? [], tol, snapOptions, isZone ? 'interior' : 'model', isZone ? wallShapes.map(wall => wall.shape) : []);
  }

  function handleWheel(event: WheelEvent<SVGSVGElement>) {
    if ((event.target as Element).closest('[data-layout-inputs]')) return;
    event.preventDefault();
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (!matrix) return;
    const pt = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    const factor = event.deltaY > 0 ? 1.15 : 1 / 1.15;
    const [vx, vy, vw, vh] = activeBox;
    const nextW = Math.max(200, Math.min(200000, vw * factor));
    const nextH = Math.max(200, Math.min(200000, vh * factor));
    const rx = (pt.x - vx) / vw;
    const ry = (pt.y - vy) / vh;
    setCustomBox([pt.x - rx * nextW, pt.y - ry * nextH, nextW, nextH]);
  }

  function handlePointerDown(event: PointerEvent<SVGSVGElement>) {
    if (toolMode === 'select' && event.button === 0 && (marqueeMode || event.target === event.currentTarget)) {
      boxGesture.current = {id: event.pointerId, x: event.clientX, y: event.clientY, additive: event.shiftKey};
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    if (event.button === 1 || (toolMode === 'pan' && event.button === 0)) {
      const matrix = event.currentTarget.getScreenCTM();
      if (!matrix) return;
      event.preventDefault();
      panGesture.current = {
        id: event.pointerId, origin: [event.clientX, event.clientY],
        startBox: activeBox, transform: matrix.inverse(), moved: false,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    if (drawing || gridGesture.current || vertexGesture.current || event.button !== 0) return;
    const target = event.target as Element;
    if (target.closest('.tiles.active-zone path')) {
      const matrix = event.currentTarget.getScreenCTM();
      if (!matrix) return;
      gridGesture.current = { id: event.pointerId, origin: [event.clientX, event.clientY], transform: matrix.inverse(), moved: false };
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  }

  function dragWall(event:PointerEvent<SVGSVGElement>,phase:'move'|'end'|'cancel') {
    const drag=wallGesture.current;
    if (!drag || drag.id!==event.pointerId) return false;
    if (phase!=='move') wallGesture.current=undefined;
    const x=event.clientX-drag.origin[0], y=event.clientY-drag.origin[1];
    if (!drag.moved && Math.hypot(x,y)<3) return true;
    drag.moved=true;
    const offset=new DOMPoint(x,y,0,0).matrixTransform(drag.inverse);
    onWallDrag?.(drag.wallId,[offset.x,-offset.y],phase);
    if (phase!=='move') {
      ignoreClick.current=true;
      setTimeout(()=>{ignoreClick.current=false;},0);
    }
    return true;
  }

  function handlePointerMove(event: PointerEvent<SVGSVGElement>) {
    if (dragWall(event,'move')) return;
    const box = boxGesture.current;
    if (box && box.id === event.pointerId) {
      const a = clientToWorld(box.x, box.y);
      const b = clientToWorld(event.clientX, event.clientY);
      if (a && b) setSelectionBox({x: Math.min(a[0], b[0]), y: -Math.max(a[1], b[1]),
        width: Math.abs(a[0]-b[0]), height: Math.abs(a[1]-b[1])});
      return;
    }
    const door = doorGesture.current;
    if (door && door.id === event.pointerId) {
      if (!door.moved && Math.hypot(event.clientX - door.origin[0], event.clientY - door.origin[1]) < 3) return;
      door.moved = true;
      const target = resolveDoorTarget(event, door);
      setWallHoverId(target?.wallId ?? null);
      onOpeningDrag?.(door.openingId, target, 'move');
      return;
    }
    const pan = panGesture.current;
    if (pan && pan.id === event.pointerId) {
      const dxPx = event.clientX - pan.origin[0];
      const dyPx = event.clientY - pan.origin[1];
      if (!pan.moved && Math.hypot(dxPx, dyPx) < 2) return;
      pan.moved = true;
      const delta = new DOMPoint(dxPx, dyPx, 0, 0).matrixTransform(pan.transform);
      const [bx, by, bw, bh] = pan.startBox;
      setCustomBox([bx - delta.x, by - delta.y, bw, bh]);
      return;
    }

    const vDrag = vertexGesture.current;
    if (vDrag && vDrag.id === event.pointerId && onVertexDrag) {
      const world = clientToWorld(event.clientX, event.clientY);
      if (!world) return;
      vDrag.moved = true;
      const snapped = snapWorld(world);
      setHoverSnap(snapped);
      onVertexDrag(vDrag.index, snapped.point, 'move');
      return;
    }

    const drag = gridGesture.current;
    if (drag && drag.id === event.pointerId) {
      const x = event.clientX - drag.origin[0];
      const y = event.clientY - drag.origin[1];
      if (!drag.moved && Math.hypot(x, y) < 3) return;
      drag.moved = true;
      clearTimeout(alignHintTimer.current);
      setShowAlignHints(true);
      const delta = new DOMPoint(x, y, 0, 0).matrixTransform(drag.transform);
      onGridDrag([delta.x, -delta.y], 'move');
      return;
    }

    if (isDrawingTool || (toolMode === 'opening' || toolMode === 'window') || toolMode === 'calibrate') {
      const world = clientToWorld(event.clientX, event.clientY);
      if (!world) return;
      const snapped = toolMode === 'column' ? { point: world, guides: [] } : snapWorld(world);
      setHoverSnap(snapped);
      onHoverPoint?.(snapped.point);
      if ((toolMode === 'opening' || toolMode === 'window')) {
        const hit = findWallHit(world, plan, Math.max(activeBox[2], activeBox[3]) * 0.015);
        setWallHoverId(hit?.wallId ?? null);
      } else {
        setWallHoverId(null);
      }
    } else if (hoverSnap) {
      setHoverSnap(null);
      setWallHoverId(null);
      onHoverPoint?.(undefined);
    }
  }

  function resolveDoorTarget(event: PointerEvent<SVGSVGElement>, door: NonNullable<typeof doorGesture.current>): DoorDragTarget | null {
    const point = clientToWorld(event.clientX, event.clientY);
    const hit = point && findWallHit(point, plan, Math.max(activeBox[2], activeBox[3]) * 0.015);
    return hit && { ...hit, offsetMm: hit.alongMm - (hit.wallId === door.wallId ? door.grabMm : door.width / 2) };
  }

  function finishPointer(event: PointerEvent<SVGSVGElement>, phase: 'end' | 'cancel') {
    if (dragWall(event,phase)) return;
    const box = boxGesture.current;
    if (box && box.id === event.pointerId) {
      boxGesture.current = undefined;
      setSelectionBox(undefined);
      if (phase === 'end' && Math.hypot(event.clientX-box.x, event.clientY-box.y) >= 3) {
        const left = Math.min(box.x, event.clientX), right = Math.max(box.x, event.clientX);
        const top = Math.min(box.y, event.clientY), bottom = Math.max(box.y, event.clientY);
        const items: ShapeSelection[] = [];
        event.currentTarget.querySelectorAll<SVGGraphicsElement>('[data-selection-kind]').forEach(node => {
          const bounds = node.getBoundingClientRect();
          const kind = node.dataset.selectionKind as ShapeSelection['kind'];
          const id = node.dataset.selectionId!;
          if (bounds.left >= left && bounds.right <= right && bounds.top >= top && bounds.bottom <= bottom
            && !items.some(item => item.kind === kind && item.id === id)) items.push({kind, id});
        });
        onBoxSelect?.(items, box.additive);
        ignoreClick.current = true;
        setTimeout(() => { ignoreClick.current = false; }, 0);
      }
      return;
    }
    const door = doorGesture.current;
    if (door && door.id === event.pointerId) {
      doorGesture.current = undefined;
      setWallHoverId(null);
      ignoreClick.current = true;
      setTimeout(() => { ignoreClick.current = false; }, 0);
      if (door.moved && phase === 'end') onOpeningDrag?.(door.openingId, resolveDoorTarget(event, door), 'end');
      else onOpeningDrag?.(door.openingId, null, 'cancel');
      return;
    }
    const pan = panGesture.current;
    if (pan && pan.id === event.pointerId) {
      panGesture.current = undefined;
      if (pan.moved) { ignoreClick.current = true; setTimeout(() => { ignoreClick.current = false; }, 0); }
      return;
    }

    const vDrag = vertexGesture.current;
    if (vDrag && vDrag.id === event.pointerId) {
      vertexGesture.current = undefined;
      if (vDrag.moved) {
        ignoreClick.current = true;
        setTimeout(() => { ignoreClick.current = false; }, 0);
        const world = clientToWorld(event.clientX, event.clientY);
        const snapped = world ? snapWorld(world).point : [0, 0] as const;
        onVertexDrag?.(vDrag.index, snapped, phase);
      }
      return;
    }

    const drag = gridGesture.current;
    if (!drag || drag.id !== event.pointerId) return;
    gridGesture.current = undefined;
    clearTimeout(alignHintTimer.current);
    const delay = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 650;
    alignHintTimer.current = setTimeout(() => setShowAlignHints(false), delay);
    if (drag.moved) {
      ignoreClick.current = true;
      setTimeout(() => { ignoreClick.current = false; }, 0);
    }
    const x = event.clientX - drag.origin[0];
    const y = event.clientY - drag.origin[1];
    if (!drag.moved) return;
    const delta = new DOMPoint(x, y, 0, 0).matrixTransform(drag.transform);
    onGridDrag([delta.x, -delta.y], phase);
  }

  function handleClick(event: MouseEvent<SVGSVGElement>) {
    if (ignoreClick.current || toolMode === 'pan') return;
    const world = clientToWorld(event.clientX, event.clientY);
    if (!world) return;

    if ((toolMode === 'opening' || toolMode === 'window') && onPlaceOpening) {
      const hit = findWallHit(world, plan, Math.max(activeBox[2], activeBox[3]) * 0.02);
      if (hit) onPlaceOpening(hit.wallId, hit.alongMm);
      return;
    }

    if (drawing) {
      onAdd(toolMode === 'column' ? world : snapWorld(world).point);
      return;
    }

    onSelect(null);
  }

  const lastDraft = drawing?.at(-1);
  const hoverPt = hoverSnap?.point;
  const draftDist = lastDraft && hoverPt ? Math.round(Math.hypot(hoverPt[0] - lastDraft[0], hoverPt[1] - lastDraft[1])) : null;
  const draftAngle = lastDraft && hoverPt
    ? Math.round((Math.atan2(hoverPt[1] - lastDraft[1], hoverPt[0] - lastDraft[0]) * 180) / Math.PI)
    : null;
  const isRectPreview = (toolMode === 'net-rect' || toolMode === 'zone-rect') && drawing?.length === 1 && hoverPt;

  const zoneColors = ['#3a5c4d', '#2b5b84', '#866e43', '#7a4b68', '#4f6d3a'];

  return (
    <svg
      ref={svgRef}
      className={[
        'plan',editor?'layout-mode':'', paper?'paper':'',
        isDrawingTool || (toolMode === 'opening' || toolMode === 'window') || toolMode === 'calibrate' ? 'drawing' : '',
        toolMode === 'pan' ? 'panning' : '',
      ].filter(Boolean).join(' ')}
      role="group"
      aria-label={name + '二维画布'}
      viewBox={viewBox}
      onWheel={handleWheel}
      onClickCapture={event => {
        if(editor){if(!(event.target as Element).closest('[data-layout-inputs]'))event.stopPropagation();return}
        if(measure){
          event.stopPropagation()
          const q=clientToWorld(event.clientX,event.clientY)
          if(q)setRuler(prev=>[...(prev.length===1?prev:[]),snapWorld(q).point])
          return
        }
        if (marqueeMode) { event.stopPropagation(); if (!ignoreClick.current) onSelect(null); } }}
      onClick={handleClick}
      onPointerDownCapture={event => {
        if ((event.target as Element).closest('[data-layout-inputs]')) return;
        if(editor&&event.button===0){event.stopPropagation();const q=clientToWorld(event.clientX,event.clientY);if(q)editor.down(event,q);return}
        if(measure){event.stopPropagation();return}
        if (marqueeMode && event.button === 0) {
          event.stopPropagation();
          handlePointerDown(event);
        }
      }}
      onPointerDown={event => {if (!(event.target as Element).closest('[data-layout-inputs]')) handlePointerDown(event)}}
      onPointerMove={e=>{if(!editor||!(e.buttons&1)){handlePointerMove(e);return}const q=clientToWorld(e.clientX,e.clientY);if(q)editor.move(e,q)}}
      onPointerUp={event => {editor?.end();finishPointer(event,'end')}}
      onPointerCancel={event => {editor?.end(true);finishPointer(event,'cancel')}}
      onLostPointerCapture={event => {editor?.end(true);finishPointer(event, 'cancel')}}
    >
      {underlay?.visible && (
        <image
          href={underlay.url}
          x={underlay.origin[0]}
          y={-(underlay.origin[1] + underlay.heightMm)}
          width={underlay.widthMm}
          height={underlay.heightMm}
          opacity={underlay.opacity}
          preserveAspectRatio="none"
          pointerEvents="none"
        />
      )}

      {shapes.map(({ id, shape, kind, isWall, isColumn }) => (
        <path
          key={kind + ':' + id}
          data-selection-kind={kind} data-selection-id={id}
          className={[
            kind,
            isWall ? 'wall-derived' : 'net-source',
            isColumn ? 'column' : '',
            isSelected(kind, id) ? 'selected' : '',
          ].join(' ')}
          d={polygonPath(shape)}
          fillRule="evenodd"
          vectorEffect="non-scaling-stroke"
          role={isColumn && toolMode === 'select' ? 'button' : undefined}
          aria-label={isColumn ? '矩形柱' : undefined}
          tabIndex={isColumn && toolMode === 'select' ? 0 : undefined}
          onKeyDown={event => {
            if (isColumn && toolMode === 'select' && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault();
              onSelect({ kind, id });
            }
          }}
          onClick={event => {
            if (ignoreClick.current || isDrawingTool || toolMode === 'pan' || (toolMode === 'opening' || toolMode === 'window')) return;
            event.stopPropagation();
            onSelect({ kind, id });
          }}
        >{isColumn && <title>矩形柱</title>}</path>
      ))}

      {paper&&<Drawing plan={plan} size={markRadius*1.42} details={paper} items={furniture}/>}
      {measure&&ruler.length>0&&<g stroke="#19679c" pointerEvents="none">
        {ruler.map(([x,y],i)=><circle key={i} cx={x} cy={-y} r={markRadius*.6} fill="#19679c"/>)}
        {ruler.length===2&&<><line x1={ruler[0][0]} y1={-ruler[0][1]} x2={ruler[1][0]} y2={-ruler[1][1]} strokeWidth={markRadius*.15}/>
        <text x={(ruler[0][0]+ruler[1][0])/2} y={-(ruler[0][1]+ruler[1][1])/2-markRadius} textAnchor="middle" fontSize={markRadius*1.8} stroke="white" strokeWidth={markRadius*.3} paintOrder="stroke">{Math.round(Math.hypot(ruler[1][0]-ruler[0][0],ruler[1][1]-ruler[0][1]))} mm</text></>}
      </g>}
      {wallShapes.map(wall => (
        <path
          key={wall.key} data-selection-kind="wall" data-selection-id={wall.wallId}
          className={[
            'wall',
            isSelected('wall', wall.wallId) ? 'selected' : '',
            wallHoverId === wall.wallId ? 'hovered' : '',
          ].filter(Boolean).join(' ')}
          d={polygonPath(wall.shape)}
          onPointerDown={event=>{
            if (!onWallDrag || toolMode!=='select' || event.button!==0 || event.shiftKey || drawing) return;
            const matrix=svgRef.current?.getScreenCTM();
            if (!matrix || plan.rooms.filter(r=>r.wallBoundary?.kind==='wall-loop' && r.wallBoundary.wallIds.includes(wall.wallId)).length!==2) return;
            event.stopPropagation();
            wallGesture.current={id:event.pointerId,wallId:wall.wallId,origin:[event.clientX,event.clientY],inverse:matrix.inverse(),moved:false};
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onClick={event => {
            if (ignoreClick.current || isDrawingTool || toolMode === 'pan') return;
            if ((toolMode === 'opening' || toolMode === 'window') && onPlaceOpening) {
              event.stopPropagation();
              const world = clientToWorld(event.clientX, event.clientY);
              const hit = world && findWallHit(world, plan, Math.max(activeBox[2], activeBox[3]) * 0.04);
              if (hit) onPlaceOpening(hit.wallId, hit.alongMm);
              return;
            }
            event.stopPropagation();
            onSelect({ kind: 'wall', id: wall.wallId });
          }}
        />
      ))}

      {[...plan.openings, ...plan.windows ?? []].map((opening, index) => {
        const wall = plan.walls.find(item => item.id === opening.wallId);
        const footprint = wall && openingFootprint(wall, opening.spanMm);
        if (!wall || !footprint) return null;
        const editable = toolMode === 'select' && Boolean(onOpeningDrag);
        const id = opening.id;
        const width = opening.spanMm[1] - opening.spanMm[0];
        const select = () => onSelect({ kind: 'opening', id });
        const pane = 'sillMm' in opening;
        const label = `${pane ? '窗户' : '门洞'} ${index + 1 - (pane ? plan.openings.length : 0)} · ${Number(width.toFixed(2))} mm`;
        return <path
          key={id} data-window={pane || undefined}
          style={pane ? { fill:'#afdfed', stroke:isSelected('opening',id) ? '#ee8041' : '#137093', strokeWidth:2 } : undefined}
          data-selection-kind="opening" data-selection-id={id}
          className={'threshold' + (editable ? ' editable' : '') + (isSelected('opening', id) ? ' selected' : '')}
          d={polygonPath(footprint)}
          fillRule="evenodd"
          vectorEffect="non-scaling-stroke"
          role={editable ? 'button' : undefined}
          aria-label={editable ? label : undefined}
          tabIndex={editable ? 0 : undefined}
          onPointerDown={event => {
            if (!editable || !event.isPrimary || event.button !== 0) return;
            const start = clientToWorld(event.clientX, event.clientY);
            if (!start) return;
            const [a, b] = wall.axis;
            const dx = b[0] - a[0], dy = b[1] - a[1];
            const along = ((start[0] - a[0]) * dx + (start[1] - a[1]) * dy) / Math.hypot(dx, dy);
            event.stopPropagation();
            select();
            doorGesture.current = {
              id: event.pointerId, openingId: id, wallId: wall.id, origin: [event.clientX, event.clientY],
              width, grabMm: along - opening.spanMm[0], moved: false,
            };
            svgRef.current?.setPointerCapture(event.pointerId);
          }}
          onClick={event => {
            if (!editable || ignoreClick.current) return;
            event.stopPropagation();
            select();
          }}
          onKeyDown={event => {
            if (editable && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault();
              select();
            }
          }}
        ><title>{label}</title></path>;
      })}

      {zoneTiles.map((layer, index) => {
        const isActive = layer.zoneId === activeZoneId;
        const color = zoneColors[index % zoneColors.length];
        const narrow = summarizeTiles(layer.tiles, narrowThresholdMm).narrow;
        return (
          <g
            key={layer.zoneId}
            className={'tiles' + (isActive ? ' active-zone' : ' inactive-zone')}
            style={{ ['--zone-color' as string]: color }}
            aria-hidden="true"
            onClick={event => {
              if (ignoreClick.current || isDrawingTool || toolMode === 'pan' || (toolMode === 'opening' || toolMode === 'window')) return;
              event.stopPropagation();
              onSelect({ kind: 'zone', id: layer.zoneId });
            }}
          >
            {layer.tiles.flatMap(tile => tile.components.map(component => (
              <path
                className={layer.narrowComponents?.includes(component.id) || narrow.some(piece => piece.tileId === tile.id && piece.componentId === component.id) ? 'narrow-piece' : undefined}
                key={layer.zoneId + ':' + tile.id + ':' + component.id}
                d={polygonPath(component.shape)}
                fillRule="evenodd"
                vectorEffect="non-scaling-stroke"
              />
            )))}
            {layer.tile && <TileTextureLayer zoneId={layer.zoneId} tiles={layer.tiles} tile={layer.tile} surfaces={layer.surfaces===undefined?surfaces:layer.surfaces??undefined} assignments={layer.assignments} estimate={layer.materialEstimate} />}
            {layer.tiles.filter(tile => layer.doorwayFullTileIds?.includes(tile.id)).flatMap(tile => tile.components.map(component =>
              <path key={component.id} data-doorway-full-tile="" d={polygonPath(component.shape)}
                style={{ fill: 'none', stroke: 'var(--accent, #157063)', strokeWidth: 3, pointerEvents: 'none' }}
                vectorEffect="non-scaling-stroke" />,
            ))}
          </g>
        );
      })}

      {zoneTiles.flatMap(layer => summarizeTiles(layer.tiles, narrowThresholdMm).narrow.map(piece => {
        const tile = layer.tiles.find(tile => tile.id === piece.tileId);
        const shape = tile?.components.find(component => component.id === piece.componentId)?.shape;
        if (!shape) return null;
        const x = shape.outer.reduce((sum, point) => sum + point[0], 0) / shape.outer.length;
        const y = shape.outer.reduce((sum, point) => sum + point[1], 0) / shape.outer.length;
        return <circle className="narrow-marker" key={layer.zoneId + piece.tileId + piece.componentId}
          cx={x} cy={-y} r={markRadius * .6} vectorEffect="non-scaling-stroke">
          <title>细窄切片：包络宽 {piece.widthMm.toFixed(1)} 毫米</title>
        </circle>;
      }))}

      {zones.map((zone, index) => zone.boundary && (
        <path
          key={'zone-boundary:' + zone.id} data-selection-kind="zone" data-selection-id={zone.id}
          className={'zone-boundary' + (zone.id === activeZoneId ? ' active' : '')}
          style={{ stroke: zoneColors[index % zoneColors.length] }}
          d={polygonPath(zone.boundary)}
          fillRule="evenodd"
          vectorEffect="non-scaling-stroke"
          onClick={event => {
            if (ignoreClick.current || isDrawingTool || toolMode === 'pan' || (toolMode === 'opening' || toolMode === 'window')) return;
            event.stopPropagation();
            onSelect({ kind: 'zone', id: zone.id });
          }}
        />
      ))}

      {plan.elements.filter(element => element.id === 'studio-focus').map(element => (
        <path key={element.id} className="focus-region" d={polygonPath(element.footprint)} vectorEffect="non-scaling-stroke" />
      ))}

      {!isDrawingTool && selectedShape?.outer.map(([x, y], index) => (
        <circle
          key={index}
          className="vertex"
          cx={x}
          cy={-y}
          r={markRadius}
          vectorEffect="non-scaling-stroke"
          onPointerDown={event => {
            if (event.button !== 0 || !onVertexDrag) return;
            const allowDrag = selected?.kind === 'element' || selected?.kind === 'zone'
              || (selected?.kind === 'room' && !plan.rooms.find(r => r.id === selected.id)?.wallBoundary);
            if (!allowDrag) return;
            event.stopPropagation();
            onVertex(index);
            vertexGesture.current = { id: event.pointerId, index, moved: false };
            svgRef.current?.setPointerCapture(event.pointerId);
          }}
          onClick={event => {
            event.stopPropagation();
            onVertex(index);
          }}
        />
      ))}

      {isDrawingTool && (
        <g className="draft-geometry" pointerEvents="none">
          {toolMode === 'column' && hoverPt && <rect className="column-preview"
            x={Math.round(hoverPt[0]) - defaultColumnSizeMm / 2} y={-Math.round(hoverPt[1]) - defaultColumnSizeMm / 2}
            width={defaultColumnSizeMm} height={defaultColumnSizeMm} vectorEffect="non-scaling-stroke" />}
          {drawing && drawing.length > 0 && (
            <polyline
              points={[...drawing, ...(hoverPt ? [hoverPt] : [])].map(point => toSvgPoint(point).join(',')).join(' ')}
              vectorEffect="non-scaling-stroke"
            />
          )}
          {isRectPreview && drawing && (
            <polygon
              className="draft-rect"
              points={([
                drawing[0], [hoverPt[0], drawing[0][1]], hoverPt, [drawing[0][0], hoverPt[1]],
              ] as readonly Point[]).map(point => toSvgPoint(point).join(',')).join(' ')}
              vectorEffect="non-scaling-stroke"
            />
          )}
          {drawing?.map(([x, y], index) => (
            <circle key={index} cx={x} cy={-y} r={markRadius} vectorEffect="non-scaling-stroke" />
          ))}
        </g>
      )}

      <g className="tile-wall-alignment" pointerEvents="none">
        {alignedWalls.map(({wall: [a, b]}, index) => <g key={index}>
          <line className="aligned-wall" x1={a[0]} y1={-a[1]} x2={b[0]} y2={-b[1]} vectorEffect="non-scaling-stroke" />
          <text className="alignment-hint" x={(a[0]+b[0])/2} y={-(a[1]+b[1])/2-markRadius*2} fontSize={markRadius*2} textAnchor="middle">砖边已对齐墙内线</text>
        </g>)}
      </g>
      {hoverSnap && (isDrawingTool || toolMode === 'calibrate' || vertexGesture.current) && (
        <g className="snap-overlay" pointerEvents="none">
          {hoverSnap.guides.map((guide, i) => guide.segment && (
            <line
              key={i}
              className="snap-guide"
              x1={guide.segment[0][0]}
              y1={-guide.segment[0][1]}
              x2={guide.segment[1][0]}
              y2={-guide.segment[1][1]}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {hoverSnap.guides.some(guide => (guide.label?.includes('对齐') || guide.label?.includes('垂直') || guide.label === '平行' || guide.label?.startsWith('墙'))) && <text
            className="alignment-hint" x={hoverSnap.point[0] + markRadius * 1.4}
            y={-hoverSnap.point[1] - markRadius * 1.4} fontSize={markRadius * 1.35}>
            {hoverSnap.guides.filter(guide => (guide.label?.includes('对齐') || guide.label?.includes('垂直') || guide.label === '平行' || guide.label?.startsWith('墙'))).map(guide => guide.label).join(' · ')}
          </text>}
          <circle
            className="snap-marker"
            cx={hoverSnap.point[0]}
            cy={-hoverSnap.point[1]}
            r={markRadius * 1.15}
            vectorEffect="non-scaling-stroke"
          />
          {draftDist !== null && draftDist > 0 && lastDraft && (
            <text
              className="draft-hud"
              x={(lastDraft[0] + hoverSnap.point[0]) / 2}
              y={-(lastDraft[1] + hoverSnap.point[1]) / 2 - markRadius * 1.6}
              fontSize={markRadius * 2.4}
            >
              {`${draftDist} mm · ${draftAngle}°`}
            </text>
          )}
        </g>
      )}
      {editor?.item && editor.ids.length === 1 && !editor.pending && (() => {
        const item = editor.item;
        const { w, d } = dimensions(item);
        const viewport = svgRef.current?.getBoundingClientRect();
        const unit = viewport?.width && viewport.height
          ? Math.max(activeBox[2] / viewport.width, activeBox[3] / viewport.height)
          : 10;
        const arm = 42 * unit;
        const rotation = Math.max(w,d) / 2 + 24 * unit;
        const panelWidth = 212 * unit;
        const panelHeight = 124 * unit;
        const clamp = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(value, hi));
        const x = clamp(item.x + arm + 10 * unit, activeBox[0], activeBox[0] + activeBox[2] - panelWidth);
        const y = clamp(-item.y + arm, activeBox[1], activeBox[1] + activeBox[3] - panelHeight);
        return <>
          <g className="layout-axis" transform={`translate(${item.x} ${-item.y})`}>
            <path d={`M0 0H${arm}M0 0V${-arm}M0 0L${rotation*.707} ${-rotation*.707}`}/>
            {([
              ['x', arm, 0, 'X', '沿平面 X 轴移动'],
              ['y', 0, -arm, 'Y', '沿平面 Y 轴移动'],
              ['rotate', rotation*.707, -rotation*.707, '↻', '绕家具中心旋转'],
            ] as const).map(([axis, cx, cy, label, title]) => (
              <g key={axis} data-layout-axis={axis}>
                <title>{title}</title>
                <circle cx={cx} cy={cy} r={11*unit}/>
                <text x={cx} y={cy} fontSize={11*unit}>{label}</text>
              </g>
            ))}
          </g>
          <foreignObject x={x} y={y} width={panelWidth} height={panelHeight}>
            <div style={{width:212,transformOrigin:'top left',transform:`scale(${unit})`}}>
              {editor.canvasFields()}
            </div>
          </foreignObject>
        </>;
      })()}
      {editor&&furniture?.filter(i=>editor.ids.includes(i.id)).map(i=><path className="layout-outline" key={i.id} d={polygonPath(footprint(i))}/>)}
      {selectionBox && <rect {...selectionBox} fill="rgba(70,110,240,.12)" stroke="#466ef0" strokeWidth={1} vectorEffect="non-scaling-stroke" pointerEvents="none" />}
    </svg>
  );
}
