import type { LifestyleTrait, ResidentialProgram, ProgramDecomposition } from '@tessora/contracts';
import { buildSpatialIntentFromConcept, parseSpatialConceptHint } from './spatial-intent';

export const traitLabels: Record<LifestyleTrait, string> = {
  courtyard: '庭院花园',
  'multi-generational': '多代同堂',
  'sightline-order': '视线画廊',
  'open-kitchen': '开放餐厨',
  'heavy-cooking': '重油烟封闭厨房',
  'work-from-home': '居家办公',
  'elderly-accessible': '适老通行',
  'frequent-hosting': '常有访客',
};

const patterns: Record<LifestyleTrait, RegExp> = {
  courtyard: /庭院|院子|院落|中庭|花园|courtyard|garden/i,
  'multi-generational': /多代|三代同堂|[23]代|父母同住|长辈同住|multi[- ]?generational/i,
  'sightline-order': /视线|画廊|对景|共轴|enfilade|sightline|gallery/i,
  'open-kitchen': /开放(?:式)?(?:厨房|餐厨|厨)|open[- ](?:plan )?kitchen/i,
  'heavy-cooking': /重油|爆炒|封闭(?:式)?中?厨|heavy[- ]cooking|closed kitchen/i,
  'elderly-accessible': /aging[- ]in[- ]place|ageing[- ]in[- ]place|老人|适老|父母|无障碍|轮椅|elderly|accessible|wheelchair|senior/i,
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
  const side = preferences.match(/([东南西北])(?:(?:向|侧|边|面宽|面)?入户|面宽入)|从([东南西北])(?:边|面|侧)?(?:进|入)/);
  const entryFacade = side && ({ 东: 'east', 南: 'south', 西: 'west', 北: 'north' } as const)[(side[1] || side[2]) as '东' | '南' | '西' | '北'];
  const area = normalized.match(/(-?\d+(?:\.\d+)?)\s*(?:平|㎡|m[²2]|sq\.?\s*m|square met)/);
  const bed = normalized.match(/(\d+)[ -]*(?:个|间)?(?:室|居|卧|房|bed)/);
  const bath = normalized.match(/(\d+)[ -]*(?:个|间)?(?:卫|浴|bath)/);
  const buildingType = /公寓|平层|商品房|板楼|apartment|\bflat\b|condo/.test(preferences)
    ? 'apartment' : 'detached';
  const dim =
    normalized.match(/(\d+(?:\.\d+)?)\s*(?:m|米)?\s*[*×x乘]\s*(\d+(?:\.\d+)?)\s*(?:m|米)?/) ??
    normalized.match(/面宽\s*(\d+(?:\.\d+)?)\s*(?:m|米)?[^\d]{0,6}进深\s*(\d+(?:\.\d+)?)\s*(?:m|米)?/);
  const facadeHint = normalized.match(
    /(?:从|沿|在)\s*(\d+(?:\.\d+)?)\s*(?:m|米)?\s*(?:面宽|宽|边)(?:入|进|开门)|(\d+(?:\.\d+)?)\s*(?:m|米)?\s*面宽(?:入|进)/,
  );
  const rawW = dim ? Number(dim[1]) : undefined;
  const rawD = dim ? Number(dim[2]) : undefined;
  const hintW = facadeHint ? Number(facadeHint[1] ?? facadeHint[2]) : undefined;
  const footprintM =
    rawW !== undefined && rawD !== undefined
      ? hintW !== undefined && Math.abs(hintW - rawD) < 0.1 && Math.abs(hintW - rawW) >= 0.1
        ? { widthM: rawD, depthM: rawW }
        : { widthM: rawW, depthM: rawD }
      : undefined;
  const singleStorey = /单层|(?:仅|只建|只有|仅建)1层|平房|single[- ]stor(?:ey|y)/i.test(preferences) ||
    /(?:不要|无需|不设|不需要|不留|无)(?:室内)?楼梯/.test(normalized);
  const net = /套内|净面积|使用面积/.test(normalized);
  const footprintMode = footprintM && !/比例参考|仅参考比例/.test(normalized)
    ? area && (net || Math.abs(Number(area[1])-footprintM.widthM*footprintM.depthM)>0.01) ? 'limit' : 'fit'
    : undefined;
  const inferredArea = area ? Number(area[1]) : footprintM ? Math.round(footprintM.widthM * footprintM.depthM) : undefined;
  const planShape = /u型|u形|围院|中庭|三合院|u-shape/i.test(preferences)
    ? 'u-shape'
    : /l型|l形|拐角院|l-shape/i.test(preferences)
      ? 'l-shape'
      : /矩形|长方形|正方形|方正|rectangular|square/i.test(preferences) || footprintM
        ? 'rectangular'
        : undefined;
  const conceptHint = parseSpatialConceptHint(text);
  return {
    ...(singleStorey && {singleStorey}),
    ...(footprintMode && {footprintMode}),
    ...(entryFacade && { entryFacade }),
    ...(inferredArea !== undefined && { areaM2: inferredArea }),
    ...(bed && { bedrooms: Number(bed[1]) }),
    ...(bath && { bathrooms: Number(bath[1]) }),
    ...(planShape && { planShape }),
    ...(footprintM && { footprintM }),
    ...(conceptHint && { spatialIntent: buildSpatialIntentFromConcept(conceptHint, []) }),
    buildingType,
    traits: (Object.keys(patterns) as LifestyleTrait[]).filter((t) => patterns[t].test(preferences)),
  };
}

export function decomposeResidentialProgram(input: ResidentialProgram | string): ProgramDecomposition {
  const p = typeof input === 'string' ? parseResidentialProgram(input) : input;
  if (p.areaM2 === undefined || p.bedrooms === undefined || p.bathrooms === undefined)
    throw Error('请补充套内面积、卧室数和卫浴数。');
  const program: ResidentialProgram = {
    ...(p.singleStorey && {singleStorey:true}),
    ...(p.footprintMode && {footprintMode:p.footprintMode}),
    ...(p.entryFacade && { entryFacade: p.entryFacade }),
    ...(p.topologyGraph && { topologyGraph: p.topologyGraph }),
    ...(p.spatialGrid && { spatialGrid: p.spatialGrid }),
    ...(p.spatialIntent && { spatialIntent: p.spatialIntent }),
    ...(p.planShape && { planShape: p.planShape }),
    ...(p.footprintM && { footprintM: { ...p.footprintM } }),
    ...(p.preferredStrategy && { preferredStrategy: p.preferredStrategy }),
    ...(p.designReasoning && { designReasoning: p.designReasoning }),
    buildingType: p.buildingType ?? 'detached', areaM2: p.areaM2, bedrooms: p.bedrooms,
    bathrooms: p.bathrooms, traits: [...(p.traits ?? [])],
  };
  return { program, requirements: [
    { key: 'buildingType', label: program.buildingType === 'detached' ? '独栋住宅' : '集合公寓' },
    { key: 'areaM2', label: program.footprintMode === 'fit' ? '按外墙上限回算净面积' : '套内净面积 ' + program.areaM2 + ' ㎡' },
    { key: 'bedrooms', label: program.bedrooms + ' 间卧室' },
    { key: 'bathrooms', label: program.bathrooms + ' 间卫浴' },
    ...program.traits.map((key) => ({ key, label: traitLabels[key] })),
  ] };
}
