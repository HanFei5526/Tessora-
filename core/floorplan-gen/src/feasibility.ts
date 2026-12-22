import { archetypes } from './archetypes';
import type { PlanArchetype, ProgramFeasibilityResult, ResidentialProgram } from '@tessora/contracts';

export function supports(a: PlanArchetype, p: ResidentialProgram) {
  const within = (n: number, [lo, hi]: readonly number[]) => lo <= n && n <= hi;
  const shapeOk =
    !p.planShape ||
    (p.planShape === 'rectangular' && !a.affinity.includes('courtyard')) ||
    (p.planShape === 'l-shape' && a.id === 'detached-l-garden') ||
    (p.planShape === 'u-shape' && a.id === 'detached-u-courtyard');
  return (
    shapeOk &&
    a.buildingType === p.buildingType &&
    within(p.areaM2, a.rangeM2) &&
    !(a.id === 'apt-compact-home' && p.bedrooms === 2 && p.traits.includes('work-from-home')) &&
    within(p.bedrooms, a.bedroomRange) &&
    within(p.bathrooms, a.bathroomRange) &&
    (!p.traits.includes('courtyard') || a.affinity.includes('courtyard'))
  );
}

export function checkProgramFeasibility(p: ResidentialProgram): ProgramFeasibilityResult {
  const suggestions: string[] = [];
  if (p.footprintMode === 'limit' && p.footprintM &&
    p.areaM2 * 0.97 > (p.footprintM.widthM - 0.4) * (p.footprintM.depthM - 0.4))
    suggestions.push('套内净面积与外墙边界冲突，请扣除外墙和内隔墙占地。');
  const apartment = p.buildingType === 'apartment';
  if (!['apartment', 'detached'].includes(p.buildingType)) suggestions.push('请选择住宅类型。');
  if (!Number.isFinite(p.areaM2) || p.areaM2 < (apartment ? 50 : 85) || p.areaM2 > (apartment ? 145 : 240))
    suggestions.push(
      apartment ? '公寓支持 50–145 ㎡，请调整面积。' : '独栋支持 85–240 ㎡，小面积可选择集合公寓。',
    );
  if (!Number.isInteger(p.bedrooms) || p.bedrooms < 1 || p.bedrooms > 4) suggestions.push('请选择 1–4 间卧室。');
  if (!Number.isInteger(p.bathrooms) || p.bathrooms < 1 || p.bathrooms > 3)
    suggestions.push('请选择 1–3 间卫生间。');
  if (p.traits.includes('heavy-cooking') && p.traits.includes('open-kitchen'))
    suggestions.push('重油烟封闭厨房与开放厨房冲突，请保留一项。');
  if (p.traits.includes('courtyard') && p.planShape === 'rectangular')
    suggestions.push('规整矩形户型与露天缺角庭院冲突，请择一保留。');
  if (p.traits.includes('courtyard') && (apartment || p.areaM2 < 115))
    suggestions.push('露天庭院需要至少 115 ㎡ 的独栋住宅。');
  if (p.traits.includes('multi-generational') && p.bedrooms < 2)
    suggestions.push('多代同堂的独立静区需要至少两间卧室。');
  if (p.areaM2 < 32 + 9 * p.bedrooms + 4 * p.bathrooms + (p.traits.includes('work-from-home') ? 7 : 0))
    suggestions.push('请增加套内面积或减少独立房间。');
  if (p.bedrooms >= 3 && p.areaM2 < 90)
    suggestions.push('规整三居布局需要至少 90 ㎡ 套内面积，以保证各卧室尺度与动静分区。');
  if (apartment && p.areaM2 < 82 && p.bedrooms === 2 && p.traits.includes('work-from-home'))
    suggestions.push('两卧另设书房请选至少 82 ㎡ 的通透公寓。');
  if (!suggestions.length && !archetypes.some((a) => supports(a, p)))
    suggestions.push('目前没有匹配的分翼原型。请调整面积、卧室数或卫浴数。');
  return { feasible: !suggestions.length, suggestions };
}
