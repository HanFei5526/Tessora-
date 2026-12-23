// Fixed IDs, independent of sort order, scores, prompts and profile.
const blind = new Set([3, 6, 10, 13, 19, 22, 24, 27, 30, 34, 36, 39, 43, 46, 49, 52, 55, 59, 62, 65, 68, 71]);
const sides = ['north', 'south', 'east', 'west'];
const sites = [
  [6, 15, 2, 2],
  [15, 6, 2, 1],
  [10, 10, 2, 1],
  [12, 9, 3, 2],
].map(([widthM, depthM, bedrooms, bathrooms]) => ({
  areaM2: widthM * depthM,
  bedrooms,
  bathrooms,
  planShape: 'rectangular',
  footprintM: { widthM, depthM },
}));
const legacy = [
  ...sites,
  { areaM2: 155, bedrooms: 3, bathrooms: 2, planShape: 'l-shape', traits: ['courtyard'] },
  { areaM2: 180, bedrooms: 4, bathrooms: 3, planShape: 'u-shape', traits: ['courtyard'] },
  { areaM2: 100, bedrooms: 2, bathrooms: 1, planShape: 'rectangular', buildingType: 'apartment' },
];
const cases = [];
function add(group, spec, brief = '') {
  const id = cases.length + 1;
  const program = { buildingType: 'detached', traits: [], ...spec };
  const {
    areaM2,
    bedrooms,
    bathrooms,
    entryFacade,
    buildingType,
    footprintM: f,
    planShape,
    footprintMode,
  } = program;
  const shape = { 'l-shape': 'L型庭院', 'u-shape': 'U型庭院', rectangular: '矩形' }[planShape] ?? '';
  const size = f ? (footprintMode ? '限定外墙' : '比例参考') + f.widthM + '×' + f.depthM + '米' : '';
  const text = [
    buildingType === 'detached' ? '独栋' : '公寓',
    shape,
    size,
    footprintMode ? '按边界适配' : areaM2 + '平',
    bedrooms + '卧' + bathrooms + '卫',
    '北南东西'[sides.indexOf(entryFacade)] + '面入户',
    brief,
  ]
    .filter(Boolean)
    .join('，');
  cases.push({ id, group, split: blind.has(id) ? 'test' : 'dev', text, program });
}
for (const spec of legacy) for (const entryFacade of sides) add('legacy', { ...spec, entryFacade });
for (const spec of sites)
  for (const entryFacade of sides) add('fit', { ...spec, entryFacade, footprintMode: 'fit' });
const extra = [
  ['老人轮椅通行', 115, 2, 2, 'elderly-accessible'],
  ['适老独居', 68, 1, 1, 'elderly-accessible', 'apartment'],
  ['父母养老，无障碍夜行', 128, 3, 2, 'elderly-accessible', 'apartment'],
  ['适老开放厨房', 124, 2, 2, 'elderly-accessible open-kitchen'],
  ['三代同堂分寝', 142, 3, 2, 'multi-generational'],
  ['三代同堂安静卧区', 165, 4, 2, 'multi-generational courtyard', 'l-shape'],
  ['多代共居，分翼围院', 195, 4, 3, 'multi-generational courtyard', 'u-shape'],
  ['多代同住早高峰', 135, 3, 2, 'multi-generational', 'apartment'],
  ['窄深地块借景', 98, 2, 2, 'sightline-order', [7, 14]],
  ['窄宅玄关收纳', 105, 2, 1, '', [7, 15]],
  ['窄宅重油烟', 112, 2, 2, 'heavy-cooking', [7, 16]],
  ['紧凑一居', 52, 1, 1, '', 'apartment'],
  ['小户型开放厨房', 66, 1, 1, 'open-kitchen', 'apartment'],
  ['紧凑两室', 78, 2, 1, '', 'apartment'],
  ['小户型做饭', 82, 2, 1, 'heavy-cooking', 'apartment'],
  ['待客聚餐中岛', 126, 3, 2, 'frequent-hosting open-kitchen'],
  ['朋友聚会开放厨房', 116, 2, 2, 'open-kitchen frequent-hosting', 'apartment'],
  ['常聚餐，重油烟', 140, 3, 2, 'frequent-hosting heavy-cooking'],
  ['居家办公书房', 120, 2, 2, 'work-from-home'],
  ['自由职业工作角', 74, 1, 1, 'work-from-home', 'apartment'],
  ['WFH独立书房', 134, 3, 2, 'work-from-home', 'apartment'],
  ['单层无楼梯', 106, 2, 1, '', 'single'],
  ['单层画廊框景', 130, 3, 2, 'sightline-order', 'single'],
  ['单层开放厨房', 114, 2, 2, 'open-kitchen', 'single'],
  ['庭院喝茶', 145, 3, 2, 'courtyard', 'l-shape'],
  ['花园聚会', 172, 4, 2, 'courtyard frequent-hosting', 'l-shape'],
  ['内院居家办公', 202, 4, 3, 'courtyard work-from-home', 'u-shape'],
  ['围院框景轴线', 170, 3, 2, 'courtyard sightline-order', 'u-shape'],
];
extra.forEach(([brief, areaM2, bedrooms, bathrooms, traits, kind], i) =>
  add(
    'diverse',
    {
      areaM2,
      bedrooms,
      bathrooms,
      traits: traits ? traits.split(' ') : [],
      entryFacade: sides[i % 4],
      ...(kind === 'apartment' && { buildingType: kind }),
      ...(kind === 'single' && { singleStorey: true }),
      ...(String(kind).endsWith('-shape') && { planShape: kind }),
      ...(Array.isArray(kind) && { footprintM: { widthM: kind[0], depthM: kind[1] }, planShape: 'rectangular' }),
    },
    brief,
  ),
);
export const scenarios = Object.freeze(cases);
export const formula =
  '100 * (0.4 * hardAuditPassRate + 0.3 * sixRouteReachRate + 0.2 * (1 - normalizedGed) + 0.1 * netAreaPrecision), netAreaPrecision = max(0, 1 - min(1, meanAbsNetAreaError / 0.10))';
