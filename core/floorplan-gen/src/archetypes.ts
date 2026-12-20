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
    '门厅与客餐厅一体敞开靠家具分区，东西双翼独立走廊以无门哑口分流卧卫，南东双面观东南大花园。',
    ['courtyard', 'frequent-hosting', 'heavy-cooking'],
    ['Aalto · Villa Mairea', 'Mies · Haus Lange'],
  ),
  seed(
    'detached-u-courtyard',
    'U 型双翼围院独栋',
    [125, 240],
    [3, 4],
    [2, 3],
    '门厅与客餐厅一体敞开面向南向中庭，东西双翼独立走廊分流主卧与长辈静区，零私密门干扰公区。',
    ['courtyard', 'multi-generational', 'work-from-home'],
    ['张永和 · 二分宅', 'Zumthor · Haldenstein'],
  ),
  seed(
    'detached-compact-villa',
    '紧凑舒居方正独栋',
    [85, 145],
    [2, 3],
    [1, 2],
    '南向门厅与客餐厅敞开连通靠家具分区，独立走廊清晰隔离卧室、客卫与北向静室。',
    ['elderly-accessible', 'work-from-home'],
    ['AMUNT · JustK'],
  ),
  seed(
    'apt-balanced-through',
    '动静分区南北通透公寓',
    [82, 145],
    [2, 3],
    [1, 2],
    '三开间朝南配独立走廊，边厅门厅与客餐厅一体南北通透，全部卧卫经走廊进出且分户墙不开窗。',
    ['heavy-cooking', 'sightline-order'],
    ['三开间通透住宅'],
  ),
  seed(
    'apt-compact-home',
    '紧凑高效通透公寓',
    [50, 85],
    [1, 2],
    [1, 1],
    '东侧门厅与客餐厅一体敞开南北通透，西侧独立走廊隔离卧室与客卫，餐客区零私密门穿行。',
    ['open-kitchen'],
    ['Existenzminimum'],
  ),
];
