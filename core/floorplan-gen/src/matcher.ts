import type { ArchetypeOpening, AxiomMatchPlan, PlanArchetype, ResidentialProgram } from '@tessora/contracts';
import { archetypes, layout, track } from './archetypes';
import { checkProgramFeasibility } from './feasibility';
import { matchDesignAxioms } from './design-knowledge';
import { decomposeResidentialProgram } from './program-parser';

export function rankSeeds({ program: p, constraints: c }: AxiomMatchPlan) {
  if (!checkProgramFeasibility(p).feasible) return [];
  const score = (a: PlanArchetype) => a.affinity.filter((t) => p.traits.includes(t)).length
    + (c.splitSuites && a.openings.some((o) => o.id === 'door-BT') ? 3 : 0)
    + (c.splitSuites && a.id.endsWith('split-wings') ? 1 : 0)
    + (c.gallery && a.id.endsWith('atrium') ? 2 : 0);
  return archetypes.filter((a) => a.buildingType === p.buildingType &&
    (a.id !== 'apt-compact-through' || p.bedrooms <= 2) &&
    (a.rangeM2[0] <= p.areaM2 || a.id === 'apt-compact-through') && a.rangeM2[1] >= p.areaM2 &&
    (!c.courtyard || a.affinity.includes('courtyard'))).sort((a, b) => score(b) - score(a));
}

export function matchArchetypes(p: ResidentialProgram) {
  return rankSeeds(matchDesignAxioms(decomposeResidentialProgram(p))).slice(0, 3);
}

