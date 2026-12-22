import { expect, it } from 'vitest';
import type { ResidentialProgram } from '@tessora/contracts';
import {
  checkProgramFeasibility,
  generatePlanCandidates,
  parseResidentialProgram,
  reviewResidence,
  traceHousehold,
  validateTopologyGraph,
  synthesizeProgramTopology,
  planCounter,
  overlaps,
} from '@tessora/floorplan-gen';
import { householdReview } from '../../apps/web/src/household-review';
import { buildProposalScene } from '../../apps/web/src/floorplan-furnish';
import { validateResidentialProgram } from '../../ai/src/floorplan-agent';

function brief(text: string) {
  const result = validateResidentialProgram(parseResidentialProgram(text));
  if (!result.ok) throw Error(result.issues[0].message);
  return result.value;
}
const house = brief('105平独栋矩形两室两卫，南向入户');

it('respects the outside faces, removes stairs and derives net area without inventing a second level', () => {
  const p = brief('6×15米单层独栋两室两卫，南向入户，不要楼梯');
  const choices = generatePlanCandidates(p);
  expect(choices.length).toBeGreaterThan(0);
  for (const q of choices) {
    expect(q.plan.rooms.some((r) => r.id === 'ST')).toBe(false);
    expect(q.metrics.netAreaM2).toBeLessThan(90);
    expect(q.plan.walls.every((w) => w.axis.every(([x, y]) => x <= 5900 && y <= 14900))).toBe(true);
    expect(reviewResidence(q).baths.some((b) => !!b.layout?.shower)).toBe(true);
  }
  expect(validateTopologyGraph(synthesizeProgramTopology(house), p).ok).toBe(false);
  expect(checkProgramFeasibility(brief('面宽6米进深15米，套内90平，独栋两室两卫')).feasible).toBe(false);
  expect(validateResidentialProgram({ ...house, footprintMode: 'fit' }).ok).toBe(false);
  expect(validateResidentialProgram({ ...p, singleStorey: 1 }).ok).toBe(false);
  expect(validateResidentialProgram(parseResidentialProgram('4×20米独栋两室一卫')).ok).toBe(false);
  expect(brief('100平仅一层独栋两室一卫').singleStorey).toBe(true);
  expect(brief('100平独栋两室一卫，不要单层').singleStorey).toBeUndefined();
});

it.each(['10×10米两室一卫', '12×9米三室两卫', '150平三室两卫L型庭院', '180平四室三卫U型庭院'])(
  'keeps single-storey briefs for %s',
  (text) => {
    const p = brief(text + '单层独栋南入户');
    const [q] = generatePlanCandidates(p);
    expect(q.topologyAudit?.ok).toBe(true);
    expect(q.topologyAudit?.metrics.stairPresent).toBe(false);
    expect(q.metrics.rooms.filter((r) => r.role === 'bedroom')).toHaveLength(p.bedrooms);
  },
);

it('compares distinct kitchen access patterns, verifies actual geometry and reports the legacy pinch', () => {
  const list = generatePlanCandidates(house);
  expect(new Set(list.map((q) => q.topologyAudit?.metrics.ringLoopCount))).toEqual(new Set([0, 1]));
  expect(new Set(list.map((q) => q.plan.id)).size).toBe(list.length);
  const q = list.find((v) => v.plan.openings.some((o) => o.id === 'door-KL'))!;
  const d = q.details['door-KL'];
  const blocked = reviewResidence({ ...q, details: { ...q.details, 'door-KL': { ...d, flip: !d.flip } } });
  expect(blocked.warnings.join()).toContain('220 mm');
  expect(reviewResidence(q).warnings.join()).not.toContain('220 mm');
  const review = householdReview(q);
  expect(review.walks).toHaveLength(6);
  expect(review.walks.every((w) => w.points.length > 0)).toBe(true);
  expect(buildProposalScene(q, '1').items).toEqual(review.items);
  expect(traceHousehold(q, [{ kind: 'other', box: [0, 0, 50000, 50000] }]).every((w) => !w.points.length)).toBe(true);
});

it('places a real run in the open kitchen, reserves the same footprint and never drops the bath equipment silently', () => {
  const p: ResidentialProgram = brief('100平公寓南向入户两室一卫，开放式厨房');
  const [q] = generatePlanCandidates(p);
  expect(q.plan.rooms.find((r) => r.id === 'K')).toBeUndefined();
  expect(planCounter(q.plan, q.details)).toBeDefined();
  const r = householdReview(q);
  expect(r.seats).toBeGreaterThan(1);
  expect(r.walks.some((w) => w.name === '上菜' && w.points.length)).toBe(true);
  const { basin, toilet, shower } = r.review.baths[0].layout!;
  expect(shower).toBeDefined();
  expect(overlaps(basin, toilet) || overlaps(toilet, shower!) || overlaps(basin, shower!)).toBe(false);
  expect(householdReview(q)).toEqual(r);
});
