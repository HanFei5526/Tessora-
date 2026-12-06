import type { ComparableDesignCandidate, DesignStrategy } from './pattern';

interface Objective {
  readonly id: string;
  readonly direction: 'min' | 'max';
}

const materials: readonly Objective[] = [
  { id: 'material-count', direction: 'min' }, { id: 'material-waste', direction: 'min' },
];
const visual: readonly Objective[] = [
  { id: 'visual-integrity', direction: 'max' }, { id: 'edge-width', direction: 'max' },
  { id: 'pattern-direction-deviation', direction: 'min' }, { id: 'pattern-edge-color-difference', direction: 'min' },
];
const doorway: Objective = { id: 'doorway-full-tile', direction: 'max' };

/** Order only measured trade-offs. Hard feasibility is checked before ranking. */
export function rankDesignRecommendations<T>(input: {
  readonly candidates: readonly ComparableDesignCandidate<T>[];
  readonly strategy: DesignStrategy;
  readonly goals: readonly string[];
}) {
  const candidates = input.candidates.filter(candidate => candidate.hardConstraintsSatisfied);
  const appearance = input.goals.includes(doorway.id) ? [doorway, ...visual] : [...visual];
  if (input.goals.includes('edge') && !input.goals.includes(doorway.id)) {
    const [integrity, edge, ...rest] = appearance;
    appearance.splice(0, appearance.length, edge, integrity, ...rest);
  }
  const objectives = (input.strategy === 'visual' ? [...appearance, ...materials] : [...materials, ...appearance])
    .filter(objective => candidates.every(candidate => {
      const value = candidate.metrics[objective.id];
      return typeof value === 'number' && Number.isFinite(value);
    }));
  const scores = candidates.map(candidate => ({
    candidate,
    values: objectives.map(objective => (candidate.metrics[objective.id] as number) * (objective.direction === 'min' ? 1 : -1)),
  }));
  const frontier = scores.filter(item => !scores.some(other =>
    other.values.every((value, index) => value <= item.values[index])
    && other.values.some((value, index) => value < item.values[index])));
  const ranges = objectives.map((_, index) => {
    const values = scores.map(item => item.values[index]);
    return { best: Math.min(...values), worst: Math.max(...values) };
  });
  function largestGap(values: readonly number[]) {
    return Math.max(0, ...values.map((value, index) => {
      const { best, worst } = ranges[index];
      return worst === best ? 0 : (value - best) / (worst - best);
    }));
  }
  frontier.sort((left, right) => {
    if (input.strategy === 'balanced') {
      const gap = largestGap(left.values) - largestGap(right.values);
      if (Math.abs(gap) > 1e-9) return gap;
    }
    return left.values.reduce((difference, value, index) => difference || value - right.values[index], 0);
  });
  // Equivalent measured outcomes do not inflate the number of alternatives.
  const seen = new Set<string>();
  return frontier.flatMap(item => {
    const key = JSON.stringify(item.values);
    if (seen.has(key)) return [];
    seen.add(key);
    return [item.candidate];
  });
}