export function adaptArchetype(seed: PlanArchetype, { program: p, constraints: c }: AxiomMatchPlan) {
  const changes: string[] = [];
  const map = seed.rows.map(() => seed.columns.map(() => '.'));
  for (const r of seed.rooms) for (const [x, y] of r.cells) map[map.length - 1 - y][x] = r.id;
  const columns = [...seed.columns];
  const rows = [...seed.rows];
  let pairs = seed.openings.map((o) => o.between.join(''));
  const north = map[0];
  const compact = seed.id === 'apt-compact-through';
  const needed = p.bedrooms + Number(c.study);
  // Remove unused bays before sizing. A one-bedroom flat can lose the whole lobby strip.
  if (compact && needed === 1) {
    map.splice(1, 1);
    rows.splice(1, 1);
    map[1].fill('L');
    pairs = ['H', 'HL', 'LK', 'LS', 'LA'];
    changes.push('合并南厅和前厅，取消次卧隔墙');
  }
  const box = seed.id === 'detached-compact-rational';
  const northStudio = box && c.study && p.bedrooms <= 2;
  if (box && !northStudio && (needed < 3 || (needed === 3 && p.areaM2 < 95))) {
    map.forEach((row) => row.pop());
    columns.pop();
    pairs = pairs.filter((v) => v !== 'LC');
    changes.push('收回北侧弹性开间');
  }
  if (northStudio && p.areaM2 < 95 && p.bathrooms === 1) {
    map.forEach((row) => row.splice(1, 1));
    columns.splice(1, 1);
    pairs = pairs.filter((v) => v !== 'AD');
    changes.push('收回家政开间，为北向工作室保留采光面');
  }
  function insert(index: number, keys: string[], width: number) {
    columns.splice(index, 0, track(width));
    map.forEach((row, y) => row.splice(index, 0, keys[y]));
  }
  if (compact && p.bathrooms >= 2) {
    insert(1, map.map((row, j) => j ? row[1] : 'D'), 1950);
    pairs.push('AD');
  }
  if (p.bathrooms === 3 && !north.includes('T')) {
    const suite = north.includes('B');
    const i = suite ? north.indexOf('B') : north.indexOf('S');
    insert(i, map.map((row, j) => j ? row[i] : 'T'), 1950);
    pairs.push((suite ? 'B' : map[1][i]) + 'T');
    changes.push('增设第三卫浴开间');
  }
  // Divide the end of a wide south room before adding another structural bay.
  if ((box || compact || seed.id === 'apt-zoned-through') && map.length === 3) {
    const key = ['C', 'F', 'W'].slice(0, needed - 2).find((k) => !map.some((row) => row.includes(k)));
    if (key && needed > 2 && map[2].at(-1) === 'L') {
      const i = columns.length - 1;
      map[2][i] = key;
      if (box && c.study && north[i] === 'C') {
        north[i] = key;
        map[2][i] = 'C';
      }
      pairs.push(map[1][i] + key);
      changes.push('分隔南厅端部，增加独立临窗房间');
    }
  }
  if (seed.id === 'detached-inward-atrium' && needed === 5) {
    // Split the east room along the courtyard return, with a door off
    // each side of the gallery. The courtyard perimeter stays unchanged.
    map[3][6] = 'W';
    pairs.push('LW');
    changes.push('沿东廊转角分隔南向工作室');
  }
  if (seed.id === 'detached-split-wings' && needed >= 4) {
    map[2][6] = 'F';
    pairs.push('JF');
    changes.push('将东翼分为两个独立临院开间');
  }
  // Grow a daylit bay and carry its access space to the new edge. The south
  // wing stops at the original line where it borders a garden.
  for (const key of ['B', 'C', 'F', 'W'].slice(0, needed - 1)) {
    if (map.some((row) => row.includes(key))) continue;
    const link = map[1].at(-1)!;
    insert(columns.length, map.map((row, j) => j ? row.at(-1)! : key), 3050);
    pairs.push(link + key);
    changes.push('扩展北侧独立采光开间');
  }
  const kitchen = seed.partitions[0].between[1];
  if (c.kitchen === 'open') {
    north[north.indexOf('K')] = kitchen;
    pairs = pairs.filter((v) => !v.endsWith('K'));
    changes.push('拆除餐厨隔墙，共用用餐和备餐空间');
  } else changes.push(c.kitchen === 'closed' ? '保留封闭中厨并优先分配开间' : '保留独立厨房');
  const slots = ['A', 'B', 'C', 'F', 'W'];
  const office = northStudio ? 'C' : c.study ? slots[p.bedrooms] : undefined;
  const shape = layout(map.map((r) => r.join('')));
  const rooms = shape.rooms.map((r) => {
    if (r.id === kitchen && c.kitchen === 'open') return { ...r, name: r.id === 'M' ? '餐厨厅' : '客餐厨' };
    if (r.id === 'L' && kitchen === 'M') return { ...r, name: '起居厅' };
    if (r.id === 'D' || r.id === 'T') {
      const owner = r.id === 'D' ? 'A' : 'B';
      const active = p.bathrooms >= (r.id === 'D' ? 2 : 3);
      const suite = active && pairs.includes(owner + r.id) && (owner === 'A' || p.bedrooms >= 2);
      if (suite) {
        changes.push((owner === 'A' ? '主卧' : '次卧') + '独享套卫');
        return r;
      }
      const from = map[1][north.indexOf(r.id)];
      pairs = pairs.map((v) => v.endsWith(r.id) ? from + r.id : v);
      changes.push(r.name + (active ? '改为公卫' : '改为家政储藏空间'));
      return active ? { ...r, name: '公卫' } : { ...r, role: 'utility' as const, name: r.id === 'D' ? '家政间' : '储藏间' };
    }
    if (r.id === office) {
      changes.push('弹性房改为独立临窗工作室');
      return { ...r, role: 'study' as const, name: '工作室' };
    }
    if (slots.indexOf(r.id) >= p.bedrooms) {
      const name = r.id === 'F' ? '琴房' : r.id === 'C' && p.bedrooms === 1 ? '阅读室' : '书房';
      changes.push('将' + r.name + '调整为' + name);
      return { ...r, role: 'study' as const, name };
    }
    if (r.id === 'B' && c.splitSuites) return { ...r, name: '长辈房' };
    return r;
  });
  const openings = pairs.map((pair): ArchetypeOpening => ({
    id: 'door-' + pair, between: [pair[0], pair[1] ?? null],
    anchor: pair === 'H' || (pair[0] === 'H' && c.gallery) ? 'center' : 'start',
    ...(c.gallery && pair[0] === 'H' && { alignAxisId: 'gallery' }),
  }));
  if (c.gallery) changes.push('玄关内外门共轴');
  if (c.hosting) changes.push('增加起居进深权重');
  return { archetype: { ...seed, rooms, openings, columns, rows, voidCells: shape.voidCells }, changes };
}
