import type { GridTrack, PlanArchetype, AxiomMatchPlan } from '@tessora/contracts';

export function accessible(a: PlanArchetype, c: AxiomMatchPlan['constraints']) {
  return a.id === 'detached-compact-rational' || c.accessible;
}

// Enumerate the least squared-displacement allocation for each attainable span.
// The marginal cost of adding one module is increasing on each track.
function allocations(tracks: readonly GridTrack[], axis: 0 | 1, a: PlanArchetype, c: AxiomMatchPlan['constraints']) {
  const step = a.moduleMm;
  const minima = tracks.map((t) => t.minMm);
  if (axis === 1 && !accessible(a, c))
    for (const r of a.rooms.filter((r) => r.id === 'I' && r.cells.length === 1))
      minima[r.cells[0][1]] = 1500;
  // Compact lobby partitions are 120 mm thick. A 1650 mm axis span
  // provides a 1530 mm clear turning width between their faces.
  if (a.id === 'detached-compact-rational') {
    const lobby = a.rooms.find((r) => r.id === (axis ? 'I' : 'H'))!;
    minima[lobby.cells[0][axis]] = 1650;
  }
  const maxima = tracks.map((t) => t.maxMm);
  const target = tracks.map((t) => t.preferredMm);
  for (const room of a.rooms) {
    const indices = [...new Set(room.cells.map((cell) => cell[axis]))];
    for (const i of indices) {
      // Include both wall faces. In a multi-bay room the combined span
      // already exceeds these limits.
      if (indices.length === 1) {
        const lower = (x: number, y: number) => { minima[i] = Math.max(minima[i], axis ? y : x); };
        if (room.role === 'bedroom') lower(2700, 2900);
        if (room.role === 'study') lower(2600, 2650);
        if (room.role === 'kitchen') lower(a.id === 'detached-compact-rational' ? 1950 : 2050, 2350);
        if (room.role === 'living') lower(3300, 3250);
        if (room.role === 'bathroom' || room.role === 'utility') {
          lower(accessible(a, c) ? 1950 : 1850, 2050);
          if (!axis) maxima[i] = Math.min(maxima[i], 2400);
        }
      }
      if (room.id === 'K' && axis === 0 && c.kitchen === 'closed') target[i] += 450;
      if (room.name === '工作室' && axis === 0) target[i] += 350;
      if (room.id === 'L' && axis === 1 && c.hosting) target[i] += 450;
    }
  }
  // When the day zone spans several rows its main seating bay still
  // needs independent depth, regardless of the size of its entry strip.
  if (axis === 1) {
    const living = a.rooms.find((r) => r.role === 'living')!;
    const south = Math.min(...living.cells.map(([, j]) => j));
    if (a.id.endsWith('pavilion-core')) minima[south] = Math.max(minima[south], 2500);
    if (a.id.endsWith('split-wings')) minima[south] = Math.max(minima[south], 3250);
  }
  // A wet bay can share its axis with a full-depth bedroom in the other wing.
  for (let i = 0; i < maxima.length; i++)
    if (minima[i] > maxima[i]) maxima[i] = Math.min(minima[i], tracks[i].maxMm);
  const sizes = minima.map((n) => Math.ceil(n / step) * step);
  const cost = (n: number, i: number) => ((n - target[i]) / target[i]) ** 2;
  const options = [];
  while (sizes.every((n, i) => n <= maxima[i])) {
    const nodes = [0];
    sizes.forEach((n) => nodes.push(nodes[nodes.length - 1] + n));
    options.push({ nodes, span: nodes[nodes.length - 1], penalty: sizes.reduce((s, n, i) => s + cost(n, i), 0) });
    let best = -1,
      increase = Infinity;
    sizes.forEach((n, i) => {
      const delta = cost(n + step, i) - cost(n, i);
      if (n + step <= maxima[i] && delta < increase) {
        best = i;
        increase = delta;
      }
    });
    if (best < 0) break;
    sizes[best] += step;
  }
  return options;
}

// Each cell loses half a wall on its exposed sides. At a re-entrant
// corner the two adjoining partitions also take a square out of the
// diagonally opposite cell. Collect the linear terms once per topology.
export const exteriorMm = 200;
export const partitionMm = 120;
function netDeductions(a: PlanArchetype) {
  const columns = a.columns.map(() => 0);
  const rows = a.rows.map(() => 0);
  let corners = 0;
  const voidAt = (x: number, y: number) =>
    x < 0 || y < 0 || x >= columns.length || y >= rows.length ||
    a.voidCells.some(([i, j]) => x === i && y === j);
  for (const { cells } of a.rooms) {
    const owns = (x: number, y: number) => cells.some(([i, j]) => x === i && y === j);
    const inset = (x: number, y: number) => {
      if (owns(x, y)) return 0;
      return (voidAt(x, y) ? exteriorMm : partitionMm) / 2;
    };
    for (const [x, y] of cells) {
      const dx = inset(x - 1, y) + inset(x + 1, y);
      const dy = inset(x, y - 1) + inset(x, y + 1);
      columns[x] += dy;
      rows[y] += dx;
      corners += dx * dy;
      for (const i of [x - 1, x + 1])
        for (const j of [y - 1, y + 1])
          if (owns(i, y) && owns(x, j) && !owns(i, j)) corners -= inset(i, j) ** 2;
    }
  }
  return { columns, rows, corners };
}

export function solveGrid(a: PlanArchetype, { constraints: c, program: { areaM2 } }: AxiomMatchPlan) {
  const { columns, rows, corners } = netDeductions(a);
  const spans = (tracks: readonly GridTrack[], axis: 0 | 1, offsets: number[]) =>
    allocations(tracks, axis, a, c).map((option) => ({
      ...option,
      deduction: offsets.reduce((sum, n, i) => sum + n * (option.nodes[i + 1] - option.nodes[i]), 0),
    }));
  const xs = spans(a.columns, 0, columns);
  const ys = spans(a.rows, 1, rows);
  let best: { x: number[]; y: number[]; grossAreaM2: number; netAreaM2: number } | undefined;
  let loss = Infinity;
  for (const x of xs)
    for (const y of ys) {
      let footprint = x.span * y.span;
      for (const [i, j] of a.voidCells)
        footprint -= (x.nodes[i + 1] - x.nodes[i]) * (y.nodes[j + 1] - y.nodes[j]);
      const grossAreaM2 = footprint / 1e6;
      const netAreaM2 = (footprint - x.deduction - y.deduction + corners) / 1e6;
      if (Math.abs(netAreaM2 - areaM2) > areaM2 * 0.03) continue;
      const score = x.penalty + y.penalty + 5000 * ((netAreaM2 - areaM2) / areaM2) ** 2;
      if (score < loss) {
        loss = score;
        best = { x: x.nodes, y: y.nodes, grossAreaM2, netAreaM2 };
      }
    }
  if (!best)
    throw new RangeError('轴网无法满足面积与净空要求。');
  return best;
}
