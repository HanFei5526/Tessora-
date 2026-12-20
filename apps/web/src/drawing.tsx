import type { FloorPlan, Ring } from '@tessora/contracts';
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
  function dim(x: number, y: number, a: number, n: number, offset: number, orientation = a) {
    if (mini || n < 3 * s) return null;
    const k = s * 0.28,
      side =
        Math.cos(orientation) < -1e-6 || (Math.abs(Math.cos(orientation)) < 1e-6 && orientation < 0) ? -1 : 1;
    return (
      <g transform={`translate(${x} ${-y}) rotate(${(-a * 180) / Math.PI}) translate(0 ${offset})`}>
        <path
          stroke="#777"
          d={`M0 0H${n} M0 ${-2 * k}v${4 * k} M${n} ${-2 * k}v${4 * k} M${-k} ${k}l${2 * k} ${-2 * k} M${n - k} ${k}l${2 * k} ${-2 * k}`}
        />
        <text transform={`translate(${n / 2} ${-0.32 * s * side}) rotate(${side === 1 ? 0 : 180})`}>
          {Math.round(n)}
        </text>
      </g>
    );
  }
  return (
    <g className="paper-lines" data-invalid={!geo||typeof cuts==='string'?true:undefined} pointerEvents="none" fontSize={s} textAnchor="middle" fill="none">
      {typeof cuts === 'string' ? (
        <text x={extent.x + extent.w / 2} y={-extent.y} style={{ fill: 'red' }}>
          {cuts}
        </text>
      ) : (
        cuts.map((c, i) => <path key={i} className="cut" d={polygonPath(c)} fillRule="evenodd" />)
      )}
      <PlanFixtures plan={p} details={d} />
      {items.map((i) => (
        <Projection key={i.id} item={i} />
      ))}
      {p.walls.map((w) => {
        const { x, y, a, length } = axis(w),
          h = w.thickness / 2,
          os = holes(p, w, d);
        return (
          <g key={w.id}>
            {p.rooms.filter((r) => r.wallBoundary?.wallIds.includes(w.id)).length < 2 &&
              dim(
                x,
                y,
                a,
                length,
                (Math.sin(a) * (x - extent.x - extent.w / 2) - Math.cos(a) * (y - extent.y - extent.h / 2) >=
                0
                  ? 1
                  : -1) *
                  (h + s * (os.length ? 3.3 : 1.5)),
              )}
            <g transform={`translate(${x} ${-y}) rotate(${(-a * 180) / Math.PI})`} stroke="#333">
              {os.map((o) => {
                const [l, r] = o.spanMm,
                  n = r - l,
                  f = o.frame,
                  b = n - 2 * f;
                return (
                  <g key={o.id}>
                    {dim(l, 0, 0, n, (o.flip ? -1 : 1) * (h + 1.55 * s), a)}
                    {o.pane && os.length === 1 && (
                      <>
                        {dim(0, 0, 0, l, h + 1.55 * s, a)}
                        {dim(r, 0, 0, length - r, h + 1.55 * s, a)}
                      </>
                    )}
                    <g
                      transform={`translate(${o.reverse ? r : l} 0) scale(${o.reverse ? -1 : 1} ${o.flip ? -1 : 1})`}
                    >
                      <rect y={-h} width={f} height={2 * h} />
                      <rect x={n - f} y={-h} width={f} height={2 * h} />
                      {o.pane && o.casement && (
                        <path
                          d={`M${f} 0v${-b / 2}a${b / 2} ${b / 2} 0 0 1 ${b / 2} ${b / 2}a${b / 2} ${b / 2} 0 0 1 ${b / 2} ${-b / 2}V0`}
                          strokeDasharray="4 2"
                        />
                      )}
                      {o.pane ? (
                        <path d={`M${f} -30h${b} M${f} 0h${b} M${f} 30h${b} M${n / 2} -30v60`} />
                      ) : o.id.startsWith('portal-') ? (
                        <path stroke="#999" strokeDasharray="6 4" d={`M${f} ${-h}h${b} M${f} ${h}h${b}`} />
                      ) : n >= 1600 ? (
                        <>
                          <rect x={f} y={-h - b / 2} width={36} height={b / 2} />
                          <rect x={n - f - 36} y={-h - b / 2} width={36} height={b / 2} />
                          <path
                            stroke="#777"
                            strokeDasharray="4 2"
                            d={`M${f} ${-h - b / 2}a${b / 2} ${b / 2} 0 0 1 ${b / 2} ${b / 2}M${n - f} ${-h - b / 2}a${b / 2} ${b / 2} 0 0 0 ${-b / 2} ${b / 2}`}
                          />
                        </>
                      ) : (
                        <>
                          <rect x={f} y={-h - b} width={36} height={b} />
                          <path
                            stroke="#777"
                            strokeDasharray="4 2"
                            d={`M${f} ${-h - b}a${b} ${b} 0 0 1 ${b} ${b}`}
                          />
                        </>
                      )}
                    </g>
                  </g>
                );
              })}
            </g>
          </g>
        );
      })}
      {p.rooms.map((r, i) => {
        const box = bounds(r.boundary.outer);
        const spots = [
          center(r),
          ...[0.5, 0.25, 0.75, 0.15, 0.85, 0.33, 0.66, 0.42, 0.58].flatMap((j) =>
            [0.5, 0.25, 0.75, 0.16, 0.84, 0.33, 0.67].map(
              (i) => [box.x + i * box.w, box.y + j * box.h] as const,
            ),
          ),
        ];
        const spot = spots.find(([x, y]) =>
          [-2, 0, 2].every((i) =>
            [-1.2, 0, 1.6, 2.1].every((j) => {
              const q = [x + i * s, y + j * s] as const;
              return inside(q, r.boundary) && !obstacles.some((t) => inside(q, t));
            }),
          ),
        );
        if (!spot || mini) return null;
        const [x, y] = spot;
        const m = (area(r.boundary.outer) - r.boundary.holes.reduce((v, h) => v + area(h), 0)) / 1e6;
        return box.w > 5 * s && box.h > 3 * s ? (
          <g key={r.id}>
            <text x={x} y={-y} fontSize={s * 1.16}>
              {r.name || '房间 ' + (i + 1)}
            </text>
            <text x={x} y={-y + s * 1.55}>
              {m.toFixed(2)} m²
            </text>
            {r.boundary.outer.length === 4 &&
              r.boundary.outer.every(([a, b], j) => {
                const q = r.boundary.outer[(j + 1) % 4];
                return a === q[0] || b === q[1];
              }) &&
              box.w > 11 * s &&
              box.h > 7 * s &&
              !items.length && (
                <text x={x} y={-y + 3 * s} fontSize={s * 0.9}>
                  {Math.round(box.w)} × {Math.round(box.h)}
                </text>
              )}
          </g>
        ) : null;
      })}
      {p.rooms.length > 1 && dim(extent.x, extent.y, 0, extent.w, 6 * s)}
      {p.rooms.length > 1 && dim(extent.x, extent.y, Math.PI / 2, extent.h, -6 * s)}
    </g>
  );
}
