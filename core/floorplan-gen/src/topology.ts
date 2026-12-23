import type {
  AxiomMatchPlan, FloorPlanProposal, RealLayerDirectives, ResidentialProgram, SpatialIntent, SpatialTopologyGraph, TopologyAuditReport, TopologyEdge,
} from '@tessora/contracts';
import { pointInPolygon, polygonArea } from '@tessora/spatial';
import { onCorridorBoundary } from './compiler';
import { makeTopology, topologyNode, validTopologyShape } from './topology-runtime.mjs';

export { validFacade, validTopologyShape } from './topology-runtime.mjs';

export function synthesizeProgramTopology(
  p: ResidentialProgram,
  constraints?: AxiomMatchPlan['constraints'],
  intent?: SpatialIntent,
  directives?: RealLayerDirectives,
): SpatialTopologyGraph {
  const ids = ['L', 'G', 'S', 'A', 'R', ...['B', 'C', 'F'].slice(0, p.bedrooms - 1)];
  if (p.bathrooms >= 2) ids.push('D');
  if (p.bathrooms === 3) ids.push('T');
  if (p.buildingType === 'detached' && !p.singleStorey) ids.push('ST');
  if (constraints?.study ?? p.traits.includes('work-from-home')) ids.push('W');
  if ((constraints ? constraints.kitchen !== 'open' : !p.traits.includes('open-kitchen'))) ids.push('K');
  const b = p.designReasoning?.roomBudgetsM2;
  const shape = p.planShape ?? (p.preferredStrategy === 'detached-u-courtyard' ? 'u-shape'
    : p.traits.includes('courtyard') || p.preferredStrategy === 'detached-l-garden' ? 'l-shape' : 'rectangular');
  const narrowSouth = p.buildingType === 'detached'
    && p.entryFacade === 'south'
    && !!p.footprintM
    && p.footprintM.widthM / p.footprintM.depthM < 0.8;
  // Layer 1 + Layer 2 pre-guidance: real-layer directives & spatial intent shape topology flags BEFORE geometry!
  const loopFlag = directives?.preferSingleDoorKitchen ? '' : 'return';
  const conceptFlags = [
    narrowSouth || intent?.thresholdPrivacy === 'buffered-turn' ? 'vestibule' : '',
    loopFlag,
    intent?.primaryConcept === 'island-core' ? 'podloop' : '',
  ].filter(Boolean).join(' ');
  const graph = makeTopology(p.entryFacade ?? (p.singleStorey && p.footprintM && p.footprintM.depthM > p.footprintM.widthM * 1.6 ? 'south' : 'north'), shape, ids, conceptFlags || 'return', {
    A: b?.master, B: b?.secondaryBedroom, C: b?.secondaryBedroom, F: b?.secondaryBedroom,
    S: b?.bathroom, D: b?.bathroom, T: b?.bathroom, W: b?.study, K: b?.kitchen,
    L: (b?.living ?? p.areaM2 * 0.23) + (b?.dining ?? p.areaM2 * 0.1),
  });
  if (!narrowSouth) return graph;
  return {
    ...graph,
    nodes: graph.nodes.map((n) =>
      n.id === 'A' ? { ...n, preferredFacades: ['north', 'west'] as const }
        : n.id === 'L' ? { ...n, preferredFacades: ['south'] as const }
          : n,
    ),
  };
}

