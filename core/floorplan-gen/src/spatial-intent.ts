export { validSpatialIntent } from './topology-runtime.mjs';
import { realLayerConfig } from './knowledge-runtime.mjs';
import type {
  AxiomMatchPlan,
  CirculationPatternId,
  RealLayerDirectives,
  ResidentialProgram,
  SpatialConceptId,
  SpatialIntent,
} from '@tessora/contracts';

export interface SpatialConceptSpec {
  readonly id: SpatialConceptId;
  readonly label: string;
  readonly circulationPattern: CirculationPatternId;
  readonly circulationLabel: string;
  readonly tagline: string;
  readonly coreStyle: SpatialIntent['preferredCoreStyle'];
  readonly thresholdPrivacy: SpatialIntent['thresholdPrivacy'];
  readonly arrivalExperience: string;
  readonly sightlineAxis: string;
  readonly spatialDelight: string;
  readonly precedents: readonly string[];
}

export const circulationPatternCatalog: Readonly<
  Record<
    CirculationPatternId,
    {
      readonly id: CirculationPatternId;
      readonly label: string;
      readonly walkName: string;
      readonly concept: SpatialConceptId;
      readonly summary: string;
    }
  >
> = {
  'ring-loop': {
    id: 'ring-loop',
    label: '环形洄游线',
    walkName: '环形洄游',
    concept: 'island-core',
    summary: '绕公共中岛或中心天井串联客厅影音、独立餐厅与书房阅览廊，形成 360° 公共生活功能闭环而非空走廊',
  },
  'linear-axis': {
    id: 'linear-axis',
    label: '直线贯通轴',
    walkName: '直线贯通',
    concept: 'axial-gallery',
    summary: '入户沿中轴一通到底直抵对端大景窗，笔直爽朗、仪式感强',
  },
  'l-bend': {
    id: 'l-bend',
    label: 'L 型折线',
    walkName: '折线动线',
    concept: 'service-poche',
    summary: '入户先收后放 90° 折转展开至主厅或庭院，自然遮挡视线、步移景异',
  },
  'z-meander': {
    id: 'z-meander',
    label: 'Z 型曲折线',
    walkName: 'Z型漫游',
    concept: 'z-meander',
    summary: '北向服务体块错位引导“入户→折入阳光中厅→再折向静翼”的 Z 字三段曲折动线，更多卧室朝南',
  },
  'cross-slit': {
    id: 'cross-slit',
    label: '十字光缝线',
    walkName: '光缝分流',
    concept: 'light-slit',
    summary: '南北主厅与东西双端采光缝形成十字分流，各卧分居对角零共墙',
  },
};

