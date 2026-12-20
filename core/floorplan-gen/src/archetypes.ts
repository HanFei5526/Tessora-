import type { ArchetypeRoom, GridTrack, PlanArchetype, Point, RoomRole } from '@tessora/contracts';

const labels: Record<string, [RoomRole, string]> = {
  L: ['living', '客餐厅'], M: ['dining', '餐厅'], H: ['hall', '玄关'],
  I: ['hall', '西前厅'], J: ['hall', '东前厅'],
  A: ['bedroom', '主卧'], B: ['bedroom', '次卧'], C: ['bedroom', '卧室三'],
  F: ['bedroom', '卧室四'], W: ['study', '工作室'],
  S: ['bathroom', '客卫'], D: ['bathroom', '主卫'], T: ['bathroom', '次卫'], K: ['kitchen', '厨房'],
};

// Draw from north to south. A dot has no owner, wall loop or tiling zone.
export function layout(map: string[]) {
  const cells = new Map<string, Point[]>();
  map.forEach((row, j) => [...row].forEach((key, x) => {
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key)!.push([x, map.length - 1 - j]);
  }));
  const voidCells = cells.get('.') ?? [];
  cells.delete('.');
  const rooms = Array.from(cells, ([id, cells]): ArchetypeRoom => ({
    id, cells, role: labels[id][0], name: labels[id][1],
  }));
  return { rooms, voidCells };
}

export const track = (preferredMm: number): GridTrack => ({
  preferredMm, minMm: 1700, maxMm: Math.round(preferredMm * 1.65),
});

function seed(
  id: string, name: string, rangeM2: PlanArchetype['rangeM2'], strategy: string, sources: string,
  map: string[], widths: number[], depths: number[], routes: string, affinity: PlanArchetype['affinity'],
): PlanArchetype {
  const kitchen = routes.split(' ').find((pair) => pair.endsWith('K'))![0];
  return {
    id, name, rangeM2, strategy, precedents: sources.split(' / '), affinity,
    buildingType: id.startsWith('apt-') ? 'apartment' : 'detached',
    moduleMm: 50, columns: widths.map(track), rows: depths.reverse().map(track),
    ...layout(map), partitions: [{ between: ['K', kitchen], removeFor: 'open-kitchen' }],
    openings: routes.split(' ').map((pair) => ({
      id: 'door-' + pair, between: [pair[0], pair[1] ?? null],
      anchor: pair[0] === 'H' ? 'center' : 'start',
    })),
  };
}

