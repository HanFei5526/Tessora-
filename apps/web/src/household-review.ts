import type { FloorPlanProposal } from '@tessora/contracts';
import { reviewResidence } from '@tessora/floorplan-gen';
import { assessFurniture, furnishProposal } from './floorplan-furnish';

export function householdReview(q: FloorPlanProposal) {
  const review = reviewResidence(q);
  const items = furnishProposal(q);
  const { walks, objects } = assessFurniture(q, items);
  const issues = [...review.warnings];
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
    q.spatialConcept && q.spatialConcept === q.axiomPlan.program.spatialIntent?.primaryConcept ? -1.6 : 0;
  return (
    10 * missing +
    review.penalty +
    issues.length * 0.5 +
    Math.max(0, Math.min(4, q.axiomPlan.program.bedrooms + 1) - seats) * 0.35 +
    walks.reduce((sum, w) => sum + w.lengthMm, 0) / 100000 +
    intentBonus
  );
}
