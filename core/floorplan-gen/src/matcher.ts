import type { ArchetypeOpening, PlanArchetype, ResidentialProgram } from '@tessora/contracts';
import { archetypes } from './archetypes';
import { checkProgramFeasibility } from './feasibility';

export function matchArchetypes(p: ResidentialProgram) {
  if (!checkProgramFeasibility(p).feasible) return [];
  const score = (a: PlanArchetype) => a.affinity.filter((t) => p.traits.includes(t)).length;
  const ranked = archetypes
    .filter((a) => (!p.family || p.family === a.family) && a.rangeM2[0] <= p.areaM2 && a.rangeM2[1] >= p.areaM2)
    .sort((a, b) => score(b) - score(a));
  const diverse = ranked.filter((a, i) => ranked.findIndex((b) => b.family === a.family) === i);
  return [...diverse, ...ranked.filter((a) => !diverse.includes(a))].slice(0, 3);
}

export function adaptArchetype(seed: PlanArchetype, p: ResidentialProgram) {
  const changes: string[] = [];
  const work = p.traits.includes('work-from-home');
  let rooms = seed.rooms.map((r) => {
    if (r.id === 'C' && p.bedrooms < 3)
      return { ...r, role: 'study' as const, name: work ? '居家办公室' : '多功能书房' };
    if (r.id === 'C' && work) return { ...r, name: '卧室兼书房' };
    if (r.id === 'B' && p.bedrooms === 1) return { ...r, role: 'utility' as const, name: '家事间' };
    if (r.id === 'D' && p.bathrooms === 1) return { ...r, role: 'utility' as const, name: '洗衣间' };
    if (r.id === 'L' && seed.id === 'cn-ldk-wide') return { ...r, name: '横厅' };
    return r;
  });
  for (const r of rooms) if (r.name !== seed.rooms.find((v) => v.id === r.id)?.name) changes.push(r.name);
  let openings = seed.openings;
  for (const {
    between: [from, to],
    removeFor,
  } of seed.partitions) {
    if (!p.traits.includes(removeFor)) continue;
    const kitchen = rooms.find((r) => r.id === from)!;
    // In the Bauhaus plan the dining bay crosses the central circulation strip.
    // Open both partitions there, retaining the straight route H ? L ? I.
    if (seed.id === 'de-bauhaus-grid') {
      const strip = rooms.find((r) => r.id === 'I')!.cells;
      const dining = strip.filter(([x]) => kitchen.cells.some(([kx]) => x === kx));
      rooms = rooms.map((r) => {
        if (r.id === 'I') return { ...r, cells: strip.filter((c) => !dining.includes(c)) };
        if (r.id === 'L') return { ...r, cells: [...r.cells, ...dining] };
        return r;
      });
      openings = openings.flatMap((o): ArchetypeOpening[] => {
        if (o.id === 'door-IK') return [];
        if (o.id === 'door-HI') return [{ id: 'door-HL', between: ['H', 'L'] }];
        return [{ ...o, alignAxisId: undefined }];
      });
    }
    rooms = rooms
      .filter((r) => r.id !== from)
      .map((r) =>
        r.id !== to
          ? r
          : {
              ...r,
              name: r.name + '兼开放厨房',
              role: r.role === 'hall' ? ('kitchen' as const) : r.role,
              cells: [...r.cells, ...kitchen.cells],
            },
      );
    const keys = new Set<string>();
    openings = openings.flatMap((o) => {
      const [a, b] = o.between;
      const pair = [a === from ? to : a, b === from ? to : b] as const;
      const key = [...pair].sort().join('-');
      if (pair[0] === pair[1] || keys.has(key)) return [];
      keys.add(key);
      return [{ ...o, between: pair }];
    });
    changes.push('移除厨房与' + seed.rooms.find((r) => r.id === to)!.name + '间隔墙');
  }
  if (p.traits.includes('heavy-cooking')) changes.push('保留封闭厨房，优先分配厨房宽度');
  if (p.traits.includes('frequent-hosting')) changes.push('优先分配起居区进深');
  if (p.traits.includes('elderly-accessible') || seed.id === 'de-din-work-live')
    changes.push('加宽门洞，预留 1.5 m 回转节点');
  return { archetype: { ...seed, rooms, openings }, changes };
}
