import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { scenarios, aggregate, profiles, formula, worst } from './agent-benchmark.mjs';
import { programResponse } from '../apps/api/copilot-gateway.mjs';

export async function withEngine(callback) {
  const server = await createServer({
    configFile: false,
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const engine = await server.ssrLoadModule('/core/floorplan-gen/src/index.ts');
    const { householdReview, compareResidence } = await server.ssrLoadModule('/apps/web/src/household-review.ts');
    // Reuse only identical deterministic solves. Every profile reruns retrieval and selection.
    const cache = new Map();
    function solve(program) {
      const key = JSON.stringify(program);
      if (!cache.has(key)) {
        const rejected = new Map();
        const proposals = engine.generatePlanCandidates(program, rejected);
        const choices = proposals.map((q) => ({ q, cost: compareResidence(q), walks: householdReview(q).walks }));
        cache.set(key, { choices, rejected });
      }
      return cache.get(key);
    }
    async function evaluate(split, profile, live) {
      const rows = [];
      for (const { id, group, text, program } of scenarios.filter((s) => s.split === split)) {
        const cards = engine.selectRelevantKnowledgeCards(text, 3, profile.cards);
        const refs = engine.selectRelevantPrecedents(text, 4, profile.precedents);
        let spec = program;
        if (live) {
          const output = programResponse(
            await live.floorplanProgram({ text }, AbortSignal.timeout(55000), profile),
          );
          if (output.status) throw Error('Live model requested clarification for case ' + id);
          // Freeze the scenario brief. Only design guidance is a variable.
          const { topologyGraph, spatialGrid, spatialIntent, preferredStrategy, designReasoning } = output;
          spec = { ...program, topologyGraph, spatialGrid, spatialIntent, preferredStrategy, designReasoning };
        }
        const { choices, rejected } = solve(spec);
        const rank = ({ q, cost }) => {
          const affinity = cards.reduce(
            (sum, c, i) => sum + Number(c.motifHints.includes(q.spatialConcept)) / (1 + i),
            0,
          );
          const distance = refs.reduce((sum, ref, i) => {
            const target = engine.precedentCorpus.find((p) => p.id === ref.id);
            const overlap = cards.filter((c) => ref.patternRefs.includes(c.id)).length;
            return (
              sum + (engine.topologyGed(q.topologyGraph, target.topology).normalizedGed * (1 + overlap)) / (1 + i)
            );
          }, 0);
          return cost - profile.cardBias * affinity + profile.precedentBias * distance;
        };
        const first = choices.slice().sort((a, b) => rank(a) - rank(b))[0];
        const q = first?.q;
        const applicable = ['回卧', '买菜', '上菜', '来客如厕'];
        if (program.bedrooms > 1) applicable.push('次卧夜行');
        if (program.buildingType === 'detached' && !program.singleStorey) applicable.push('上楼');
        const walks = applicable.map((name) => first?.walks.find((w) => w.name === name) ?? { name, points: [] });
        const missing = walks.filter((w) => !w.points.length).map((w) => w.name);
        const hard = Number(!!q && Object.values(q.audit.checks).every(Boolean) && !!q.topologyAudit?.ok);
        const ged = q?.topologyGed?.normalizedGed ?? 1;
        const error = q ? Math.abs(q.metrics.netAreaM2 / program.areaM2 - 1) : 1;
        const diagnostics = engine.formatRepairDiagnostics({
          walks,
          audit: q?.audit,
          topology: spec.topologyGraph ? engine.validateTopologyGraph(spec.topologyGraph, spec) : q?.topologyAudit,
          feasibility: engine.checkProgramFeasibility(spec),
          failed_rules: q ? [] : [{ rule: 'hard_audit' }, ...rejected.values()],
        });
        const row = {
          id,
          group,
          split,
          text,
          hard,
          ged,
          error,
          reached: walks.length - missing.length,
          routes: walks.length,
          missing,
          plan: q
            ? { concept: q.spatialConcept, archetype: q.archetype.id, netAreaM2: q.metrics.netAreaM2 }
            : null,
          cardIds: cards.map((c) => c.id),
          precedentIds: refs.map((p) => p.id),
          ...diagnostics,
          weaknesses: [...(error > 0.03 ? ['area'] : []), ...(ged > 0 ? ['ged'] : []), ...missing],
        };
        rows.push({ ...row, score: aggregate([row]).score });
      }
      return rows;
    }
    return await callback(evaluate);
  } finally {
    await server.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const flag = (key, fallback) => args.find((a) => a.startsWith('--' + key + '='))?.split('=')[1] ?? fallback;
  const split = flag('split', 'all'),
    profile = flag('profile', 'baseline');
  if (!['dev', 'test', 'all'].includes(split) || !Object.hasOwn(profiles, profile))
    throw Error('Unknown split or profile');
  await withEngine(async (evaluate) => {
    const report = { formula, profile };
    for (const key of split === 'all' ? ['dev', 'test'] : [split]) {
      const rows = await evaluate(key, profiles[profile]);
      report[key] = aggregate(rows);
      if (key === 'dev') report.worstDev = worst(rows);
    }
    if (args.includes('--json')) console.log(JSON.stringify(report));
    else {
      console.log(profile, formula);
      const { dev, test, worstDev } = report;
      console.table({ ...(dev && { Dev: dev }), ...(test && { Test: test }) });
      if (worstDev) console.log('Lowest five Dev', JSON.stringify(worstDev, null, 2));
    }
  });
}
