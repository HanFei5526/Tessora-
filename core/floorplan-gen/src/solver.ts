import type { GridTrack, PlanArchetype, ResidentialProgram } from '@tessora/contracts';

export function accessible(a: PlanArchetype, p: ResidentialProgram) {
  return a.id === 'de-din-work-live' || p.traits.includes('elderly-accessible');
}

// Enumerate the least squared-displacement allocation for each attainable span.
// The marginal cost of adding one module is increasing on each track.
function allocations(tracks: readonly GridTrack[], axis: 0 | 1, a: PlanArchetype, p: ResidentialProgram) {
  const step = a.moduleMm;
  const minima = tracks.map((t) => Math.max(t.minMm, accessible(a, p) ? 1700 : 1500));
  const maxima = tracks.map((t) => t.maxMm);
  const target = tracks.map((t) => t.preferredMm);
  for (const room of a.rooms) {
    const indices = [...new Set(room.cells.map((cell) => cell[axis]))];
    for (const i of indices) {
      // Keep the two service bays compact even when D becomes a laundry.
      if (room.id === 'S' || room.id === 'D') {
        maxima[i] = Math.min(maxima[i], axis === 0 ? 1900 : 3400);
        if (axis === 0) minima[i] = Math.max(minima[i], 1700);
      }
      if (a.id === 'de-bauhaus-grid' && axis === 1 && room.id === 'I') maxima[i] = 1800;
      const sleep = room.role === 'bedroom' || room.role === 'study';
      // Include both wall faces in furniture and turning-space allowances.
      if (indices.length === 1 && sleep) minima[i] = Math.max(minima[i], axis === 0 ? 2650 : 2900);
      if (room.id === 'K' && axis === 0 && p.traits.includes('heavy-cooking')) target[i] += 450;
      if (room.id === 'C' && axis === 0 && p.traits.includes('work-from-home')) target[i] += 350;
      if (room.id === 'L' && axis === 1 && p.traits.includes('frequent-hosting')) target[i] += 450;
    }
  }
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
  for (const { cells } of a.rooms) {
    const owns = (x: number, y: number) => cells.some(([i, j]) => x === i && y === j);
    const inset = (x: number, y: number) => {
      if (owns(x, y)) return 0;
      return (x < 0 || y < 0 || x >= columns.length || y >= rows.length ? exteriorMm : partitionMm) / 2;
    };
    for (const [x, y] of cells) {
      const dx = inset(x - 1, y) + inset(x + 1, y);
      const dy = inset(x, y - 1) + inset(x, y + 1);
      columns[x] += dy;
      rows[y] += dx;
      corners += dx * dy;
      for (const i of [x - 1, x + 1])
        for (const j of [y - 1, y + 1])
          if (owns(i, y) && owns(x, j) && !owns(i, j)) corners -= (partitionMm / 2) ** 2;
    }
  }
  return { columns, rows, corners };
}

export function solveGrid(a: PlanArchetype, p: ResidentialProgram) {
  const { columns, rows, corners } = netDeductions(a);
  const spans = (tracks: readonly GridTrack[], axis: 0 | 1, offsets: number[]) =>
    allocations(tracks, axis, a, p).map((option) => ({
      ...option,
      deduction: offsets.reduce((sum, n, i) => sum + n * (option.nodes[i + 1] - option.nodes[i]), 0),
    }));
  const xs = spans(a.columns, 0, columns);
  const ys = spans(a.rows, 1, rows);
  let best: { x: number[]; y: number[]; grossAreaM2: number; netAreaM2: number } | undefined;
  let loss = Infinity;
  for (const x of xs)
    for (const y of ys) {
      const grossAreaM2 = (x.span * y.span) / 1e6;
      const netAreaM2 = (x.span * y.span - x.deduction - y.deduction + corners) / 1e6;
      if (Math.abs(netAreaM2 - p.areaM2) > p.areaM2 * 0.03) continue;
      const score = x.penalty + y.penalty + 5000 * ((netAreaM2 - p.areaM2) / p.areaM2) ** 2;
      if (score < loss) {
        loss = score;
        best = { x: x.nodes, y: y.nodes, grossAreaM2, netAreaM2 };
      }
    }
  if (!best)
    throw Error('轴网无法满足面积与净空要求。');
  return best;
}
