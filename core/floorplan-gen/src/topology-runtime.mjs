// Shared wire guard. No TS loader or geometry engine in the loopback API.
const facades = ['north', 'south', 'east', 'west'];
const roles = ['living', 'bedroom', 'bathroom', 'study', 'kitchen', 'hall', 'utility', 'dining', 'stair'];
const groups = ['master-suite', 'service-core', 'public-hall', 'bedroom-wing', 'courtyard'];
const fields = (v, keys) => !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype
  && Object.keys(v).every(k => keys.includes(k));
const id = v => typeof v === 'string' && /^[A-Za-z][\w-]{0,31}$/.test(v) && v !== 'exterior';
const list = (v, max, check) => Array.isArray(v) && v.length <= max && Array.from(v).every(check);
export const validFacade = v => facades.includes(v);
const gridTokens = new Set(['L', 'M', 'G', 'H', 'A', 'B', 'C', 'F', 'W', 'K', 'S', 'D', 'R', 'T', 'P2', 'ST', 'OUT']);
export function validSpatialGrid(g) {
  if (!fields(g, ['cells', 'colWeights', 'rowWeights']) || !Array.isArray(g.cells) || g.cells.length < 2 || g.cells.length > 6) return false;
  const rows = g.cells.length;
  const cols = Array.isArray(g.cells[0]) ? g.cells[0].length : 0;
  if (cols < 2 || cols > 6) return false;
  if ('colWeights' in g && (!Array.isArray(g.colWeights) || g.colWeights.length !== cols || !g.colWeights.every(n => Number.isFinite(n) && n > 0 && n <= 20))) return false;
  if ('rowWeights' in g && (!Array.isArray(g.rowWeights) || g.rowWeights.length !== rows || !g.rowWeights.every(n => Number.isFinite(n) && n > 0 && n <= 20))) return false;
  const boxes = new Map();
  for (let r = 0; r < rows; r++) {
    const row = g.cells[r];
    if (!Array.isArray(row) || row.length !== cols) return false;
    for (let c = 0; c < cols; c++) {
      const tok = row[c];
      if (typeof tok !== 'string' || !gridTokens.has(tok)) return false;
      const b = boxes.get(tok) ?? [c, r, c, r, 0];
      b[0] = Math.min(b[0], c); b[1] = Math.min(b[1], r);
      b[2] = Math.max(b[2], c); b[3] = Math.max(b[3], r);
      b[4]++;
      boxes.set(tok, b);
    }
  }
  if (!boxes.has('L') || !boxes.has('A')) return false;
  // Every room other than open L, corridor G, ring gallery H, and outdoor OUT must form a single pure rectangle.
  for (const [tok, [c0, r0, c1, r1, count]] of boxes) {
    if (tok === 'L' || tok === 'G' || tok === 'H' || tok === 'OUT') continue;
    if ((c1 - c0 + 1) * (r1 - r0 + 1) !== count) return false;
  }
  return true;
}
const spatialConcepts = ['island-core', 'axial-gallery', 'service-poche', 'light-slit', 'z-meander', 'courtyard-pavilion'];
const circulationPatterns = ['ring-loop', 'linear-axis', 'l-bend', 'z-meander', 'cross-slit'];
const coreStyles = ['island', 'poche-spine', 'split-wings', 'courtyard-wrap'];
const thresholdPrivacies = ['buffered-turn', 'gallery-axis', 'direct-open'];
export function validSpatialIntent(v) {
  return fields(v, ['primaryConcept', 'alternateConcepts', 'circulationPattern', 'arrivalExperience', 'sightlineAxis', 'spatialDelight', 'preferredCoreStyle', 'thresholdPrivacy'])
    && spatialConcepts.includes(v.primaryConcept)
    && list(v.alternateConcepts, 4, id => spatialConcepts.includes(id))
    && (!('circulationPattern' in v) || circulationPatterns.includes(v.circulationPattern))
    && ['arrivalExperience', 'sightlineAxis', 'spatialDelight'].every(k => typeof v[k] === 'string' && v[k].trim().length > 0 && v[k].length <= 160)
    && coreStyles.includes(v.preferredCoreStyle)
    && thresholdPrivacies.includes(v.thresholdPrivacy);
}
export function validTopologyShape(g) {
  return fields(g, ['entryFacade', 'envelope', 'nodes', 'edges', 'circulationLoops']) && validFacade(g.entryFacade)
    && ['rectangular', 'l-shape', 'u-shape'].includes(g.envelope)
    && list(g.nodes, 14, n => fields(n, ['id', 'role', 'name', 'zone', 'group', 'targetAreaM2', 'daylight', 'preferredFacades', 'aspectMax'])
      && id(n.id) && roles.includes(n.role) && typeof n.name === 'string' && /^[\p{L}\p{N} ·-]{1,32}$/u.test(n.name) && n.name.trim().length > 0
      && ['public', 'private', 'service', 'circulation', 'outdoor'].includes(n.zone)
      && (!('group' in n) || groups.includes(n.group))
      && Number.isFinite(n.targetAreaM2) && n.targetAreaM2 > 0 && n.targetAreaM2 <= 300
      && ['required', 'preferred', 'none'].includes(n.daylight)
      && (!('preferredFacades' in n) || list(n.preferredFacades, 4, validFacade))
      && (!('aspectMax' in n) || (Number.isFinite(n.aspectMax) && n.aspectMax >= 1)))
    && list(g.edges, 24, e => fields(e, ['from', 'to', 'kind', 'facade', 'weight'])
      && id(e.from) && (id(e.to) || e.to === 'exterior') && e.from !== e.to
      && ['door', 'portal', 'open', 'ring', 'entry'].includes(e.kind)
      && (!('facade' in e) || validFacade(e.facade))
      && (!('weight' in e) || (Number.isFinite(e.weight) && e.weight >= 0 && e.weight <= 100)))
    && (!('circulationLoops' in g) || list(g.circulationLoops, 24, l => list(l, 15, id)));
}