export const archetypes: readonly PlanArchetype[] = [
  seed('detached-l-courtyard', 'L 型围合庭院宅', [110, 180],
    '北翼收纳厨卫，西翼向南延伸，起居厅同时面向南侧和东南花园。', 'Aalto · Villa Mairea / Mies · Haus Lange',
    ['ADSHKB', 'ILLLLJ', 'CLLL..'], [3600, 1950, 2100, 2450, 3000, 3300], [3450, 2550, 4250],
    'H HL LI LJ LK LS IA AD JB IC', ['courtyard', 'heavy-cooking']),
  seed('detached-pavilion-core', '服务核自由亭台宅', [100, 170],
    '北侧服务盒与餐区相接，南向起居面沿檐廊连续展开。', 'Mies · Tugendhat / Gus Wüstemann / Kerez · One Wall',
    ['CADSHKB', 'IILLLLJ', 'LLLLLLL', '.......'], [2850, 3250, 1900, 1950, 2050, 2650, 3100], [3450, 1750, 3150, 1800],
    'H HL LI LJ LK LS IA AD JB IC', ['open-kitchen', 'frequent-hosting']),
  seed('detached-three-bar-slit', '三体块缝隙庭院宅', [120, 210],
    '西侧套房、中部餐厨与东侧弹性房分列，两条露天院缝将光线引入进深。', 'Harquitectes · House 1101 / 张雷 · 混凝土缝',
    ['ADSHKB', 'ILLLLJ', 'C.LL.F'], [3950, 2000, 2300, 2400, 2850, 3750], [3800, 2500, 4650],
    'H HL LI LJ LK LS IA AD JB IC JF', ['courtyard', 'work-from-home']),
  seed('detached-inward-atrium', '内向中庭环廊宅', [130, 240],
    '餐厅、西廊、南厅和东廊分别成环，四面向露天中庭借光。', 'Olgiati · Villa Além / Pezo · Solo House / 张永和 · 环宅',
    ['ADSHKTB', 'IIMMMJJ', 'CI...JF', 'CLLLLLF'], [3450, 1950, 2100, 2200, 2550, 1950, 3350], [3400, 1950, 3150, 3650],
    'H HM MI MJ IL JL MK MS IA AD JB BT IC JF', ['courtyard', 'sightline-order']),
  seed('detached-split-wings', '双翼分合居办宅', [130, 260],
    '北侧餐叙画廊连接两翼，家庭起居与长辈或工作空间隔院相望。', '张永和 · 二分宅 / Zumthor · Haldenstein',
    ['ADSHKTB', 'ILMMMJJ', 'LL...CC'], [4000, 2050, 2200, 2550, 3100, 2000, 3600], [3650, 2300, 4800],
    'H HM LI MJ ML MK MS IA AD JB BT JC', ['multi-generational', 'work-from-home', 'courtyard']),
  seed('detached-compact-rational', '紧凑理性独栋', [85, 135],
    '中央起居厅直接分配交通，北侧弹性开间可独立办公。', 'AMUNT · JustK / Märkli / Summacumfemmer · San Riemo / DIN 18040',
    ['ADSHKC', 'ILLLLL', 'BBLLLL'], [3100, 1900, 1900, 2000, 2450, 3000], [3100, 1850, 3350],
    'H HL LI LK LS IA AD IB LC', ['elderly-accessible', 'work-from-home']),
  seed('apt-compact-through', '紧凑高效通透宅', [55, 85],
    '以南厅组织日常活动，卧室贴外墙，缩短到厨房的路径。', 'Existenzminimum / Mies · Weissenhof',
    ['AHSK', 'ILLL', 'BLLL'], [3250, 1800, 1850, 2400], [3100, 1750, 3300],
    'H HL LI LK LS IA IB', ['open-kitchen']),
  seed('apt-zoned-through', '动静分区贯通宅', [85, 118],
    '南北贯通餐厨，两端微前厅缓冲卧室，北侧湿区并排。', '三开间通透住宅 / Lütjens Padmanabhan',
    ['ADSHKB', 'ILLLLJ', 'CCLLLL'], [3200, 1900, 1900, 1950, 2500, 3100], [3100, 1750, 3550],
    'H HL LI LJ LK LS IA AD JB IC', ['heavy-cooking', 'sightline-order']),
  seed('apt-wide-social', '宽幅横厅洄游宅', [95, 135],
    '东西卧室错开，餐厅与南侧横厅经西前厅形成洄游。', 'Wohnhalle / 青山周平 · 盒子洄游 / MAIO · 110 Rooms',
    ['ADSHKC', 'IMMMMJ', 'LLLLBB'], [3300, 1900, 1950, 2050, 2700, 3100], [3300, 1950, 3850],
    'H HM MI MJ ML IL MK MS IA AD JB JC', ['frequent-hosting', 'open-kitchen']),
  seed('apt-dual-suite-grand', '双套房大平层', [125, 165],
    '双套房分居东西两端，中央独立明客卫服务访客。', 'Kalkbreite · Cluster / R50 / San Riemo',
    ['ADSHKTB', 'ILLLLLJ', 'CCLLLFF'], [3300, 1900, 1950, 2100, 2600, 1900, 3300], [3350, 1850, 3850],
    'H HL LI LJ LK LS IA AD JB BT IC JF', ['multi-generational', 'frequent-hosting']),
];
