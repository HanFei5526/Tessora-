import type { FloorPlan, Room } from '@tessora/contracts';
import { clearRectangles } from '@tessora/floorplan-gen';
import { axis, type Details } from './building';
import { separation, swings } from './layout-check';

function openingSides(plan: FloorPlan, room: Room) {
  const opWalls = new Set(plan.openings.map((o) => o.wallId));
  const xs = room.boundary.outer.map(([x]) => x);
  const ys = room.boundary.outer.map(([, y]) => y);
  const minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minY = Math.min(...ys),
    maxY = Math.max(...ys);
  const sides = { south: false, north: false, west: false, east: false };
  for (const wid of room.wallBoundary?.wallIds ?? []) {
    if (!opWalls.has(wid)) continue;
    const w = plan.walls.find((v) => v.id === wid);
    if (!w) continue;
    const [[x0, y0], [x1, y1]] = w.axis;
    if (y0 === y1) {
      if (Math.abs(y0 - minY) < 160) sides.south = true;
      if (Math.abs(y0 - maxY) < 160) sides.north = true;
    } else if (x0 === x1) {
      if (Math.abs(x0 - minX) < 160) sides.west = true;
      if (Math.abs(x0 - maxX) < 160) sides.east = true;
    }
  }
  return sides;
}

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