export function validateTopologyGraph(g: SpatialTopologyGraph, p: ResidentialProgram): TopologyAuditReport {
  const issues: TopologyAuditReport['issues'][number][] = [];
  const fail = (code: string, message: string, ...nodeIds: string[]) => issues.push({ code, message, nodeIds });
  if (!validTopologyShape(g)) return {
    ok: false, issues: [{ code: 'schema', message: '拓扑字段、枚举、规模或自环不合法' }],
    metrics: { ringLoopCount: 0, privateBuffered: false, masterSuiteEnclosed: false, serviceCoreConsolidated: false, stairPresent: false }
  };
  const nodes = new Map(g.nodes.map(n => [n.id, n]));
  const links = new Map(g.nodes.map(n => [n.id, new Set<string>()]));
  if (nodes.size !== g.nodes.length) fail('duplicate-node', '节点编号重复');
  if ((p.planShape && p.planShape !== g.envelope) || (p.buildingType === 'apartment' && g.envelope !== 'rectangular')
    || (p.traits.includes('courtyard') && g.envelope === 'rectangular')) fail('shape', '轮廓与需求不符');
  const entries = g.edges.filter(e => e.kind === 'entry');
  const entry = entries[0];
  if (entries.length !== 1 || entry.to !== 'exterior' || entry.facade !== g.entryFacade
    || (p.entryFacade && g.entryFacade !== p.entryFacade) || !['living', 'hall', 'dining'].includes(nodes.get(entry.from)?.role ?? ''))
    fail('entry', '须有唯一且朝向一致的入口');
  for (const { from, to, kind } of g.edges) {
    if (kind === 'entry') continue;
    if (!nodes.has(from) || !nodes.has(to)) { fail('endpoint', '连接端点不存在', from, to); continue; }
    if (links.get(from)!.has(to)) fail('duplicate-edge', '重复连接', from, to);
    links.get(from)!.add(to);
    links.get(to)!.add(from);
  }
  const reached = new Set(entry ? [entry.from] : []);
  for (const id of reached) for (const to of links.get(id) ?? []) reached.add(to);
  const roleCount = (role: string) => g.nodes.filter(n => n.role === role).length;
  if (roleCount('bedroom') !== p.bedrooms || roleCount('bathroom') !== p.bathrooms || roleCount('living') !== 1)
    fail('program', '起居、卧室或卫浴数量与需求不符');
  if (p.traits.includes('work-from-home') && !roleCount('study')) fail('study', '缺少独立工作室');
  const stairPresent = roleCount('stair') > 0;
  if (p.singleStorey && stairPresent) fail('stair','单层需求不设楼梯');
  if (p.buildingType === 'detached' && !p.singleStorey && !stairPresent) fail('stair', '独栋缺少楼梯间');
  const open = p.traits.includes('open-kitchen');
  if (roleCount('kitchen') !== (open ? 0 : 1) || (open && nodes.has('K'))) fail('kitchen', '厨房类型与需求不符');
  let privateBuffered = true, masterSuiteEnclosed = true;
  const suite = new Set(g.nodes.filter(n => ['A', 'R', 'D'].includes(n.id) || n.group === 'master-suite').map(n => n.id));
  const reserved: Record<string, string[]> = { A: ['bedroom'], S: ['bathroom'], R: ['utility'], D: ['bathroom', 'utility'], K: ['kitchen'], ST: ['stair'], L: ['living'] };
  for (const n of g.nodes) {
    if (Object.hasOwn(reserved, n.id) && !reserved[n.id].includes(n.role)) fail('role', '保留房间编号与用途不符', n.id);
    const adjacent = [...links.get(n.id)!].map(id => nodes.get(id)!);
    if (!reached.has(n.id) || !adjacent.length) fail('isolated', '房间无法从入口到达', n.id);
    const buffer = adjacent.filter(v => v.role === 'hall' && v.zone === 'circulation');
    const publicDoor = adjacent.some(v => v.role === 'living' || v.role === 'dining' || v.zone === 'public');
    if (['bedroom', 'study', 'bathroom'].includes(n.role) && publicDoor) privateBuffered = false;
    if (n.role === 'bedroom' || n.role === 'study') {
      const vestibule = adjacent.filter(v => v.role === 'utility' && suite.has(v.id) && suite.has(n.id)
        && [...links.get(v.id)!].some(id => nodes.get(id)?.role === 'hall'));
      if (buffer.length + vestibule.length !== 1 || adjacent.some(v => ['bedroom', 'study', 'kitchen', 'stair'].includes(v.role)))
        privateBuffered = false;
    }
    if ((n.id === 'S' || (n.role === 'bathroom' && n.group === 'service-core')) && !buffer.length) privateBuffered = false;
    if (suite.has(n.id) && (n.role === 'utility' || n.role === 'bathroom')) {
      const internal = adjacent.some(v => suite.has(v.id) &&
        (v.role === 'bedroom' || (n.role === 'bathroom' && v.role === 'utility')));
      const exposed = adjacent.some(v => !suite.has(v.id) && !(n.role === 'utility' && v.role === 'hall'));
      if (publicDoor || !internal || exposed || (n.role === 'bathroom' && adjacent.length !== 1))
        masterSuiteEnclosed = false;
    }
    if (n.role === 'kitchen' && !adjacent.some(v => ['living', 'dining'].includes(v.role))) fail('kitchen-link', '厨房未连接餐区', n.id);

  }
  if (!privateBuffered) fail('privacy', '卧室与客卫须经走廊缓冲');
  if (!masterSuiteEnclosed) fail('suite', '套内卫浴与衣帽间不得向公区开门');
  // Cyclomatic number counts independent returns, including cycles without annotations.
  const ringLoopCount = Math.max(0, g.edges.filter(e => e.kind !== 'entry').length - nodes.size + 1);
  for (const loop of g.circulationLoops ?? []) {
    const path = loop[0] === loop.at(-1) ? loop.slice(0, -1) : loop;
    if (path.length < 3 || new Set(path).size !== path.length
      || !path.every((id, i) => links.get(id)?.has(path[(i + 1) % path.length]))) fail('loop', '环路没有闭合', ...loop);
  }
  // Core agents must share access to the same open hall network without crossing a private room.
  const publicNetwork = new Set(g.nodes.filter(n => n.role === 'living').map(n => n.id));
  for (const id of publicNetwork) for (const neighbor of links.get(id) ?? [])
    if (['hall', 'dining'].includes(nodes.get(neighbor)!.role)) publicNetwork.add(neighbor);
  const serviceCoreConsolidated = g.nodes.filter(n => n.group === 'service-core')
    .every(n => [...links.get(n.id)!].some(v => publicNetwork.has(v)));
  // Topological invariants learned from the 15 architectural reference plans:
  // 1) BFS privacy depth from exterior entry to Master Bedroom A (must be >= 3 hops: exterior -> L -> G -> A or -> R -> A)
  const depth = new Map<string, number>();
  if (entry) {
    depth.set(entry.from, 1);
    const q = [entry.from];
    for (let qi = 0; qi < q.length; qi++) {
      const cur = q[qi];
      for (const nxt of links.get(cur) ?? []) {
        if (!depth.has(nxt)) { depth.set(nxt, depth.get(cur)! + 1); q.push(nxt); }
      }
    }
  }
  const masterPrivacyDepth = depth.get('A') ?? 0;
  if (nodes.has('A') && masterPrivacyDepth > 0 && (masterPrivacyDepth < 3 || masterPrivacyDepth > 4)) {
    fail('privacy-depth', '主卧距入户拓扑深度须在 3–4 步（流畅归家且经明廊/衣帽玄关缓冲）', 'A');
  }
  // Resident Law 2 & 5 (Graph Topology): Kitchen K & Guest Bath S never link directly by door;
  // Stair ST & Kitchen K never link directly to any bedroom (service noise stays isolated from bedrooms).
  if (nodes.has('K') && nodes.has('S') && links.get('K')?.has('S')) {
    fail('kitchen-bath-conflict', '厨房与客卫不得直接开门相连', 'K', 'S');
  }
  for (const svcId of ['K', 'ST']) {
    if (!nodes.has(svcId)) continue;
    for (const nb of links.get(svcId) ?? []) {
      if (nodes.get(nb)?.role === 'bedroom') {
        fail('service-disturbs-bedroom', '厨房或楼梯不得直接连通卧室', svcId, nb);
      }
    }
  }
  // 2) Served-space area share in the topology graph (Living + Bedrooms + Study / Total)
  const totalGraphArea = g.nodes.reduce((s, n) => s + n.targetAreaM2, 0);
  const servedGraphArea = g.nodes
    .filter(n => ['living', 'dining', 'bedroom', 'study'].includes(n.role))
    .reduce((s, n) => s + n.targetAreaM2, 0);
  const servedAreaShare = totalGraphArea > 0 ? servedGraphArea / totalGraphArea : 0;
  // 3) Living room purity (L only connects to exterior / hall / kitchen / stair / dining, never directly to bedroom/bath)
  const livingLeafClean = g.nodes
    .filter(n => n.role === 'living')
    .every(l => [...(links.get(l.id) ?? [])].every(id => ['hall', 'kitchen', 'stair', 'dining'].includes(nodes.get(id)?.role ?? '')));
  return {
    ok: !issues.length,
    issues,
    metrics: {
      privateBuffered,
      masterSuiteEnclosed,
      stairPresent,
      ringLoopCount,
      serviceCoreConsolidated,
      masterPrivacyDepth,
      servedAreaShare,
      livingLeafClean,
    },
  };
}

