import { expect, it } from 'vitest';
import { rankDesignRecommendations } from '@tessora/design';
import { createCopilotController } from '@tessora/ai';
import type { CopilotContext } from '@tessora/ai';

const candidate = (id: string, stock: number, integrity: number, doors: number) => ({
  id, value: id, hardConstraintsSatisfied: true,
  metrics: { 'material-count': stock, 'visual-integrity': integrity, 'doorway-full-tile': doors },
});

it('selects the best measured trade-off for the request, with no complete-coverage prerequisite', () => {
  const cheapest = candidate('cheapest', 8, .2, 1);
  const balanced = candidate('balanced', 10, .7, 2);
  const bestAppearance = candidate('best-appearance', 12, 1, 3);
  const sameOutcome = candidate('duplicate', 12, 1, 3);
  const dominated = candidate('dominated', 14, .3, 1);
  const invalid = { ...candidate('invalid', 1, 1, 4), hardConstraintsSatisfied: false };
  const candidates = [dominated, cheapest, balanced, bestAppearance, sameOutcome, invalid];
  const goals = ['doorway-full-tile'];

  expect(rankDesignRecommendations({ candidates, goals, strategy: 'material' }).map(item => item.id))
    .toEqual(['cheapest', 'balanced', 'best-appearance']);
  expect(rankDesignRecommendations({ candidates, goals, strategy: 'visual' }).map(item => item.id))
    .toEqual(['best-appearance', 'balanced', 'cheapest']);
  expect(rankDesignRecommendations({ candidates, goals, strategy: 'balanced' })[0].id).toBe('balanced');
});

it('keeps the solver recommendation when another proposal covers more doorways', async () => {
  const context: CopilotContext = {
    projectId: 'p', spaceRevision: 's', designRevision: 'd', zoneId: 'z', doorwayCount: 3,
    tile: { id: 'tile', widthMm: 600, heightMm: 300 },
    layout: { angleDegrees: 0, offsetMm: [0, 0], jointMm: 3 },
  };
  const controller = createCopilotController({
    getContext: () => context, rankedSearch: true, apply: async () => {},
    interpret: async () => ({ status: 'ready', strategy: 'material', goals: ['material-count'],
      angleDegrees: null, maxStockCount: null, minFullTileCoverage: null, minEdgeWidthMm: null }),
    search: async () => [candidate('fewer-tiles', 8, .4, 1), candidate('more-doors', 10, .6, 2)].map(item => ({
      ...item, version: { spaceRevision: 's', designRevision: 'd' },
      parameters: { tileId: 'tile', widthMm: 600, heightMm: 300 }, evidenceIds: [item.id],
    })),
  });
  const result = await controller.run({ text: '优先用更少的砖，也尽量在门口铺整砖', maxIterations: 1 });
  expect(result.candidates.map(item => item.id)).toEqual(['fewer-tiles','more-doors']);
});
