import type { ProgramFeasibilityResult, ResidentialProgram } from '@tessora/contracts';

export function checkProgramFeasibility(p: ResidentialProgram): ProgramFeasibilityResult {
  const suggestions: string[] = [];
  const apartment = p.buildingType === 'apartment';
  if (!['apartment', 'detached'].includes(p.buildingType)) suggestions.push('请选择住宅类型。');
  if (!Number.isFinite(p.areaM2) || p.areaM2 < (apartment ? 50 : 85) || p.areaM2 > (apartment ? 165 : 260))
    suggestions.push(apartment ? '公寓支持 50–165 ㎡，请调整面积。' : '独栋支持 85–260 ㎡，小面积可选择集合公寓。');
  if (!Number.isInteger(p.bedrooms) || p.bedrooms < 1 || p.bedrooms > 4) suggestions.push('请选择 1–4 间卧室。');
  if (!Number.isInteger(p.bathrooms) || p.bathrooms < 1 || p.bathrooms > 3) suggestions.push('请选择 1–3 间卫生间。');
  if (p.traits.includes('heavy-cooking') && p.traits.includes('open-kitchen'))
    suggestions.push('重油烟封闭厨房与开放厨房冲突，请保留一项。');
  if (p.traits.includes('courtyard') && (apartment || p.areaM2 < 110))
    suggestions.push('露天庭院需要至少 110 ㎡ 的独栋住宅。');
  if (p.traits.includes('multi-generational') && p.bedrooms < 2)
    suggestions.push('多代同堂的独立静区需要至少两间卧室。');
  if (p.areaM2 < 32 + 9 * p.bedrooms + 4 * p.bathrooms + (p.traits.includes('work-from-home') ? 7 : 0))
    suggestions.push('请增加套内面积或减少独立房间。');
  return { feasible: !suggestions.length, suggestions };
}
