import type { ProgramFeasibilityResult, ResidentialProgram } from '@tessora/contracts';
import { archetypes } from './archetypes';

export function checkProgramFeasibility(p: ResidentialProgram): ProgramFeasibilityResult {
  const suggestions: string[] = [];
  const seeds = archetypes.filter((a) => !p.family || a.family === p.family);
  if (!seeds.some((a) => p.areaM2 >= a.rangeM2[0] && p.areaM2 <= a.rangeM2[1]))
    suggestions.push(
      seeds.length
        ? '请将目标面积调至 ' +
            Math.min(...seeds.map((a) => a.rangeM2[0])) +
            '–' +
            Math.max(...seeds.map((a) => a.rangeM2[1])) +
            ' ㎡，或更换流派。'
        : '请选择中国、瑞士或德国流派。',
    );
  if (!Number.isInteger(p.bedrooms) || p.bedrooms < 1 || p.bedrooms > 3) suggestions.push('请选择 1–3 间卧室。');
  if (!Number.isInteger(p.bathrooms) || p.bathrooms < 1 || p.bathrooms > 2)
    suggestions.push('请选择 1–2 间卫生间。');
  if (p.traits.includes('heavy-cooking') && p.traits.includes('open-kitchen'))
    suggestions.push('重油烟封闭厨房与开放厨房冲突，请保留一项。');
  return { feasible: !suggestions.length, suggestions };
}
