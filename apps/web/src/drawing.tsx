import type { FloorPlan, Ring } from '@tessora/contracts';
import { clearRectangles } from '@tessora/floorplan-gen';
import { inside, axis, bounds, center, holes, section, useGeometry, type Details } from './building';
import { polygonPath } from './svg-path';
import { swings } from './layout-check';
import { Projection } from './projection';
import { PlanFixtures } from './plan-fixtures';
import { footprint, type Item } from './lens';
import { useMemo } from 'react';
import './drawing.css';

const area = (r: Ring) =>
  Math.abs(
    r.reduce((s, [x, y], i) => {
      const [a, b] = r[(i + 1) % r.length];
      return s + x * b - y * a;
    }, 0) / 2,
  );

function dedupeStops(values: number[], lo: number, hi: number, tol = 220): number[] {
  const sorted = [lo, ...values.filter((v) => v > lo + tol && v < hi - tol), hi].sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of sorted) {
    if (!out.length || v - out[out.length - 1] > tol) out.push(v);
  }
  if (out.length && Math.abs(out[out.length - 1] - hi) > 1) out[out.length - 1] = hi;
  return out;
}

function formatMeters(mm: number): string {
  return (mm / 1000).toFixed(2) + ' m';
}

export function Drawing({
  plan: p,
  size: s,
  details: d,
  items = [],
  mini = false,
}: {
  items?: Item[];
  mini?: boolean;
  plan: FloorPlan;
  size: number;
  details: Details;
}) {
  const geo = useGeometry();
  const cuts = useMemo(() => {
    try {
      return geo ? section(p, geo, d) : [];
    } catch (e) {
      return String(e);
    }
  }, [geo, p, d]);
  const obstacles = [...items.map(footprint), ...swings(p, d).map((outer) => ({ outer, holes: [] }))];
  const extent = bounds([...p.rooms.flatMap((r) => r.boundary.outer), ...p.walls.flatMap((w) => w.axis)]);

  // Collect crisp two-tier architectural CAD dimension chains around the 4 outer facades
  const dimChains = useMemo(() => {
    if (mini || extent.w < 300 || extent.h < 300) return null;
    const minX = extent.x;
    const maxX = extent.x + extent.w;
    const minY = extent.y;
    const maxY = extent.y + extent.h;
    const outerHalf = p.walls.length ? Math.max(...p.walls.map((w) => w.thickness / 2)) : 0;

    const topStops: number[] = [];
    const bottomStops: number[] = [];
    const leftStops: number[] = [];
    const rightStops: number[] = [];

    for (const w of p.walls) {
      const [[x0, y0], [x1, y1]] = w.axis;
      if (Math.abs(x0 - x1) < 25) {
        const yLo = Math.min(y0, y1);
        const yHi = Math.max(y0, y1);
        if (yHi >= maxY - 280) topStops.push(x0);
        if (yLo <= minY + 280) bottomStops.push(x0);
      } else if (Math.abs(y0 - y1) < 25) {
        const xLo = Math.min(x0, x1);
        const xHi = Math.max(x0, x1);
        if (xLo <= minX + 280) leftStops.push(y0);
        if (xHi >= maxX - 280) rightStops.push(y0);
      }
    }

    return {
      minX,
      maxX,
      minY,
      maxY,
      outerHalf,
      top: dedupeStops(topStops, minX, maxX),
      bottom: dedupeStops(bottomStops, minX, maxX),
      left: dedupeStops(leftStops, minY, maxY),
      right: dedupeStops(rightStops, minY, maxY),
    };
  }, [mini, extent.x, extent.y, extent.w, extent.h, p.walls]);

  const dimFont = s * 0.92;
  const arrowLen = Math.max(95, s * 0.44);
  const arrowHalf = Math.max(30, s * 0.14);
  const extGap = Math.max(90, s * 0.42);
  const extOver = Math.max(120, s * 0.52);

  function renderHorizChain(
    keyPrefix: string,
    stops: number[],
    faceY: number,
    lineY: number,
    dir: 1 | -1,
  ) {
    // dir = +1 means north (world Y increases, SVG Y decreases -> -lineY is above -faceY)
    const svgLineY = -lineY;
    const svgExtStart = -(faceY + dir * extGap);
    const svgExtEnd = -(lineY + dir * extOver);
    const textY = svgLineY - s * 0.36;
    return (
      <g key={keyPrefix}>
        {stops.map((sx, idx) => (
          <line key={idx} className="dim-ext" x1={sx} y1={svgExtStart} x2={sx} y2={svgExtEnd} />
        ))}
        <line className="dim-line" x1={stops[0]} y1={svgLineY} x2={stops[stops.length - 1]} y2={svgLineY} />
        {stops.slice(0, -1).map((a, idx) => {
          const b = stops[idx + 1];
          const len = b - a;
          const mid = (a + b) / 2;
          return (
            <g key={idx}>
              <polygon
                className="dim-arrow"
                points={`${a},${svgLineY} ${a + arrowLen},${svgLineY - arrowHalf} ${a + arrowLen},${svgLineY + arrowHalf}`}
              />
              <polygon
                className="dim-arrow"
                points={`${b},${svgLineY} ${b - arrowLen},${svgLineY - arrowHalf} ${b - arrowLen},${svgLineY + arrowHalf}`}
              />
              {len >= s * 2.6 && (
                <text className="dim-text" x={mid} y={textY} fontSize={dimFont}>
                  {formatMeters(len)}
                </text>
              )}
            </g>
          );
        })}
      </g>
    );
  }

  function renderVertChain(
    keyPrefix: string,
    stops: number[],
    faceX: number,
    lineX: number,
    dir: 1 | -1,
  ) {
    // dir = -1 means west (left), dir = +1 means east (right)
    const extStartX = faceX + dir * extGap;
    const extEndX = lineX + dir * extOver;
    const textX = dir < 0 ? lineX - s * 0.38 : lineX + s * 0.96;
    return (
      <g key={keyPrefix}>
        {stops.map((sy, idx) => (
          <line key={idx} className="dim-ext" x1={extStartX} y1={-sy} x2={extEndX} y2={-sy} />
        ))}
        <line
          className="dim-line"
          x1={lineX}
          y1={-stops[0]}
          x2={lineX}
          y2={-stops[stops.length - 1]}
        />
        {stops.slice(0, -1).map((a, idx) => {
          const b = stops[idx + 1];
          const len = b - a;
          const svgA = -a;
          const svgB = -b;
          const midY = (svgA + svgB) / 2;
          return (
            <g key={idx}>
              <polygon
                className="dim-arrow"
                points={`${lineX},${svgA} ${lineX - arrowHalf},${svgA - arrowLen} ${lineX + arrowHalf},${svgA - arrowLen}`}
              />
              <polygon
                className="dim-arrow"
                points={`${lineX},${svgB} ${lineX - arrowHalf},${svgB + arrowLen} ${lineX + arrowHalf},${svgB + arrowLen}`}
              />
              {len >= s * 2.6 && (
                <text
                  className="dim-text"
                  fontSize={dimFont}
                  transform={`translate(${textX} ${midY}) rotate(-90)`}
                >
                  {formatMeters(len)}
                </text>
              )}
            </g>
          );
        })}
      </g>
    );
  }

  const innerOffset = Math.max(520, s * 2.7);
  const outerOffset = innerOffset + Math.max(460, s * 2.5);

  return (
    <g
      className="paper-lines"
      data-invalid={!geo || typeof cuts === 'string' ? true : undefined}
      pointerEvents="none"
      fontSize={s}
      textAnchor="middle"
      fill="none"
    >
      {/* Furniture & Built-in Fixtures underneath wall poché & room labels */}
      <PlanFixtures plan={p} details={d} />
      {items.map((i) => (
        <Projection key={i.id} item={i} />
      ))}

      {/* Solid Charcoal Architectural Wall Poché */}
      {typeof cuts === 'string' ? (
        <text x={extent.x + extent.w / 2} y={-extent.y} style={{ fill: 'red' }}>
          {cuts}
        </text>
      ) : (
        cuts.map((c, i) => <path key={i} className="cut" d={polygonPath(c)} fillRule="evenodd" />)
      )}

      {/* Monochrome CAD Windows & Solid-Arc Doors */}
      {p.walls.map((w) => {
        const { x, y, a, length } = axis(w),
          h = w.thickness / 2,
          os = holes(p, w, d);
        void length;
        return (
          <g key={w.id} transform={`translate(${x} ${-y}) rotate(${(-a * 180) / Math.PI})`}>
            {os.map((o) => {
              const [l, r] = o.spanMm,
                n = r - l,
                f = o.frame,
                b = n - 2 * f;
              return (
                <g
                  key={o.id}
                  transform={`translate(${o.reverse ? r : l} 0) scale(${o.reverse ? -1 : 1} ${o.flip ? -1 : 1})`}
                >
                  {o.pane ? (
                    <>
                      {/* Architectural recessed white window casing + triple fine glazing lines */}
                      <rect
                        x={0}
                        y={-h - 22}
                        width={n}
                        height={2 * h + 44}
                        fill="#ffffff"
                        stroke="#777c84"
                      />
                      <rect x={0} y={-h - 22} width={f} height={2 * h + 44} fill="#ffffff" stroke="#62676f" />
                      <rect x={n - f} y={-h - 22} width={f} height={2 * h + 44} fill="#ffffff" stroke="#62676f" />
                      <path
                        stroke="#6f747c"
                        d={`M${f} ${-h * 0.42}h${b} M${f} 0h${b} M${f} ${h * 0.42}h${b}`}
                      />
                    </>
                  ) : o.id.startsWith('portal-') ? (
                    /* Clean white architectural wall opening for open portals */
                    <rect x={0} y={-h - 8} width={n} height={2 * h + 16} fill="#ffffff" stroke="none" />
                  ) : n >= 1600 ? (
                    <>
                      <rect x={0} y={-h - 8} width={n} height={2 * h + 16} fill="#ffffff" stroke="none" />
                      <rect x={0} y={-h} width={f} height={2 * h} fill="#ffffff" stroke="#6a6f77" />
                      <rect x={n - f} y={-h} width={f} height={2 * h} fill="#ffffff" stroke="#6a6f77" />
                      <rect x={f} y={-h - b / 2} width={34} height={b / 2} fill="#ffffff" stroke="#858b94" />
                      <rect x={n - f - 34} y={-h - b / 2} width={34} height={b / 2} fill="#ffffff" stroke="#858b94" />
                      <path
                        stroke="#a0a6af"
                        d={`M${f} ${-h - b / 2}a${b / 2} ${b / 2} 0 0 1 ${b / 2} ${b / 2}M${n - f} ${-h - b / 2}a${b / 2} ${b / 2} 0 0 0 ${-b / 2} ${b / 2}`}
                      />
                    </>
                  ) : (
                    <>
                      <rect x={0} y={-h - 8} width={n} height={2 * h + 16} fill="#ffffff" stroke="none" />
                      <rect x={0} y={-h} width={f} height={2 * h} fill="#ffffff" stroke="#6a6f77" />
                      <rect x={n - f} y={-h} width={f} height={2 * h} fill="#ffffff" stroke="#6a6f77" />
                      <rect x={f} y={-h - b} width={34} height={b} fill="#ffffff" stroke="#858b94" />
                      <path stroke="#a0a6af" d={`M${f} ${-h - b}a${b} ${b} 0 0 1 ${b} ${b}`} />
                    </>
                  )}
                </g>
              );
            })}
          </g>
        );
      })}

      {/* Crisp Centered Chinese Room Labels + Area (m²) */}
      {!mini &&
        p.rooms.map((r, i) => {
          const box = bounds(r.boundary.outer);
          const clearRects = clearRectangles(r.boundary).sort(
            (a, b) => b.w * b.h - a.w * a.h || Math.min(b.w, b.h) - Math.min(a.w, a.h),
          );
          const clearBox = clearRects[0] ?? box;
          const name = r.name || '房间 ' + (i + 1);
          const m = (area(r.boundary.outer) - r.boundary.holes.reduce((v, h) => v + area(h), 0)) / 1e6;
          if (box.w < 500 || box.h < 500) return null;
          const maxFit = Math.min(
            (clearBox.w * 0.72) / Math.max(2.2, name.length),
            clearBox.h * 0.22,
          );
          const labelSize = Math.max(s * 0.72, Math.min(s * 1.12, maxFit));
          const halfW = Math.max(labelSize * (name.length * 0.55), labelSize * 1.9);
          const padTop = labelSize * 1.15;
          const padBot = labelSize * 1.55;
          const fitsInside = ([cx, cy]: readonly [number, number], checkObstacles: boolean) =>
            [-halfW, 0, halfW].every((dx) =>
              [-padBot, 0, padTop].every((dy) => {
                const q = [cx + dx, cy + dy] as const;
                return inside(q, r.boundary) && (!checkObstacles || !obstacles.some((t) => inside(q, t)));
              }),
            );
          const spots: (readonly [number, number])[] = [
            [clearBox.x + clearBox.w / 2, clearBox.y + clearBox.h / 2],
            ...[0.5, 0.35, 0.65, 0.25, 0.75].flatMap((j) =>
              [0.5, 0.35, 0.65, 0.25, 0.75].map(
                (k) => [clearBox.x + k * clearBox.w, clearBox.y + j * clearBox.h] as const,
              ),
            ),
            center(r),
          ];
          const spot =
            spots.find((pt) => fitsInside(pt, true)) ??
            spots.find((pt) => fitsInside(pt, false)) ??
            [clearBox.x + clearBox.w / 2, clearBox.y + clearBox.h / 2];
          if (!inside(spot, r.boundary)) return null;
          const [x, y] = spot;
          return (
            <g key={r.id}>
              <text className="room-label-name" x={x} y={-y - labelSize * 0.16} fontSize={labelSize}>
                {name}
              </text>
              <text className="room-label-area" x={x} y={-y + labelSize * 1.12} fontSize={labelSize * 0.88}>
                {m.toFixed(1)} m²
              </text>
            </g>
          );
        })}

      {/* Two-Tier External Architectural CAD Dimension Chains (4 Sides) */}
      {dimChains && (
        <g className="cad-dimensions">
          {/* North (Top): bay segments + overall width */}
          {dimChains.top.length > 2 &&
            renderHorizChain(
              'dim-top-inner',
              dimChains.top,
              dimChains.maxY + dimChains.outerHalf,
              dimChains.maxY + dimChains.outerHalf + innerOffset,
              1,
            )}
          {renderHorizChain(
            'dim-top-outer',
            [dimChains.minX, dimChains.maxX],
            dimChains.maxY + dimChains.outerHalf,
            dimChains.maxY +
              dimChains.outerHalf +
              (dimChains.top.length > 2 ? outerOffset : innerOffset),
            1,
          )}

          {/* South (Bottom): bay segments (or overall when single bay) */}
          {renderHorizChain(
            'dim-bottom-inner',
            dimChains.bottom,
            dimChains.minY - dimChains.outerHalf,
            dimChains.minY - dimChains.outerHalf - innerOffset,
            -1,
          )}

          {/* West (Left): bay segments + overall depth */}
          {dimChains.left.length > 2 &&
            renderVertChain(
              'dim-left-inner',
              dimChains.left,
              dimChains.minX - dimChains.outerHalf,
              dimChains.minX - dimChains.outerHalf - innerOffset,
              -1,
            )}
          {renderVertChain(
            'dim-left-outer',
            [dimChains.minY, dimChains.maxY],
            dimChains.minX - dimChains.outerHalf,
            dimChains.minX -
              dimChains.outerHalf -
              (dimChains.left.length > 2 ? outerOffset : innerOffset),
            -1,
          )}

          {/* East (Right): bay segments + overall depth */}
          {dimChains.right.length > 2 &&
            renderVertChain(
              'dim-right-inner',
              dimChains.right,
              dimChains.maxX + dimChains.outerHalf,
              dimChains.maxX + dimChains.outerHalf + innerOffset,
              1,
            )}
          {renderVertChain(
            'dim-right-outer',
            [dimChains.minY, dimChains.maxY],
            dimChains.maxX + dimChains.outerHalf,
            dimChains.maxX +
              dimChains.outerHalf +
              (dimChains.right.length > 2 ? outerOffset : innerOffset),
            1,
          )}
        </g>
      )}
    </g>
  );
}
