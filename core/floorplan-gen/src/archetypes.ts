import type { ArchetypeRoom, GridTrack, PlanArchetype, Point, RoomRole } from '@tessora/contracts';

const labels: Record<string, [RoomRole, string]> = {
  L: ['living', '客餐厅'],
  H: ['hall', '玄关'],
  I: ['hall', '过厅'],
  M: ['dining', '餐厅'],
  A: ['bedroom', '主卧'],
  B: ['bedroom', '次卧'],
  C: ['bedroom', '弹性卧室'],
  S: ['bathroom', '卫生间'],
  D: ['bathroom', '次卫'],
  K: ['kitchen', '厨房'],
};

// Each letter occupies a cell. Repeated letters share a perimeter, never a seam.
// Edges are explicit circulation requirements, not inferred from proximity.
function seed(
  id: string,
  name: string,
  rangeM2: PlanArchetype['rangeM2'],
  moduleMm: PlanArchetype['moduleMm'],
  widths: number[],
  depths: number[],
  map: string[],
  doors: string,
  kitchenNeighbour: string,
  affinity: PlanArchetype['affinity'],
): PlanArchetype {
  const cells = new Map<string, Point[]>();
  map.forEach((row, y) =>
    [...row].forEach((key, x) => {
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key)!.push([x, y]);
    }),
  );
  const rooms = Array.from(
    cells,
    ([id, cells]): ArchetypeRoom => ({
      id,
      cells,
      role: labels[id][0],
      name: labels[id][1],
    }),
  );
  const track = (preferredMm: number): GridTrack => ({
    preferredMm,
    minMm: Math.max(1500, preferredMm * 0.68),
    maxMm: preferredMm * 1.45,
  });
  return {
    id,
    name,
    family: id.slice(0, 2).toUpperCase() as PlanArchetype['family'],
    rangeM2,
    moduleMm,
    columns: widths.map(track),
    rows: depths.map(track),
    rooms,
    affinity,
    partitions: [{ between: ['K', kitchenNeighbour], removeFor: 'open-kitchen' }],
    openings: doors.split(' ').map((token) => {
      const [pair, alignAxisId] = token.split(':');
      return { id: 'door-' + pair, between: [pair[0], pair[1] || null], alignAxisId };
    }),
  };
}

export const archetypes: readonly PlanArchetype[] = [
  seed(
    'cn-vertical-3bay',
    '南北通透三开间',
    [85, 110],
    50,
    [3450, 2100, 1750, 1850, 1750],
    [4350, 1700, 3150],
    ['ALLBB', 'HLLLI', 'CKKSD'],
    'H HL HA HC LK LS LI IB ID',
    'L',
    ['heavy-cooking'],
  ),
  seed(
    'cn-ldk-wide',
    '横厅 LDK 洄游',
    [95, 125],
    50,
    [3100, 2850, 1700, 1700, 1800, 1750],
    [3550, 1750, 3100],
    ['LLLLAA', 'HHMIII', 'CBKKSD'],
    'H HL HM LM MI IL IA HC HB MK IS ID',
    'M',
    ['open-kitchen', 'frequent-hosting'],
  ),
  seed(
    'ch-wohnhalle-switch',
    '中心起居厅 · 双门弹性房',
    [85, 115],
    100,
    [3200, 2950, 1900, 1800, 3100],
    [3650, 2800, 2650],
    ['ACLLB', 'LLLLL', 'HLSDK'],
    'H HL LA LC AC LB LK LS LD',
    'L',
    ['work-from-home', 'frequent-hosting'],
  ),
  seed(
    'ch-durchwohnen-enfilade',
    '贯通厅 · 共轴套间',
    [90, 120],
    50,
    [3100, 2000, 3100, 1800, 1750],
    [3850, 1800, 3200],
    ['ALLBB', 'HHLII', 'CKLSD'],
    'H:entry HL:entry LI:entry AL:south LB:south HA:west HC:west HK LK IS ID:east IB:east',
    'L',
    ['open-kitchen'],
  ),
  seed(
    'de-bauhaus-grid',
    '包豪斯 · 300 mm 模数',
    [80, 105],
    300,
    [3300, 2100, 2100, 1800, 1800],
    [4500, 1500, 3300],
    ['ALLBB', 'HIIII', 'CKKSD'],
    'H HA HC HI IL:meal IK:meal IB IS ID',
    'L',
    ['heavy-cooking'],
  ),
  seed(
    'de-din-work-live',
    '居办一体 · 宽净空',
    [85, 115],
    100,
    [3300, 1900, 1800, 1800, 1700],
    [3800, 2100, 3400],
    ['CLLAA', 'HHHHH', 'BKKSD'],
    'H HC HL HA HB HK HS HD',
    'H',
    ['elderly-accessible', 'work-from-home'],
  ),
];
