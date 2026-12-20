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
    '标准 6 角齐平 L 型独栋自建房（零零碎凹凸），内置北向双跑楼梯间、整体纯矩形主卧套间与双口厨房 360° 环形洄游。',
    ['courtyard', 'frequent-hosting', 'heavy-cooking'],
    ['Aalto · Villa Mairea', 'Mies · Haus Lange'],
  ),
  seed(
    'detached-u-courtyard',
    'U 型双翼围院独栋',
    [125, 240],
    [3, 4],
    [2, 3],
    '齐平 U 型围院独栋自建房（零零碎凹凸），内置北向双跑楼梯间、整体纯矩形主卧套间与双口厨房环形洄游。',
    ['courtyard', 'multi-generational', 'work-from-home'],
    ['张永和 · 二分宅', 'Zumthor · Haldenstein'],
  ),
  seed(
    'detached-compact-villa',
    '规整矩形舒居独栋',
    [85, 145],
    [2, 3],
    [1, 2],
    '100% 齐平 4 角矩形独栋自建房，内置双跑楼梯间、整体纯矩形主卧套间、中轴集中服务核与东侧纯矩形客餐厅。',
    ['elderly-accessible', 'work-from-home'],
    ['Peter Märkli · Trübbach', 'AMUNT · JustK'],
  ),
  seed(
    'apt-balanced-through',
    '规整矩形南北通透公寓',
    [82, 145],
    [2, 3],
    [1, 2],
    '100% 齐平矩形三带南北通透：中轴整合厨卫衣帽间矩形服务核，东侧纯矩形客餐厅贯通框景，双口厨房形成 360° 环形洄游。',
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