export function extractPlanTopology({ archetype: a, plan }: Pick<FloorPlanProposal, 'archetype' | 'plan'>): SpatialTopologyGraph {
  const corridors = a.corridorBoxes ?? [];
  const hallArea = corridors.reduce((sum, [x, y, u, v]) => sum + (u - x) * (v - y) / 1e6, 0);
  const nodes = plan.rooms.map(room => {
    const r = a.rooms.find(v => v.id === room.id)!;
    return topologyNode(r.id, r.role, r.name, polygonArea(room.boundary) / 1e6 - (r.id === 'L' ? hallArea : 0));
  });
  const edges: TopologyEdge[] = [];
  const circulationLoops: string[][] = [];
  if (hallArea) {
    nodes.push(topologyNode('G', 'hall', '开放走廊', hallArea));
    edges.push({ from: 'L', to: 'G', kind: 'open' });
  }
  let entryFacade: SpatialTopologyGraph['entryFacade'] = a.entryFacade ?? 'north';
  const kitchenDoors = plan.connections.filter(c => c.rooms.includes('L') && c.rooms.includes('K'))
    .map(c => plan.openings.find(o => o.id === c.openingId)!)
    .sort((one, two) => one.wallId.localeCompare(two.wallId));
  // Two distinct hosts prove a return. With no gallery-side wall (a corner
  // kitchen), the second approach is the service side of the open public hall.
  const returnDoor = kitchenDoors.length === 2 && kitchenDoors[0].wallId !== kitchenDoors[1].wallId
    ? kitchenDoors.find(o => onCorridorBoundary(plan.walls.find(w => w.id === o.wallId)!, corridors)) ?? kitchenDoors[1]
    : undefined;
  const hasDiningRing =
    plan.connections.some((c) => c.openingId.startsWith('portal-') && c.rooms.includes('L') && c.rooms.includes('M')) &&
    plan.connections.some((c) => c.openingId.startsWith('portal-') && c.rooms.includes('M') && c.rooms.includes('H')) &&
    plan.connections.some((c) => c.openingId.startsWith('portal-') && c.rooms.includes('H') && c.rooms.includes('L'));
  const hallPortals = plan.connections.filter(
    (c) => c.openingId.startsWith('portal-') && c.rooms.includes('L') && c.rooms.includes('H'),
  );
  const ringReturnPortal = !hasDiningRing && hallPortals.length >= 2 ? hallPortals[1].openingId : undefined;
  if (ringReturnPortal) {
    const hNode = nodes.find((n) => n.id === 'H');
    const splitArea = hNode ? Math.max(1.5, hNode.targetAreaM2 * 0.35) : 3;
    nodes.push(topologyNode('J', 'hall', '环廊回程', splitArea));
    edges.push({ from: 'H', to: 'J', kind: 'open' });
  }
  if (hasDiningRing) {
    circulationLoops.push(['L', 'M', 'H', 'L']);
  }
  for (const c of plan.connections) {
    const opening = plan.openings.find(o => o.id === c.openingId)!;
    const wall = plan.walls.find(w => w.id === opening.wallId)!;
    const [one, two] = c.rooms;
    const from = one ?? two!;
    if (one === null || two === null) {
      const [[x, y], [u]] = wall.axis;
      const mid = (opening.spanMm[0] + opening.spanMm[1]) / 2;
      const room = plan.rooms.find(r => r.id === from)!;
      entryFacade = x === u ? (pointInPolygon([x + 110, y + mid], room.boundary) ? 'west' : 'east')
        : (pointInPolygon([x + mid, y + 110], room.boundary) ? 'south' : 'north');
      edges.push({ from, to: 'exterior', kind: 'entry', facade: entryFacade });
      continue;
    }
    if (ringReturnPortal && c.openingId === ringReturnPortal) {
      edges.push({ from: 'J', to: 'L', kind: 'ring' });
      circulationLoops.push(['L', 'H', 'J', 'L']);
      continue;
    }
    const other = one === 'L' ? two : one;
    const kitchenReturn = opening === returnDoor;
    const corridor = c.rooms.includes('L') && (other === 'K' ? kitchenReturn : onCorridorBoundary(wall, corridors));
    edges.push({
      from: corridor ? 'G' : one, to: corridor ? other : two,
      kind: kitchenReturn ? 'ring' : c.openingId.startsWith('portal-') ? 'portal' : 'door'
    });
    if (kitchenReturn) circulationLoops.push(['L', 'K', 'G', 'L']);
  }
  return {
    entryFacade, envelope: !a.gardens.length ? 'rectangular' : a.id === 'detached-l-garden' ? 'l-shape' : 'u-shape',
    nodes, edges, circulationLoops
  };
}