export function aggregate(rows) {
  if (!rows.length) throw Error('Empty split');
  const mean = (key) => rows.reduce((sum, row) => sum + row[key], 0) / rows.length;
  const hardAuditPassRate = mean('hard'),
    normalizedGed = mean('ged'),
    meanAbsNetAreaError = mean('error');
  const reached = rows.reduce((n, r) => n + r.reached, 0),
    routes = rows.reduce((n, r) => n + r.routes, 0);
  const sixRouteReachRate = reached / routes;
  const netAreaPrecision = Math.max(0, 1 - Math.min(1, meanAbsNetAreaError / 0.1));
  return {
    cases: rows.length,
    score:
      100 *
      (0.4 * hardAuditPassRate + 0.3 * sixRouteReachRate + 0.2 * (1 - normalizedGed) + 0.1 * netAreaPrecision),
    hardAuditPassRate,
    sixRouteReachRate,
    reached,
    routes,
    normalizedGed,
    meanAbsNetAreaError,
    netAreaPrecision,
  };
}
export function blindGate(base, next) {
  const ids = scenarios.filter((s) => s.split === 'test').map((s) => s.id);
  if ([base, next].some((rows) => rows.length !== ids.length || !ids.every((id) => rows.some((r) => r.id === id))))
    return false;
  return (
    aggregate(next).score >= aggregate(base).score &&
    base.every((b) => {
      const n = next.find((row) => row.id === b.id);
      return (
        n.hard >= b.hard &&
        n.routes === b.routes &&
        n.reached >= b.reached &&
        n.missing.every((name) => b.missing.includes(name))
      );
    })
  );
}
export const profiles = {
  baseline: { patch: '', cardBias: 0, precedentBias: 0 },
  circulation: {
    patch: '主通道沿家具边缘，优先短接餐厨与入口。',
    cards: { weights: { 'Card-04': 3, 'Card-06': 2 } },
    precedents: { tagWeight: 6, aspectWeight: 14 },
    cardBias: 0.4,
    precedentBias: 1.2,
  },
  privacy: {
    patch: '以服务核缓冲分寝，优先保护夜行和卧室隐私。',
    cards: { weights: { 'Card-05': 4, 'Card-01': 2 } },
    precedents: { weights: { bordeaux: 6, lac: 4 } },
    cardBias: 0.9,
    precedentBias: 2,
  },
  daylight: {
    patch: '明廊框景，优先转角采光与院落渗透。',
    cards: { weights: { 'Card-03': 3, 'Card-09': 3 } },
    precedents: { tagWeight: 7, weights: { rosenbaum: 6, schroder: 3 } },
    cardBias: 1.4,
    precedentBias: 3,
  },
};
export function worst(rows) {
  return rows
    .filter((r) => r.split === 'dev')
    .sort((a, b) => a.score - b.score || a.id - b.id)
    .slice(0, 5);
}
