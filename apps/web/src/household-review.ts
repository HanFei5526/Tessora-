import type { FloorPlanProposal, WingBox } from '@tessora/contracts';
import { clearRectangles, reviewResidence } from '@tessora/floorplan-gen';
import { assessFurniture, furnishProposal } from './floorplan-furnish';

// Conservative post-furnishing check. Try the centre and obstacle tangencies in
// each inscribed rectangle. A failed trial is a review warning, not a code ruling.
function turningSpace(q: FloorPlanProposal, roomId: string, obstacles: WingBox[], nearEntry = false) {
  const room = q.plan.rooms.find((r) => r.id === roomId)!;
  const radius = (q.realLayerDirectives?.wheelchairTurnDiameterMm ?? 0) / 2;
  const entry = q.plan.connections.find((c) => c.rooms.includes(null));
  const door = q.plan.openings.find((o) => o.id === entry?.openingId);
  const wall = q.plan.walls.find((w) => w.id === door?.wallId);
  const mid = door ? (door.spanMm[0] + door.spanMm[1]) / 2 : 0;
  const [a, b] = wall?.axis ?? [
    [0, 0],
    [0, 0],
  ];
  const ex = a[0] + (a[0] === b[0] ? 0 : mid),
    ey = a[1] + (a[1] === b[1] ? 0 : mid);
  for (const { x, y, w, h } of clearRectangles(room.boundary)) {
    if (w < 2 * radius || h < 2 * radius) continue;
    const xs = [
      x + radius,
      x + w - radius,
      x + w / 2,
      ex,
      ...obstacles.flatMap((o) => [o[0] - radius, o[2] + radius]),
    ];
    const ys = [
      y + radius,
      y + h - radius,
      y + h / 2,
      ey,
      ...obstacles.flatMap((o) => [o[1] - radius, o[3] + radius]),
    ];
    for (const cx of xs)
      for (const cy of ys) {
        if (cx < x + radius || cx > x + w - radius || cy < y + radius || cy > y + h - radius) continue;
        if (nearEntry && Math.hypot(cx - ex, cy - ey) > 3 * radius) continue;
        if (
          obstacles.every(
            ([l, t, r, b]) => Math.hypot(Math.max(l - cx, 0, cx - r), Math.max(t - cy, 0, cy - b)) >= radius,
          )
        )
          return true;
      }
  }
  return false;
}

export function householdReview(q: FloorPlanProposal) {
  const review = reviewResidence(q);
  const items = furnishProposal(q);
  const { walks, objects } = assessFurniture(q, items);
  const issues = [...review.warnings];
  const turn = q.realLayerDirectives?.wheelchairTurnDiameterMm;
  if (turn) {
    const obstacles = objects.map((o) => o.box);
    if (review.counter) obstacles.push(review.counter);
    const entryRoomId =
      q.plan.connections.find((c) => c.rooms.includes(null))?.rooms.find((id) => id !== null) ?? 'L';
    if (!turningSpace(q, entryRoomId, obstacles, true))
      issues.push('家具试排后未确认入口附近有直径 ' + turn + ' mm 的回转空间。');
    for (const { room, layout } of review.baths) {
      if (
        !layout ||
        !turningSpace(q, room.id, [layout.basin, layout.toilet, ...(layout.shower ? [layout.shower] : [])])
      )
        issues.push(room.id + ' 洁具试排后未确认直径 ' + turn + ' mm 的回转空间，需复核。');
    }
  }
  const seats = objects.filter((o) => o.kind === 'seat').length;
  if (!objects.some((o) => o.kind === 'sofa')) issues.push('缺少会客座位，来客如厕路线无法验证。');
  if (seats < 2 || !objects.some((o) => o.kind === 'table')) issues.push('未排齐餐桌和餐椅，请调整餐区。');
  if (items.filter((i) => i.asset.startsWith('bed_')).length < q.axiomPlan.program.bedrooms)
    issues.push('部分卧室未能放入床。');
  const failed = walks.filter((w) => !w.points.length);
  if (failed.length) issues.push(failed.map((w) => w.name).join('、') + '未找到连续路径，复核门扇与家具间距。');
  return { items, walks, issues, seats, review };
}

// Only reorder snapshots that the agent already generated and versioned.
export function compareResidence(q: FloorPlanProposal) {
  const { review, walks, issues, seats } = householdReview(q);
  const missing = walks.filter((w) => !w.points.length).length;
  const intentBonus =
    q.spatialConcept && q.spatialConcept === q.axiomPlan.program.spatialIntent?.primaryConcept ? -2.6 : 0;
  return (
    10 * missing +
    review.penalty +
    issues.length * 0.5 +
    Math.max(0, Math.min(4, q.axiomPlan.program.bedrooms + 1) - seats) * 0.35 +
    walks.reduce((sum, w) => sum + w.lengthMm, 0) / 100000 +
    intentBonus
  );
}
