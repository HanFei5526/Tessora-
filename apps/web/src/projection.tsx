import { dimensions, type Item } from './lens';
import type { PointerEvent } from 'react';
export function Projection({
  item: i,
  active,
  onStart,
}: {
  item: Item;
  active?: boolean;
  onStart?: (e: PointerEvent) => void;
}) {
  const { w, d } = dimensions({ ...i, scale: 1, factors:undefined }),
    a = i.asset.split('_')[0];
  const rect = (x: number, y: number, b: number, h: number, r = 16) => (
    <rect x={x} y={y} width={b} height={h} rx={r} />
  );
  const chair = a === 'chair';
  const sofa = a === 'sofa' || a === 'club';
  return (
    <g
      transform={`translate(${i.x} ${-i.y}) rotate(${-i.angle}) scale(${i.scale*(i.factors?.[0]??1)} ${i.scale*(i.factors?.[1]??1)}) translate(${-w / 2} ${-d / 2})`}
      onPointerDown={onStart}
      className="furnish" data-item={i.id}
      stroke={active ? '#1675ad' : '#9ca2aa'}
      fill="#ffffff"
      pointerEvents={onStart ? 'auto' : 'none'}
    >
      {['lamp', 'stool'].includes(a) ? (
        <>
          <circle cx={w / 2} cy={d / 2} r={Math.min(w, d) / 2} />
          <circle cx={w / 2} cy={d / 2} r={Math.min(w, d) / 3} />
        </>
      ) : (
        rect(0, 0, w, d, sofa ? 70 : 18)
      )}
      {sofa && (
        <>
          {rect(0, 0, w, d * 0.19, 68)}
          {[0, 1].map((i) => (
            <g key={i}>{rect(i * (w - 164) * 1, d * 0.19, 164, d * 0.81, 56)}</g>
          ))}
          {Array.from({ length: a === 'club' ? 1 : 3 }, (_, j) => {
            const count = a === 'club' ? 1 : 3,
              b = (w - 328) / count;
            return (
              <g key={j}>
                {rect(164 + j * b, d * 0.19, b, d * 0.81, 65)}
                {rect(164 + j * b, d * 0.19, b, d * 0.2, 60)}
              </g>
            );
          })}
        </>
      )}
      {a === 'bed' && (
        <>
          {rect(0, 0, w, d * 0.06, 12)}
          {rect(w * 0.05, d * 0.08, w * 0.43, d * 0.21, 70)}
          {rect(w * 0.52, d * 0.08, w * 0.43, d * 0.21, 70)}
          {rect(0, d * 0.31, w, d * 0.69, 32)}
          <path d={`M0 ${d * 0.43} H${w * 0.68} L${w} ${d * 0.31}`} />
          <path d={`M${w * 0.68} ${d * 0.43} L${w * 0.72} ${d * 0.31}`} />
        </>
      )}
      {chair && (
        <path
          d={`M0 ${d * 0.23} Q${w / 2} ${-d * 0.15} ${w} ${d * 0.23}V${d * 0.34} Q${w / 2} ${-d * 0.04} 0 ${d * 0.34}Z`}
        />
      )}
      {['wardrobe', 'cabinet'].includes(a) && (() => {
        const count = Math.max(3, Math.min(10, Math.floor(w / 220)));
        return (
          <>
            <line x1={w * 0.08} y1={d * 0.5} x2={w * 0.92} y2={d * 0.5} />
            {Array.from({ length: count }, (_, idx) => {
              const hx = w * (0.14 + (0.72 * idx) / Math.max(1, count - 1));
              return (
                <line
                  key={idx}
                  x1={hx - w * 0.03}
                  y1={d * 0.22}
                  x2={hx + w * 0.03}
                  y2={d * 0.78}
                  stroke="#bcc1c9"
                />
              );
            })}
          </>
        );
      })()}
      {['case', 'night', 'nightstand', 'desk', 'tvunit', 'console', 'shelf'].includes(a)
        && rect(w * .08, d * .84, w * .84, d * .12)}
      {['coffee', 'dining', 'table', 'tray', 'rug'].includes(a)
        && rect(w * .08, d * .08, w * .84, d * .84)}
      <path className="furniture-facing"
        d={`M${w * .43} ${d * .72} L${w * .5} ${d * .85} L${w * .57} ${d * .72}`}/>
    </g>
  );
}
