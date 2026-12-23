import { it, expect } from 'vitest';
import { scenarios, aggregate, blindGate, worst } from '../../scripts/agent-benchmark.mjs';

it('locks distinct scenarios and filters the five Dev weaknesses before ranking', () => {
  expect(scenarios).toHaveLength(72);
  expect(new Set(scenarios.map((s) => JSON.stringify(s.program))).size).toBe(72);
  expect(scenarios.filter((s) => s.group === 'legacy')).toHaveLength(28);
  expect(scenarios.filter((s) => s.program.footprintMode === 'fit')).toHaveLength(16);
  expect(scenarios.filter((s) => s.split === 'dev')).toHaveLength(50);
  expect(worst(scenarios.map((s) => ({ ...s, score: s.split === 'test' ? 0 : s.id }))).map((s) => s.id)).toEqual([
    1, 2, 4, 5, 7,
  ]);
});
it('scores mean area error before clipping, and rejects blind regressions even when the total improves', () => {
  const row = { hard: 1, ged: 0.5, reached: 6, routes: 6, error: 0, missing: [] };
  expect(aggregate([row, { ...row, error: 0.15 }]).score).toBeCloseTo(82.5);
  const baseline = scenarios.filter((s) => s.split === 'test').map((s) => ({ ...s, ...row }));
  expect(blindGate(baseline, baseline)).toBe(true);
  expect(blindGate(baseline, baseline.slice(1))).toBe(false);
  for (const failure of [{ hard: 0 }, { reached: 5, missing: ['回卧'] }])
    expect(
      blindGate(
        baseline,
        baseline.map((s, i) => ({ ...s, ged: 0, ...(i === 0 && failure) })),
      ),
    ).toBe(false);
  expect(
    blindGate(
      baseline,
      baseline.map((s) => ({ ...s, ged: 0.6 })),
    ),
  ).toBe(false);
});