export const spatialConceptCatalog: Readonly<Record<SpatialConceptId, SpatialConceptSpec>> = {
  'island-core': {
    id: 'island-core',
    label: '公共中岛 / 天井 · 360° 功能环游',
    circulationPattern: 'ring-loop',
    circulationLabel: '环形洄游线',
    tagline: '客厅影音区、独立餐厅与书房阅览廊围绕公共中岛/中心天井形成 360° 生活闭环，厨卫梯优先北置、主次卧与客厅朝南',
    coreStyle: 'island',
    thresholdPrivacy: 'buffered-turn',
    arrivalExperience: '北向入户先入独立餐厅与西厨岛核，左转进入南向客厅影音区、右转串联书房阅览廊，动线即生活本身',
    sightlineAxis: '餐厅/西厨岛核 ↔ 客厅影音区 ↔ 书房阅览廊（围绕公共岛核/天井的 360° 功能环线）',
    spatialDelight: '环线不再是空走廊，而是把客厅影音、独立餐厅、西厨中岛与书房阅览串联成 360° 家庭公共生活闭环，卫生间退守北侧',
    precedents: ['Mies van der Rohe · Villa Tugendhat', '参考图 4/5 · 中岛洄游宅', '西泽立卫 · 内庭光井环廊'],
  },
  'axial-gallery': {
    id: 'axial-gallery',
    label: '轴线画廊通厅 · 直线贯通框景',
    circulationPattern: 'linear-axis',
    circulationLabel: '直线贯通轴',
    tagline: '一侧服务厚墙收拢厨卫梯，中轴南北贯通直线大通厅，另一侧独立静谧寝区',
    coreStyle: 'poche-spine',
    thresholdPrivacy: 'gallery-axis',
    arrivalExperience: '入口沿笔直中轴进入通透餐客厅，借错位墙端与衣帽玄关屏蔽卧室视线',
    sightlineAxis: '北向入口/餐区 → 直线南北贯通大通厅 → 南向大景窗',
    spatialDelight: '直线南北贯通轴线框景带来强仪式感，楼梯与厨卫全收于对侧厚墙零扰卧',
    precedents: ['Mies van der Rohe · Haus Lange', '参考图 8 · 轴线门廊宅', 'Peter Märkli · Trübbach'],
  },
  'z-meander': {
    id: 'z-meander',
    label: '错位 Z 型曲折 · 移步换景漫游',
    circulationPattern: 'z-meander',
    circulationLabel: 'Z 型曲折线',
    tagline: '厨卫梯优先北置形成错位转折，主次卧与阳光客厅南向一字排开，走出 Z 型曲折探索动线',
    coreStyle: 'split-wings',
    thresholdPrivacy: 'buffered-turn',
    arrivalExperience: '北西入户经错位服务体块转折进入南向阳光中厅，再折入静翼明廊，杜绝一览无余',
    sightlineAxis: '北西玄关 → 错位横向折转通厅 → 南向落地景窗 / 东西明廊',
    spatialDelight: '以 Z 字形三段曲折节奏串联动静空间，兼具障景私密、探索趣味与多卧室朝南采光',
    precedents: ['张雷 / AZL · 混凝土缝之住宅', '西泽立卫 · 错位庭园动线', 'Peter Märkli · Trübbach'],
  },
  'light-slit': {
    id: 'light-slit',
    label: '双端光缝切分 · 十字分流静翼',
    circulationPattern: 'cross-slit',
    circulationLabel: '十字光缝线',
    tagline: '东西双端采光缝横贯全宅，卧室分居不同静角互不共墙，居中阳光大通厅',
    coreStyle: 'split-wings',
    thresholdPrivacy: 'buffered-turn',
    arrivalExperience: '由中轴通厅转入双端见光采光廊，明暗过渡清晰，各代际寝区互不干扰',
    sightlineAxis: '南北贯通大通厅 × 东西双端见光采光缝（十字双轴对景）',
    spatialDelight: '以十字光轴拉开各卧室声学距离，三向采光与移步换景兼得',
    precedents: ['张永和 · 二分宅 (Split House)', '张雷 / AZL · 混凝土缝之住宅', '参考图 7 · 动静分翼宅'],
  },
  'service-poche': {
    id: 'service-poche',
    label: '单侧服务厚墙 · L 型折线大通厅',
    circulationPattern: 'l-bend',
    circulationLabel: 'L 型折线',
    tagline: '辅助空间紧凑打包成服务厚墙，释放一整翼纯粹画廊级客餐厅与 90° L 型折线归家路径',
    coreStyle: 'poche-spine',
    thresholdPrivacy: 'direct-open',
    arrivalExperience: '入口即览整翼无遮挡大通厅，再 90° L 型折入内侧明廊与私密卧区',
    sightlineAxis: '入口门厅 → 餐桌中岛 → 满深大客厅三面采光景窗',
    spatialDelight: '最大化被服务空间占比，客餐厅 100% 纯矩形零死角，折线过渡清晰爽朗',
    precedents: ['Louis Kahn · Fisher House', '参考图 1/9 · 边缘通行大通厅', 'AMUNT · JustK'],
  },
  'courtyard-pavilion': {
    id: 'courtyard-pavilion',
    label: 'L/U 型围院生活亭 · 绕院折线观景',
    circulationPattern: 'l-bend',
    circulationLabel: 'L 型折线',
    tagline: '建筑双翼围合私密花园，区分客厅纯观景落地窗与餐厨直通庭院的生活门',
    coreStyle: 'courtyard-wrap',
    thresholdPrivacy: 'gallery-axis',
    arrivalExperience: '入户先借院景 L 型转向共享客餐厅，卧室退入高私密内翼，夜行不穿公区',
    sightlineAxis: '入口灰空间 → 连续客餐厅 → 私密生活庭院',
    spatialDelight: '室内外视线与步行动线交织，餐厨贴院用餐，客厅大窗框取四季园景',
    precedents: ['Alvar Aalto · Villa Mairea', 'Valerio Olgiati · Villa Além', '参考图 3 · 围院混凝土宅'],
  },
};

export const validSpatialConceptIds: readonly SpatialConceptId[] = [
  'island-core',
  'axial-gallery',
  'z-meander',
  'service-poche',
  'light-slit',
  'courtyard-pavilion',
];

