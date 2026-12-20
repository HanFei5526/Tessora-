import type { AxiomId, AxiomMatchPlan, ProgramDecomposition, ProgramRequirement } from '@tessora/contracts';

// Interpretations from ADR-0017. Limits are design assumptions, not certification.
function rule(name: string, applies: ProgramRequirement['key'][], directive: string, sources: string) {
  return { name, applies, directive, precedents: sources.split(' / ') };
}
export const designAxioms = {
  'AX-1': rule('场地与虚实', ['buildingType', 'courtyard'], '围合场地，露天部分独立计量',
    'Aalto · Villa Mairea / Olgiati · Villa Além / OFFICE KGDVS / Pezo · Solo House / 张永和 · 环宅、坊宅'),
  'AX-2': rule('集中服务核', ['bathrooms', 'open-kitchen', 'heavy-cooking'], '厨卫与玄关共用北侧服务带',
    'Mies · Tugendhat / Kerez · One Wall / Gus Wüstemann / Buchner Bründler'),
  'AX-3': rule('分层动线', ['bedrooms', 'frequent-hosting', 'sightline-order'], '经公共空间到达餐厨和静区，避免穿越卧室',
    'Zumthor · Haldenstein / Kalkbreite / 张永和 · 二分宅 / 青山周平 · 盒子洄游'),
  'AX-4': rule('私密缓冲', ['bedrooms', 'multi-generational'], '卧室仅设一个外部门，与玄关隔开',
    'MAIO · 110 Rooms / R50 / Lütjens Padmanabhan'),
  'AX-5': rule('靠角门洞', ['bedrooms', 'bathrooms', 'work-from-home', 'heavy-cooking'], '门垛 200 mm，另一端保留 650 mm 柜位',
    'Märkli / Mies · Weissenhof / DIN 18011'),
  'AX-6': rule('安全开启', ['buildingType', 'elderly-accessible'], '逐扇校核 90° 开启扫掠，调整铰链与开启方向',
    'DIN 18040 / AMUNT · JustK'),
  'AX-7': rule('整窗与借景', ['buildingType', 'courtyard', 'work-from-home', 'sightline-order'], '合并连续墙段，每房每方向至多一处主窗',
    'Harquitectes · House 1101 / 张雷 · 混凝土缝 / 华黎 / Mies · Haus Lange / Lacaton & Vassal · Wintergarden'),
  'AX-8': rule('家具与净面积', ['areaM2', 'bedrooms', 'bathrooms', 'work-from-home', 'elderly-accessible', 'frequent-hosting'],
    '按家具净空抬升轴网下限，扣除内外墙后误差不超过 3%', 'Summacumfemmer · San Riemo / DIN 18011 / Existenzminimum'),
};
export function matchDesignAxioms(input: ProgramDecomposition): AxiomMatchPlan {
  const { program: p, requirements } = input;
  const keys = new Set(requirements.map((r) => r.key));
  const c: AxiomMatchPlan['constraints'] = {
    courtyard: keys.has('courtyard'), accessible: keys.has('elderly-accessible'),
    kitchen: keys.has('open-kitchen') ? 'open' : keys.has('heavy-cooking') ? 'closed' : 'default',
    study: keys.has('work-from-home'), splitSuites: keys.has('multi-generational'),
    hosting: keys.has('frequent-hosting'), gallery: keys.has('sightline-order'),
  };
  const extra: Record<AxiomId, string[]> = {
    'AX-1': [p.buildingType === 'apartment' ? '仅南北两面采光' : c.courtyard ? '保留非矩形花园或中庭' : '独栋可向侧院开窗'],
    'AX-2': [c.kitchen === 'open' ? '拆除餐厨隔墙' : c.kitchen === 'closed' ? '封闭中厨并增加厨房开间权重' : '保留独立厨房'],
    'AX-3': [...(c.hosting ? ['增加起居进深权重'] : []), ...(c.gallery ? ['对齐玄关与公区门轴'] : [])],
    'AX-4': c.splitSuites ? ['优先分翼，按卫浴数量将套卫划归卧室'] : [],
    'AX-5': [],
    'AX-6': c.accessible ? ['门宽至少 1000 mm，前厅和卫浴预留 1500 mm 回转尺度'] : [],
    'AX-7': c.study ? ['工作室必须独立临窗'] : [],
    'AX-8': c.study ? ['工作室净开间至少 2400 mm'] : [],
  };
  return { ...input, constraints: c, axioms: (Object.keys(designAxioms) as AxiomId[]).map((id) => {
    const { name, applies, precedents, directive } = designAxioms[id];
    const hard = ['AX-4', 'AX-5', 'AX-6', 'AX-8'].includes(id) || (id === 'AX-1' && c.courtyard)
      || (id === 'AX-7' && (c.study || p.buildingType === 'apartment')) || (id === 'AX-2' && c.kitchen !== 'default');
    return { id, name, precedents, directives: [directive, ...extra[id]],
      requirements: applies.filter((key) => keys.has(key)),
      level: hard ? 'hard' : applies.some((key) => p.traits.some((t) => t === key)) ? 'priority' : 'standard' };
  }) };
}