function renderKitchen(room: Room, plan: FloorPlan, doorSwings: ReturnType<typeof swings>) {
  const rect = clearRectangles(room.boundary).sort((a, b) => b.w * b.h - a.w * a.h)[0];
  if (!rect || Math.min(rect.w, rect.h) < 1500) return null;
  const { x, y, w, h } = rect;
  const open = openingSides(plan, room);
  const depth = 580;
  // Pick the cleanest solid wall without doors for main counter run (prefer West/North/East/South)
  const candidates: { side: 'west' | 'east' | 'north' | 'south'; box: [number, number, number, number]; len: number }[] = [];
  if (!open.west) candidates.push({ side: 'west', box: [x, y, x + depth, y + h], len: h });
  if (!open.east) candidates.push({ side: 'east', box: [x + w - depth, y, x + w, y + h], len: h });
  if (!open.north) candidates.push({ side: 'north', box: [x, y + h - depth, x + w, y + h], len: w });
  if (!open.south) candidates.push({ side: 'south', box: [x, y, x + w, y + depth], len: w });

  const clearOfDoors = (b: [number, number, number, number]) => {
    const poly: [number, number][] = [
      [b[0], b[1]],
      [b[2], b[1]],
      [b[2], b[3]],
      [b[0], b[3]],
    ];
    return doorSwings.every((s) => separation(poly, s) >= 20);
  };

  const main = candidates.sort((a, b) => b.len - a.len).find((c) => clearOfDoors(c.box)) ?? candidates[0];
  if (!main) return null;
  const [bx0, by0, bx1, by1] = main.box;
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

function renderBathroom(room: Room, plan: FloorPlan, doorSwings: ReturnType<typeof swings>) {
  const rect = clearRectangles(room.boundary).sort((a, b) => b.w * b.h - a.w * a.h)[0];
  if (!rect || Math.min(rect.w, rect.h) < 1500) return null;
  const { x, y, w, h } = rect;
  const open = openingSides(plan, room);
  const clearOfDoors = (bx0: number, by0: number, bx1: number, by1: number) => {
    const poly: [number, number][] = [
      [bx0, by0],
      [bx1, by0],
      [bx1, by1],
      [bx0, by1],
    ];
    return doorSwings.every((s) => separation(poly, s) >= 15);
  };

  // Pick a shower bay (850mm strip) strictly clear of the bathroom door sweep
  const showerStrips: { side: 'north' | 'south' | 'west' | 'east'; box: [number, number, number, number] }[] = [
    { side: 'north', box: [x, y + h - 850, x + w, y + h] },
    { side: 'south', box: [x, y, x + w, y + 850] },
    { side: 'west', box: [x, y, x + 850, y + h] },
    { side: 'east', box: [x + w - 850, y, x + w, y + h] },
  ];
  const shower =
    showerStrips.find((s) => !open[s.side] && clearOfDoors(...s.box)) ??
    showerStrips.find((s) => clearOfDoors(...s.box));
  if (!shower) return null;
  const [sx0, sy0, sx1, sy1] = shower.box;

  // Remaining area outside shower gets vanity counter + WC
  const rem: [number, number, number, number] =
    shower.side === 'north'
      ? [x, y, x + w, sy0]
      : shower.side === 'south'
        ? [x, sy1, x + w, y + h]
        : shower.side === 'west'
          ? [sx1, y, x + w, y + h]
          : [x, y, sx0, y + h];
  const rw = rem[2] - rem[0],
    rh = rem[3] - rem[1];
  // Place vanity (500×800) & WC (420×680) on clear side wall inside rem
  const vanityCandidates: { box: [number, number, number, number]; orient: 'v' | 'h' }[] = [
    { box: [rem[0], rem[1] + 80, rem[0] + 480, rem[1] + 860], orient: 'v' },
    { box: [rem[2] - 480, rem[1] + 80, rem[2], rem[1] + 860], orient: 'v' },
    { box: [rem[0], rem[3] - 860, rem[0] + 480, rem[3] - 80], orient: 'v' },
    { box: [rem[2] - 480, rem[3] - 860, rem[2], rem[3] - 80], orient: 'v' },
    { box: [rem[0] + 80, rem[1], rem[0] + 860, rem[1] + 480], orient: 'h' },
    { box: [rem[0] + 80, rem[3] - 480, rem[0] + 860, rem[3]], orient: 'h' },
  ];
  const vanity = vanityCandidates.find(
    (v) =>
      v.box[0] >= rem[0] &&
      v.box[2] <= rem[2] &&
      v.box[1] >= rem[1] &&
      v.box[3] <= rem[3] &&
      clearOfDoors(...v.box),
  );
  const wcCandidates: { x: number; y: number; w: number; h: number }[] = [
    { x: rem[2] - 650, y: rem[3] - 460, w: 620, h: 400 },
    { x: rem[0] + 30, y: rem[3] - 460, w: 620, h: 400 },
    { x: rem[2] - 650, y: rem[1] + 60, w: 620, h: 400 },
    { x: rem[0] + 30, y: rem[1] + 60, w: 620, h: 400 },
  ];
  const wc = wcCandidates.find(
    (c) =>
      rw >= 680 &&
      rh >= 500 &&
      c.x >= rem[0] &&
      c.x + c.w <= rem[2] &&
      c.y >= rem[1] &&
      c.y + c.h <= rem[3] &&
      clearOfDoors(c.x, c.y, c.x + c.w, c.y + c.h) &&
      (!vanity ||
        c.x + c.w + 40 <= vanity.box[0] ||
        c.x >= vanity.box[2] + 40 ||
        c.y + c.h + 40 <= vanity.box[1] ||
        c.y >= vanity.box[3] + 40),
  );

  return (
    <g key={'fix-' + room.id} stroke="#9aa0a8" fill="none">
      {/* Crisp monochrome architectural shower tray (pure white fill) */}
      <rect x={sx0} y={-sy1} width={sx1 - sx0} height={sy1 - sy0} fill="#ffffff" />
      <rect
        x={sx0 + 55}
        y={-(sy1 - 55)}
        width={Math.max(100, sx1 - sx0 - 110)}
        height={Math.max(100, sy1 - sy0 - 110)}
        rx={28}
        fill="#ffffff"
        stroke="#b4bac2"
      />
      <line x1={sx0 + 60} y1={-(sy0 + 60)} x2={sx0 + 210} y2={-(sy0 + 210)} stroke="#c2c7cf" />
      <circle cx={sx0 + 210} cy={-(sy0 + 210)} r={34} fill="#ffffff" stroke="#9aa0a8" />
      {/* Vanity & basin */}
      {vanity && (
        <g>
          <rect
            x={vanity.box[0]}
            y={-vanity.box[3]}
            width={vanity.box[2] - vanity.box[0]}
            height={vanity.box[3] - vanity.box[1]}
            fill="white"
          />
          <ellipse
            cx={(vanity.box[0] + vanity.box[2]) / 2}
            cy={-(vanity.box[1] + vanity.box[3]) / 2}
            rx={vanity.orient === 'v' ? 140 : 210}
            ry={vanity.orient === 'v' ? 210 : 140}
          />
        </g>
      )}
      {/* WC toilet */}
      {wc && (
        <g>
          <rect x={wc.x} y={-(wc.y + wc.h)} width={170} height={wc.h} rx={24} fill="white" />
          <ellipse cx={wc.x + 390} cy={-(wc.y + wc.h / 2)} rx={210} ry={165} fill="white" />
        </g>
      )}
    </g>
  );
}

export function PlanFixtures({ plan, details }: { plan: FloorPlan; details: Details }) {
  const doorSwings = swings(plan, details);
  return (
    <g className="plan-fixtures" pointerEvents="none">
      {plan.rooms.map((room) => {
        const name = room.name ?? '';
        if (name.includes('楼梯')) return renderStair(room, plan);
        if (name === '厨房') return renderKitchen(room, plan, doorSwings);
        if (name.includes('卫')) return renderBathroom(room, plan, doorSwings);
        return null;
      })}
    </g>
  );
}

// Keep unused import check clean if needed
void axis;