const conceptTextPatterns: readonly [SpatialConceptId, RegExp][] = [
  ['courtyard-pavilion', /围院|庭院|花园|院子|院落|中庭|露台|courtyard|garden|patio/i],
  ['island-core', /环形|环线|行动环线|活动环线|圆形线|圆环|闭环|洄游|环游|绕核|岛核|绕圈|跑一圈|居中核心|自由平面|绕着走|360|island[- ]?core|ring[- ]?loop|circular|loop|free[- ]?plan/i],
  ['z-meander', /z型|z形|z字|之字|曲折|蜿蜒|错位漫游|曲径|zigzag|z[- ]?shape|meander/i],
  ['light-slit', /光缝|采光缝|十字|天井|双翼|分寝|互不打扰|多代|长辈同住|三代|独立静翼|light[- ]?slit|split[- ]?wing/i],
  ['axial-gallery', /直线|直轴|一字轴|框景|轴线|画廊|仪式感|对景|玄关转折|移步换景|门廊|sightline|gallery|axial|linear|enfilade/i],
  ['service-poche', /折线|l型线|l形线|大通厅|大客厅|极简|厚墙|去走廊|满深|清爽|无柱|poche|open[- ]?hall|l[- ]?bend/i],
];

export function parseSpatialConceptHint(text: string): SpatialConceptId | undefined {
  const clean = text.replace(/(?:不要|不需要|无需|不想要|no |without )[^，,。;；\n]*/g, '');
  for (const [id, re] of conceptTextPatterns) {
    if (re.test(clean)) return id;
  }
  return undefined;
}

export function parseCirculationPatternHint(text: string): CirculationPatternId | undefined {
  const concept = parseSpatialConceptHint(text);
  return concept ? spatialConceptCatalog[concept].circulationPattern : undefined;
}

export function buildSpatialIntentFromConcept(
  primary: SpatialConceptId,
  alternates: readonly SpatialConceptId[],
  overrides?: Partial<Pick<SpatialIntent, 'arrivalExperience' | 'sightlineAxis' | 'spatialDelight' | 'circulationPattern'>>,
): SpatialIntent {
  const spec = spatialConceptCatalog[primary];
  const dedupedAlts = alternates.filter((id, i, arr) => id !== primary && arr.indexOf(id) === i);
  return {
    primaryConcept: primary,
    alternateConcepts: dedupedAlts,
    circulationPattern: overrides?.circulationPattern ?? spec.circulationPattern,
    arrivalExperience: overrides?.arrivalExperience?.trim() || spec.arrivalExperience,
    sightlineAxis: overrides?.sightlineAxis?.trim() || spec.sightlineAxis,
    spatialDelight: overrides?.spatialDelight?.trim() || spec.spatialDelight,
    preferredCoreStyle: spec.coreStyle,
    thresholdPrivacy: spec.thresholdPrivacy,
  };
}

/**
 * Layer 1 (Spatial Concept & Experiential Intent):
 * Resolves the user's experiential spatial concept + two contrasting architectural alternates
 * so every multi-candidate generation offers genuinely different spatial experiences.
 */
export function deriveSpatialIntent(
  p: ResidentialProgram,
  constraints: AxiomMatchPlan['constraints'],
): SpatialIntent {
  const courtyard = constraints.courtyard || p.planShape === 'l-shape' || p.planShape === 'u-shape';
  const strictRect = p.planShape === 'rectangular' || p.buildingType === 'apartment';
  const ratio = p.footprintM ? p.footprintM.widthM / p.footprintM.depthM : 1.15;
  const extremeLong = Math.max(ratio, 1 / ratio) > 1.75;

  const pool: SpatialConceptId[] = courtyard
    ? ['courtyard-pavilion', 'axial-gallery', 'island-core', 'z-meander', 'light-slit']
    : extremeLong
      ? ['service-poche', 'axial-gallery', 'island-core']
      : p.bedrooms >= 3 && (constraints.splitSuites || p.traits.includes('multi-generational'))
        ? ['light-slit', 'island-core', 'z-meander', 'axial-gallery', 'service-poche']
        : constraints.gallery || p.traits.includes('sightline-order')
          ? ['axial-gallery', 'z-meander', 'island-core', 'light-slit', 'service-poche']
          : constraints.hosting || p.traits.includes('frequent-hosting')
            ? ['island-core', 'z-meander', 'axial-gallery', 'service-poche', 'light-slit']
            : p.buildingType === 'detached' && p.areaM2 >= 95
              ? ['island-core', 'z-meander', 'axial-gallery', 'light-slit', 'service-poche']
              : ['service-poche', 'island-core', 'z-meander', 'axial-gallery', 'light-slit'];

  const requested = p.spatialIntent?.primaryConcept;
  const usableRequested =
    requested && !(strictRect && requested === 'courtyard-pavilion') ? requested : undefined;
  const primary = usableRequested ?? pool[0];
  const rawAlts = [
    ...(p.spatialIntent?.alternateConcepts ?? []),
    ...pool,
  ].filter((id) => !(strictRect && id === 'courtyard-pavilion') && id !== primary);

  return buildSpatialIntentFromConcept(primary, rawAlts.slice(0, 3), p.spatialIntent);
}

