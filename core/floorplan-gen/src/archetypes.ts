import type { PlanArchetype } from '@tessora/contracts';

import { sizeWings } from './solver';
import { matchDesignAxioms } from './design-knowledge';
import { decomposeResidentialProgram } from './program-parser';

function seed(
  id: string,
  name: string,
  rangeM2: PlanArchetype['rangeM2'],
  bedroomRange: PlanArchetype['bedroomRange'],
  bathroomRange: PlanArchetype['bathroomRange'],
  strategy: string,
  affinity: PlanArchetype['affinity'],
  precedents: string[],
): PlanArchetype {
  const base: PlanArchetype = {
    id,
    name,
    rangeM2,
    bedroomRange,
    bathroomRange,
    strategy,
    affinity,
    precedents,
    buildingType: id.startsWith('apt-') ? 'apartment' : 'detached',
    moduleMm: 50,
    gardens: [],
    rooms: [],
    openings: [],
    partitions: [{ between: ['K', 'L'], removeFor: 'open-kitchen' }],
  };
  // Keep the catalogue useful to read-only consumers before synthesis.
  const sample = decomposeResidentialProgram({
    buildingType: base.buildingType,
    bedrooms: bedroomRange[0],
    bathrooms: bathroomRange[0],
    areaM2: Math.round((rangeM2[0] + rangeM2[1]) / 2),
    traits: [],
  });
  return sizeWings(base, matchDesignAxioms(sample), 1).archetype;
}

export const archetypes: readonly PlanArchetype[] = [
  seed(
    'detached-l-garden',
    'L 型南向花园独栋',
    [115, 210],
    [3, 4],
    [2, 3],
    '门厅、客餐厅与东西开放走廊段无墙连通面向东南大花园，使用区与交通区清晰分离，主卧套间内置衣帽间与主卫。',
    ['courtyard', 'frequent-hosting', 'heavy-cooking'],
    ['Aalto · Villa Mairea', 'Mies · Haus Lange'],
  ),
  seed(
    'detached-u-courtyard',
    'U 型双翼围院独栋',
    [125, 240],
    [3, 4],
    [2, 3],
    '门厅、客餐厅与双翼开放走廊段无墙连通面向南向中庭，私密卧室与客卫退入走廊段，零隔墙截断且零私门扰厅。',
    ['courtyard', 'multi-generational', 'work-from-home'],
    ['张永和 · 二分宅', 'Zumthor · Haldenstein'],
  ),
  seed(
    'detached-compact-villa',
    '规整矩形舒居独栋',
    [85, 145],
    [2, 3],
    [1, 2],
    '100% 齐平矩形外轮廓，门厅、客餐厅与开放走廊段无墙衔接，服务核收拢北侧，主卧套间内置衣帽间/主卫。',
    ['elderly-accessible', 'work-from-home'],
    ['Peter Märkli · Trübbach', 'AMUNT · JustK'],
  ),
  seed(
    'apt-balanced-through',
    '规整矩形南北通透公寓',
    [82, 145],
    [2, 3],
    [1, 2],
    '100% 齐平矩形南北通透，门厅、客餐厅与开放走廊段无墙连通，卧室与客卫退入走廊段，衣帽间/主卫面向主卧。',
    ['heavy-cooking', 'sightline-order'],
    ['Summacumfemmer · San Riemo', 'MAIO · 110 Rooms'],
  ),
  seed(
    'apt-compact-home',
    '规整矩形紧凑通透公寓',
    [50, 85],
    [1, 2],
    [1, 1],
    '100% 齐平矩形紧凑布局，门厅、客餐厅与西侧开放走廊段无墙衔接，服务核与静区卧室清晰分流。',
    ['open-kitchen'],
    ['Existenzminimum', 'MAIO · 110 Rooms'],
  ),
];
