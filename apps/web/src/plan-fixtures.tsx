import type { FloorPlan, Room } from '@tessora/contracts';
import { clearRectangles } from '@tessora/floorplan-gen';
import { axis, type Details } from './building';
import { planBath, planCounter } from '@tessora/floorplan-gen';

function stairOpeningInfo(plan: FloorPlan, room: Room) {
  const xs = room.boundary.outer.map(([x]) => x);
  const ys = room.boundary.outer.map(([, y]) => y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const wallSet = new Set(room.wallBoundary?.wallIds ?? []);
  for (const o of plan.openings) {
    if (!wallSet.has(o.wallId)) continue;
    const w = plan.walls.find((v) => v.id === o.wallId);
    if (!w) continue;
    const [[x0, y0], [x1, y1]] = w.axis;
    const mid = (o.spanMm[0] + o.spanMm[1]) / 2;
    if (y0 === y1) {
      const px = x0 + mid;
      if (Math.abs(y0 - minY) < 160) return { side: 'south' as const, px, py: y0 };
      if (Math.abs(y0 - maxY) < 160) return { side: 'north' as const, px, py: y0 };
    } else if (x0 === x1) {
      const py = y0 + mid;
      if (Math.abs(x0 - minX) < 160) return { side: 'west' as const, px: x0, py };
      if (Math.abs(x0 - maxX) < 160) return { side: 'east' as const, px: x0, py };
    }
  }
  return undefined;
}

function renderStair(room: Room, plan: FloorPlan) {
  const rect = clearRectangles(room.boundary).sort((a, b) => b.w * b.h - a.w * a.h)[0];
  if (!rect || Math.min(rect.w, rect.h) < 1500) return null;
  const { x, y, w, h } = rect;
  const vertical = h >= w;
  const portal = stairOpeningInfo(plan, room);
  const inset = 50;
  const lx = x + inset,
    ly = y + inset,
    lw = w - 2 * inset,
    lh = h - 2 * inset;

  if (vertical) {
    // Resident Law 4: align 1F entry landing with the actual portal wall & start UP flight on the entry side!
    const sideEntry = portal?.side === 'east' || portal?.side === 'west';
    const enterFromSouth = portal
      ? portal.side === 'south' || (sideEntry && portal.py <= y + h / 2)
      : true;
    const turnLandH = Math.min(1000, lh * 0.28);
    const entryLandH = sideEntry ? Math.min(1050, lh * 0.28) : 0;
    const runH = Math.max(900, lh - turnLandH - entryLandH);
    const runY0 = enterFromSouth ? ly + entryLandH : ly + turnLandH;
    const runY1 = runY0 + runH;
    const stepCount = Math.max(5, Math.min(9, Math.floor(runH / 260)));
    const pitch = runH / stepCount;
    const gap = 80;
    const midX = lx + lw / 2;
    const leftX = lx + (lw - gap) / 4;
    const rightX = lx + lw - (lw - gap) / 4;
    // Start climbing on the side closest to the portal (East portal → right flight UP, West → left flight UP).
    const startRight = portal?.side === 'east' || (!sideEntry && portal && portal.px > x + w / 2);
    const upX = startRight ? rightX : leftX;
    const retX = startRight ? leftX : rightX;
    const dir = enterFromSouth ? 1 : -1;
    const treads = Array.from({ length: stepCount + 1 }, (_, i) => runY0 + i * pitch);
    const startY = enterFromSouth ? runY0 - (entryLandH ? entryLandH * 0.35 : 0) : runY1 + (entryLandH ? entryLandH * 0.35 : 0);
    const turnY = enterFromSouth ? ly + lh - turnLandH / 2 : ly + turnLandH / 2;
    const arrowTipY = enterFromSouth ? runY1 - 120 : runY0 + 120;
    return (
      <g key={'fix-' + room.id} stroke="#9aa0a8" fill="none">
        <rect x={lx} y={-(ly + lh)} width={lw} height={lh} fill="#ffffff" />
        <line x1={midX - gap / 2} y1={-runY0} x2={midX - gap / 2} y2={-runY1} />
        <line x1={midX + gap / 2} y1={-runY0} x2={midX + gap / 2} y2={-runY1} />
        {treads.map((ty, i) => (
          <g key={i}>
            <line x1={lx} y1={-ty} x2={midX - gap / 2} y2={-ty} />
            <line x1={midX + gap / 2} y1={-ty} x2={lx + lw} y2={-ty} />
          </g>
        ))}
        {/* Walking path from 1F entry landing → UP flight → 180° turn landing → return flight */}
        <path
          className="stair-arrow"
          stroke="#4b5563"
          d={`M${upX} ${-startY} V${-turnY} H${retX} V${-(enterFromSouth ? runY0 + 160 : runY1 - 160)}`}
        />
        <path
          className="stair-arrow"
          stroke="#4b5563"
          d={`M${upX - 105} ${-(arrowTipY - dir * 150)} L${upX} ${-arrowTipY} L${upX + 105} ${-(arrowTipY - dir * 150)}`}
        />
        <text
          x={upX}
          y={-(runY0 + runH / 2) + 75}
          textAnchor="middle"
          fontSize={210}
          fill="#4b5563"
          stroke="none"
        >
          上
        </text>
      </g>
    );
  }

  // Horizontal double-flight stair (w > h) with true entry-aligned UP arrow & U-turn path
  const sideEntry = portal?.side === 'south' || portal?.side === 'north';
  const enterFromWest = portal
    ? portal.side === 'west' || (sideEntry && portal.px <= x + w / 2)
    : true;
  const turnLandW = Math.min(1000, lw * 0.28);
  const entryLandW = sideEntry ? Math.min(1050, lw * 0.28) : 0;
  const runW = Math.max(900, lw - turnLandW - entryLandW);
  const runX0 = enterFromWest ? lx + entryLandW : lx + turnLandW;
  const runX1 = runX0 + runW;
  const stepCount = Math.max(5, Math.min(9, Math.floor(runW / 260)));
  const pitch = runW / stepCount;
  const gap = 80;
  const midY = ly + lh / 2;
  const botY = ly + (lh - gap) / 4;
  const topY = ly + lh - (lh - gap) / 4;
  const startTop = portal?.side === 'north' || (!sideEntry && portal && portal.py > y + h / 2);
  const upY = startTop ? topY : botY;
  const retY = startTop ? botY : topY;
  const dir = enterFromWest ? 1 : -1;
  const treads = Array.from({ length: stepCount + 1 }, (_, i) => runX0 + i * pitch);
  const startX = enterFromWest ? runX0 - (entryLandW ? entryLandW * 0.35 : 0) : runX1 + (entryLandW ? entryLandW * 0.35 : 0);
  const turnX = enterFromWest ? lx + lw - turnLandW / 2 : lx + turnLandW / 2;
  const arrowTipX = enterFromWest ? runX1 - 120 : runX0 + 120;
  return (
    <g key={'fix-' + room.id} stroke="#9aa0a8" fill="none">
      <rect x={lx} y={-(ly + lh)} width={lw} height={lh} fill="#ffffff" />
      <line x1={runX0} y1={-(midY - gap / 2)} x2={runX1} y2={-(midY - gap / 2)} />
      <line x1={runX0} y1={-(midY + gap / 2)} x2={runX1} y2={-(midY + gap / 2)} />
      {treads.map((tx, i) => (
        <g key={i}>
          <line x1={tx} y1={-ly} x2={tx} y2={-(midY - gap / 2)} />
          <line x1={tx} y1={-(midY + gap / 2)} x2={tx} y2={-(ly + lh)} />
        </g>
      ))}
      <path
        className="stair-arrow"
        stroke="#4b5563"
        d={`M${startX} ${-upY} H${turnX} V${-retY} H${enterFromWest ? runX0 + 160 : runX1 - 160}`}
      />
      <path
        className="stair-arrow"
        stroke="#4b5563"
        d={`M${arrowTipX - dir * 150} ${-(upY - 105)} L${arrowTipX} ${-upY} L${arrowTipX - dir * 150} ${-(upY + 105)}`}
      />
      <text
        x={runX0 + runW / 2}
        y={-upY + 75}
        textAnchor="middle"
        fontSize={210}
        fill="#4b5563"
        stroke="none"
      >
        上
      </text>
    </g>
  );
}

function renderKitchen(room: Room, plan: FloorPlan, details: Details) {
  const main = planCounter(plan, details);
  if (!main) return null;
  const [bx0, by0, bx1, by1] = main;
  const bw = bx1 - bx0,
    bh = by1 - by0;
  const vertical = bh >= bw;
  const cx = (bx0 + bx1) / 2,
    cy = (by0 + by1) / 2;

  return (
    <g key={'fix-' + room.id} stroke="#9aa0a8" fill="none">
      {/* Main kitchen counter */}
      <rect x={bx0} y={-by1} width={bw} height={bh} fill="#ffffff" />
      {vertical ? (
        <>
          {/* Double-bowl sink near top */}
          <rect x={bx0 + 70} y={-(by1 - 220)} width={bw - 140} height={680} rx={36} fill="#ffffff" />
          <rect x={bx0 + 115} y={-(by1 - 265)} width={bw - 230} height={270} rx={24} />
          <rect x={bx0 + 115} y={-(by1 - 575)} width={bw - 230} height={270} rx={24} />
          <circle cx={cx} cy={-(by1 - 400)} r={24} />
          <circle cx={cx} cy={-(by1 - 710)} r={24} />
          {/* 4-burner stove near lower half */}
          <rect x={bx0 + 85} y={-(by0 + 960)} width={bw - 170} height={680} rx={28} fill="#ffffff" />
          <circle cx={cx - 95} cy={-(by0 + 780)} r={74} />
          <circle cx={cx + 95} cy={-(by0 + 780)} r={60} />
          <circle cx={cx - 95} cy={-(by0 + 460)} r={60} />
          <circle cx={cx + 95} cy={-(by0 + 460)} r={74} />
        </>
      ) : (
        <>
          <rect x={bx0 + 220} y={-(by1 - 70)} width={680} height={bh - 140} rx={36} fill="#ffffff" />
          <rect x={bx0 + 265} y={-(by1 - 115)} width={270} height={bh - 230} rx={24} />
          <rect x={bx0 + 575} y={-(by1 - 115)} width={270} height={bh - 230} rx={24} />
          <circle cx={bx0 + 400} cy={-cy} r={24} />
          <circle cx={bx0 + 710} cy={-cy} r={24} />
          <rect x={bx1 - 900} y={-(by1 - 85)} width={680} height={bh - 170} rx={28} fill="#ffffff" />
          <circle cx={bx1 - 710} cy={-(cy + 95)} r={72} />
          <circle cx={bx1 - 410} cy={-(cy + 95)} r={58} />
          <circle cx={bx1 - 710} cy={-(cy - 95)} r={58} />
          <circle cx={bx1 - 410} cy={-(cy - 95)} r={72} />
        </>
      )}
    </g>
  );
}

function renderBathroom(room: Room, plan: FloorPlan, details: Details) {
  const bath = planBath(plan, details, room);
  if (!bath) return null;
  const {
    shower,
    basin: [x, y, u, v],
    toilet: [a, b, c, d],
  } = bath;
  const vertical = d - b > c - a;
  const back = room.boundary.outer.map((p) => p[vertical ? 1 : 0]);
  const angle = vertical
    ? b - Math.min(...back) < Math.max(...back) - d
      ? -90
      : 90
    : a - Math.min(...back) < Math.max(...back) - c
      ? 0
      : 180;
  return (
    <g key={'fix-' + room.id} stroke="#9aa0a8" fill="white">
      {shower && (
        <g data-fixture="shower">
          <rect x={shower[0]} y={-shower[3]} width={shower[2] - shower[0]} height={shower[3] - shower[1]} />
          <rect
            x={shower[0] + 55}
            y={55 - shower[3]}
            width={shower[2] - shower[0] - 110}
            height={shower[3] - shower[1] - 110}
            rx={28}
          />
          <circle cx={shower[0] + 210} cy={-shower[1] - 210} r={34} />
        </g>
      )}
      <g data-fixture="basin">
        <rect x={x} y={-v} width={u - x} height={v - y} />
        <ellipse cx={(x + u) / 2} cy={-(y + v) / 2} rx={(u - x) * 0.28} ry={(v - y) * 0.28} />
      </g>
      <g data-fixture="wc" transform={'translate(' + (a + c) / 2 + ' ' + -(b + d) / 2 + ') rotate(' + angle + ')'}>
        <rect x={-340} y={-200} width={170} height={400} rx={24} />
        <ellipse cx={70} cy={0} rx={210} ry={165} />
      </g>
    </g>
  );
}

export function PlanFixtures({ plan, details }: { plan: FloorPlan; details: Details }) {
  return (
    <g className="plan-fixtures" pointerEvents="none">
      {plan.rooms.map((room) => {
        const name = room.name ?? '';
        if (name.includes('楼梯')) return renderStair(room, plan);
        if (name === '厨房' || name === '客餐厨厅') return renderKitchen(room, plan, details);
        if (name.includes('卫')) return renderBathroom(room, plan, details);
        return null;
      })}
    </g>
  );
}

// Keep unused import check clean if needed
void axis;