/**
 * Layer 2 (Reality / Behavioral & Physical Pre-Constraint Layer):
 * Computes concrete physical, ergonomic, acoustic, and circulation directives BEFORE
 * topology & grid generation so the real layer actively guides topology and solver axes.
 */
export function deriveRealLayerDirectives(
  p: ResidentialProgram,
  constraints: AxiomMatchPlan['constraints'],
  intent: SpatialIntent,
): RealLayerDirectives {
  const profile = constraints.accessible || p.traits.includes('multi-generational') || p.traits.includes('elderly-accessible')
    ? 'accessible_aging_in_place' : 'standard';
  const mode = realLayerConfig.modes[profile];
  const minKitchenAisleMm = Math.max(mode.kitchen.singleRowAisleClearMinMm, constraints.hosting ? 1050 : 0);
  const minLivingWidthMm = Math.max(mode.livingDining.livingMainFurnitureClearWidthMinMm, constraints.hosting ? 4000 : 0);
  const minDiningClearMm = constraints.hosting ? 3000 : 2650;
  const requireQuietBedroomFromStair = p.buildingType === 'detached' && !p.singleStorey;
  const requireStaggeredKitchenBath = constraints.kitchen !== 'open';
  const requireDirectCourtyardAccess = constraints.courtyard;
  const preferSingleDoorKitchen = constraints.kitchen === 'closed';
  const preferRingCirculation =
    !preferSingleDoorKitchen &&
    (intent.primaryConcept === 'island-core' || constraints.hosting || p.buildingType === 'detached');

  const guidanceNotes: string[] = [
    `操作台面与过道前置约束：厨房台面前净通道 ≥ ${minKitchenAisleMm} mm（避免仅靠事后告警）`,
    `起居主景家具前置约束：客餐厅核心净宽 ≥ ${(minLivingWidthMm / 1000).toFixed(2)} m，保证沙发—茶几—电视墙完整对位`,
  ];
  if (requireQuietBedroomFromStair) {
    guidanceNotes.push('声学隔离前置约束：楼梯间优先远离卧室床头墙（由衣帽间/卫浴/服务核缓冲）');
  }
  if (requireStaggeredKitchenBath) {
    guidanceNotes.push('厨卫门轴前置约束：厨房与客卫可共给排水墙但门位错开、互不对视');
  }
  if (intent.primaryConcept === 'island-core') {
    guidanceNotes.push('空间母题驱动拓扑：以居中服务岛核组织 360° 自由洄游环廊');
  } else if (intent.primaryConcept === 'axial-gallery') {
    guidanceNotes.push('空间母题驱动拓扑：一侧服务厚墙 + 中轴南北贯通框景通厅');
  } else if (intent.primaryConcept === 'light-slit') {
    guidanceNotes.push('空间母题驱动拓扑：东西双端见光采光缝 + 卧室分居对角零共墙');
  } else if (intent.primaryConcept === 'courtyard-pavilion') {
    guidanceNotes.push('空间母题驱动拓扑：区分客厅纯观景窗与餐厨直达庭院的生活门');
  }

  return {
    profile, ...mode.circulation, humanHalfWidthMm: mode.humanHalfWidthMm,
    bedSideClearMinMm: mode.bedrooms.bedSideClearMinMm, counterDepthMm: mode.kitchen.counterDepthMm,
    minKitchenAisleMm,
    minLivingWidthMm,
    minDiningClearMm,
    requireQuietBedroomFromStair,
    requireStaggeredKitchenBath,
    requireDirectCourtyardAccess,
    preferRingCirculation,
    preferSingleDoorKitchen,
    guidanceNotes,
  };
}