// Single-storey adaptations. Each profile specifies the envelope, rooms, optional
// second gallery, dressing vestibule and service return, in the north-up diagram.
const profiles = {
  lac: ['rectangular', 'B R', 'vestibule return'],
  bordeaux: ['rectangular', 'B D R', 'vestibule return'],
  rosenbaum: ['l-shape', 'B C R', 'vestibule return'],
  schroder: ['rectangular', 'B W R', 'vestibule return'],
  mairea: ['l-shape', 'B C D R', 'vestibule return'],
  lange: ['rectangular', 'B W D R', 'vestibule'],
  tugendhat: ['rectangular', 'B C D R', 'return'],
  alem: ['u-shape', 'B C D R', 'split vestibule'],
  solo: ['u-shape', 'B D R', 'split return'],
  'house-1101': ['rectangular', 'B C D', 'split return'],
  slit: ['l-shape', 'W R', 'vestibule'],
  split: ['u-shape', 'B W D R', 'split'],
  haldenstein: ['u-shape', 'W D R', 'split vestibule'],
  pavilion: ['rectangular', 'D R', 'return'],
  'one-wall': ['rectangular', 'R', 'vestibule'],
  justk: ['rectangular', 'B R', 'return'],
  trubbach: ['rectangular', 'B W R', ''],
  'san-riemo': ['rectangular', 'B C D', 'return'],
  '110-rooms': ['rectangular', 'B W', 'return'],
  kalkbreite: ['rectangular', 'B D R', 'split'],
  wintergarden: ['rectangular', 'B R', ''],
  boxes: ['l-shape', 'W', 'return'],
  azuma: ['rectangular', 'B R', 'vestibule return', 'south'],
  'bow-wow': ['rectangular', 'B W R', 'vestibule return', 'north'],
  'axial-porch': ['rectangular', 'B C D R', 'vestibule return', 'south'],
  'servant-pod': ['rectangular', 'B D R', 'vestibule return podloop', 'south'],
  'timber-split': ['rectangular', 'B R', 'vestibule return', 'south'],
  'tropical-tube': ['l-shape', 'B D R', 'vestibule return', 'south'],
};
// Canonical bubble-grid examples paired with key learned precedents so DeepSeek learns Graph -> SpatialGrid mapping directly.
export const precedentBubbleGrids = Object.freeze({
  lac: [['ST','K','S','B'],['L','G','G','B'],['L','G','R','A'],['L','L','L','A']],
  bordeaux: [['B','B','K','L'],['G','G','G','L'],['D','R','S','L'],['A','A','ST','L']],
  rosenbaum: [['B','C','S','ST'],['G','G','G','K'],['A','R','L','L'],['A','OUT','OUT','OUT']],
  schroder: [['B','W','K','L'],['G','G','G','L'],['A','R','S','L'],['A','R','ST','L']],
  'axial-porch': [['B', 'S', 'K', 'L'], ['G', 'G', 'G', 'L'], ['A', 'R', 'ST', 'L'], ['A', 'D', 'ST', 'L']],
  'servant-pod': [['B', 'B', 'K', 'L'], ['G', 'G', 'G', 'L'], ['D', 'R', 'S', 'L'], ['A', 'A', 'ST', 'L']],
  'timber-split': [['B', 'S', 'K', 'L'], ['G', 'G', 'G', 'L'], ['A', 'R', 'ST', 'L'], ['A', 'R', 'ST', 'L']],
  azuma: [['A', 'A', 'R'], ['B', 'G', 'G'], ['B', 'G', 'S'], ['ST', 'L', 'K'], ['L', 'L', 'L']],
  'tropical-tube': [['A', 'A', 'D'], ['A', 'A', 'R'], ['B', 'G', 'G'], ['B', 'G', 'S'], ['ST', 'OUT', 'K'], ['L', 'L', 'L']],
});
const rooms = {
  L: ['living', '客餐厅', 32], M: ['dining', '餐厅', 14], G: ['hall', '走廊', 8], J: ['hall', '侧廊', 5], S: ['bathroom', '客卫', 5],
  K: ['kitchen', '厨房', 7], ST: ['stair', '楼梯间', 7], A: ['bedroom', '主卧', 16], B: ['bedroom', '次卧', 12],
  C: ['bedroom', '卧室三', 11], F: ['bedroom', '卧室四', 10], W: ['study', '工作室', 9],
  R: ['utility', '衣帽间', 4], D: ['bathroom', '主卫', 5], T: ['bathroom', '次卫', 5],
};
export function topologyNode(id, role, name, targetAreaM2) {
  const group = ['A', 'D', 'R'].includes(id) ? 'master-suite'
    : ['bedroom', 'study'].includes(role) || id === 'T' ? 'bedroom-wing'
      : ['hall', 'living', 'dining'].includes(role) ? 'public-hall' : 'service-core';
  const zone = ['hall', 'stair'].includes(role) ? 'circulation' : group === 'public-hall' ? 'public'
    : group === 'service-core' ? 'service' : 'private';
  const daylight = ['living', 'bedroom', 'study', 'kitchen', 'stair'].includes(role) ? 'required'
    : role === 'bathroom' ? 'preferred' : 'none';
  return {
    id, role, name, group, zone, daylight, targetAreaM2,
    ...(id === 'A' ? { preferredFacades: ['south'], aspectMax: 1.45 } : role === 'bedroom' ? { aspectMax: 1.5 } : {})
  };
}
export function makeTopology(entryFacade, envelope, ids, flags, targets = {}) {
  const nodes = ids.map(id => {
    const [role, name, area] = rooms[id];
    return topologyNode(id, role, name, targets[id] ?? area);
  });
  const edges = [{ from: 'L', to: 'exterior', kind: 'entry', facade: entryFacade }];
  for (const to of ids) {
    if (to === 'L') continue;
    const vestibule = flags.includes('vestibule');
    const from = ['G', 'J', 'K', 'ST'].includes(to) ? 'L'
      : to === 'D' || (to === 'R' && !vestibule) ? 'A'
        : to === 'A' && vestibule ? 'R'
          : to === 'T' && ids.includes('B') ? 'B'
            : ['B', 'W'].includes(to) && ids.includes('J') ? 'J' : 'G';
    const kind = ['G', 'J'].includes(to) ? 'open' : to === 'ST' || (to === 'A' && vestibule)
      || (to === 'R' && !vestibule) ? 'portal' : 'door';
    edges.push({ from, to, kind });
  }
  const circulationLoops = [];
  if (ids.includes('K') && flags.includes('return')) {
    edges.push({ from: 'K', to: 'G', kind: 'ring' });
    circulationLoops.push(['L', 'K', 'G', 'L']);
  }
  // Servant-pod dual-loop topology (learned from Figs 2/4/5/11): second circulation loop wraps around the packed stair/service pod!
  if (ids.includes('ST') && flags.includes('podloop')) {
    edges.push({ from: 'ST', to: 'G', kind: 'ring' });
    circulationLoops.push(['L', 'ST', 'G', 'L']);
  }
  return { entryFacade, envelope, nodes, edges, circulationLoops };
}
export function precedentTopology(key, detached, metrics) {
  const [envelope, extra, flags, facade = 'north'] = profiles[key];
  const ids = ['L', 'G', 'S', 'K', 'A', ...extra.split(' ')];
  if (detached) ids.push('ST');
  if (flags.includes('split')) ids.push('J');
  const [w, d, master, living, diningKitchen, circulation] = metrics;
  const unit = w * d * 0.008;
  return makeTopology(facade, envelope, ids, flags, {
    A: Math.round(unit * master), L: Math.round(unit * (living + diningKitchen * 0.6)),
    K: Math.round(unit * diningKitchen * 0.4), G: Math.round(unit * circulation / (ids.includes('J') ? 2 : 1)),
  });
}
