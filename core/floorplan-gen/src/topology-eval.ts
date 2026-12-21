import type { BuildingType, SpatialTopologyGraph, TopologyGedResult, TopologyNode } from '@tessora/contracts';
import { precedentCorpus } from './precedent-corpus';

const label = (n: TopologyNode) => [n.role, n.group, n.zone].join('/');
const pair = (a: string, b: string) => a < b ? a + '|' + b : b + '|' + a;
function index(g: SpatialTopologyGraph) {
  const edges = new Map(g.edges.map(e => [pair(e.from, e.to), e.kind + '/' + (e.facade ?? '')]));
  const groups = new Map<string, string[]>();
  for (const n of g.nodes) {
    const key = label(n);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(n.id);
  }
  const signatures = new Map<string, string>();
  for (const ids of groups.values()) if (ids.length > 1) for (const id of ids)
    signatures.set(id, g.edges.filter(e => e.from === id || e.to === id)
      .map(e => (e.from === id ? e.to : e.from) + ':' + e.kind + ':' + (e.facade ?? '')).sort().join(','));
  return { groups, edges, signatures };
}

// Unit-cost, typed GED. Maximize equal role/group/zone matches first, then
// minimize incident edge edits over permutations, including surplus labels.
export function topologyGed(a: SpatialTopologyGraph, b: SpatialTopologyGraph): TopologyGedResult {
  const source = index(a), target = index(b);
  const mapping = new Map<string, string>([['exterior', 'exterior']]);
  const blocks = [...new Set([...source.groups.keys(), ...target.groups.keys()])].sort().map(key =>
    [source.groups.get(key) ?? [], target.groups.get(key) ?? []] as const);
  let best = Infinity;
  let breakdown!: TopologyGedResult['breakdown'];
  const nodeDelete = Math.max(0, a.nodes.length - b.nodes.length);
  const nodeInsert = Math.max(0, b.nodes.length - a.nodes.length);
  const nodeRelabel = Math.min(a.nodes.length, b.nodes.length) - blocks.reduce((n, [x, y]) => n + Math.min(x.length, y.length), 0);
  const envelope = Number(a.envelope !== b.envelope || a.entryFacade !== b.entryFacade);
  const base = nodeDelete + nodeInsert + nodeRelabel;
  function finish() {
    let shared = 0, edgeRelabel = 0;
    for (const e of a.edges) {
      const x = mapping.get(e.from), y = mapping.get(e.to);
      if (!x || !y) continue;
      const other = target.edges.get(pair(x, y));
      if (other === undefined) continue;
      shared++;
      if (other !== source.edges.get(pair(e.from, e.to)) || (e.kind === 'entry' && envelope)) edgeRelabel++;
    }
    const edgeDelete = a.edges.length - shared, edgeInsert = b.edges.length - shared;
    const score = base + edgeDelete + edgeInsert + edgeRelabel;
    if (score >= best) return;
    best = score;
    breakdown = { nodeInsert, nodeDelete, nodeRelabel, edgeInsert, edgeDelete, edgeRelabel };
  }
  const lowerBound = base + Math.abs(a.edges.length - b.edges.length);
  function visit(i: number, left: string[], right: string[], fixed: number) {
    if (best === lowerBound || base + fixed >= best) return;
    const last = i === blocks.length;
    const [xs, ys] = last ? [left, right] : blocks[i];
    const reverse = xs.length > ys.length;
    const short = reverse ? ys : xs, long = reverse ? xs : ys;
    const pool = new Set(long);
    const graph = reverse ? source : target;
    function assign(j: number, bound: number) {
      if (j === short.length) {
        if (last) finish();
        else visit(i + 1, reverse ? left.concat([...pool]) : left, reverse ? right : right.concat([...pool]), bound);
        return;
      }
      const seen = new Set<string>();
      for (const id of long) {
        if (!pool.has(id) || best === lowerBound) continue;
        // Identical leaf neighborhoods are interchangeable (e.g. three guest bedrooms).
        if (long.length > 1 && !last) {
          const signature = graph.signatures.get(id)!;
          if (seen.has(signature)) continue;
          seen.add(signature);
        }
        const x = reverse ? id : short[j], y = reverse ? short[j] : id;
        // Both endpoints are already fixed, so no future assignment can undo these edits.
        let next = bound;
        for (const [s, t] of mapping)
          if (source.edges.get(pair(x, s)) !== target.edges.get(pair(y, t))) next++;
        if (base + next >= best) continue;
        mapping.set(x, y);
        pool.delete(id);
        assign(j + 1, next);
        pool.add(id);
        mapping.delete(x);
      }
    }
    assign(0, fixed);
  }
  visit(0, [], [], 0);
  return {
    ged: best, normalizedGed: best / Math.max(1, a.nodes.length + b.nodes.length + a.edges.length + b.edges.length),
    breakdown, matchedPrecedentId: '', matchedWork: ''
  };
}

export function evaluateTopologyAgainstPrecedents(graph: SpatialTopologyGraph, buildingType: BuildingType): TopologyGedResult {
  let best: TopologyGedResult | undefined;
  for (const p of precedentCorpus) {
    if (p.category !== buildingType) continue;
    const result = topologyGed(graph, p.topology);
    if (!best || result.ged < best.ged || (result.ged === best.ged && result.normalizedGed < best.normalizedGed))
      best = { ...result, matchedPrecedentId: p.id, matchedWork: p.work };
  }
  return best!;
}
