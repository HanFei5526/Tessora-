import type { LifestyleTrait, ResidentialProgram } from '@tessora/contracts';

export const traitLabels: Record<LifestyleTrait, string> = {
  'open-kitchen': '开放厨房',
  'heavy-cooking': '重油烟封闭厨房',
  'work-from-home': '居家办公',
  'elderly-accessible': '适老通行',
  'frequent-hosting': '常有访客',
};

const patterns: Record<LifestyleTrait, RegExp> = {
  'open-kitchen': /开放(?:式)?(?:厨房|厨)|open[- ](?:plan )?kitchen/i,
  'heavy-cooking': /重油|爆炒|封闭(?:式)?厨|heavy[- ]cooking|closed kitchen/i,
  'elderly-accessible': /老人|适老|父母|无障碍|轮椅|elderly|accessible|wheelchair|senior/i,
  'work-from-home': /书房|办公|居家工作|home office|study|work[- ]from[- ]home|wfh/i,
  'frequent-hosting': /聚会|访客|待客|聚餐|常有客人|hosting|entertain|guests/i,
};

export function parseResidentialProgram(text: string): Partial<ResidentialProgram> {
  const normalized = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/m2/g, '平米')
    .replace(/两/g, '二')
    .replace(/[零一二三四五六七八九十百]+/g, (word) => {
      const digit = (s: string) => '零一二三四五六七八九'.indexOf(s);
      if (!/[十百]/.test(word)) return [...word].map(digit).join('');
      let result = 0,
        n = 0;
      for (const c of word) {
        if (c === '百' || c === '十') {
          result += (n || 1) * (c === '百' ? 100 : 10);
          n = 0;
        } else n = digit(c);
      }
      return String(result + n);
    })
    .replace(/\b(one|two|three|four|five)\b/g, (w) =>
      String(['', 'one', 'two', 'three', 'four', 'five'].indexOf(w)),
    );
  const preferences = normalized.replace(/(?:不要|不需要|无需|不想要|no |without )[^，,。;；\n]*/g, '');
  const area = normalized.match(/(-?\d+(?:\.\d+)?)\s*(?:平|㎡|m[²2]|sq\.?\s*m|square met)/);
  const bed = normalized.match(/(\d+)[ -]*(?:个)?(?:室|居|卧|房|bed)/);
  const bath = normalized.match(/(\d+)[ -]*(?:个)?(?:卫|浴|bath)/);
  const family = /瑞士|swiss|switzerland/.test(normalized)
    ? 'CH'
    : /德国|德式|german/.test(normalized)
      ? 'DE'
      : /中式|中国|chinese|china/.test(normalized)
        ? 'CN'
        : undefined;
  return {
    ...(area && { areaM2: Number(area[1]) }),
    ...(bed && { bedrooms: Number(bed[1]) }),
    ...(bath && { bathrooms: Number(bath[1]) }),
    ...(family && { family }),
    traits: (Object.keys(patterns) as LifestyleTrait[]).filter((t) => patterns[t].test(preferences)),
  };
}
