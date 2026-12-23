import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { createServer } from 'vite';
import { scenarios, aggregate, profiles, formula, worst } from './agent-benchmark.mjs';
import { programResponse } from '../apps/api/copilot-gateway.mjs';
import { createDeepSeekAdapter } from '../apps/api/deepseek.mjs';

export function summarizeLiveRows(rows) {
  const liveRows = rows.filter((r) => r.llmStatus);
  if (!liveRows.length) return undefined;
  const count = (status) => liveRows.filter((r) => r.llmStatus === status).length;
  const direct = count('direct-pass');
  const repaired = count('repaired-pass');
  const fallback = count('local-fallback');
  const errors = count('error');
  const meanLatencyMs = Math.round(liveRows.reduce((s, r) => s + (r.latencyMs ?? 0), 0) / liveRows.length);
  return {
    cases: liveRows.length,
    directPass: direct,
    repairedPass: repaired,
    localFallback: fallback,
    errors,
    directPassRate: direct / liveRows.length,
    repairedPassRate: repaired / liveRows.length,
    llmEffectivePassRate: (direct + repaired) / liveRows.length,
    fallbackRate: (fallback + errors) / liveRows.length,
    meanLatencyMs,
  };
}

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
    async function evaluate(split, profile, live, options = {}) {
      const allSplit = scenarios.filter((s) => s.split === split);
      const selected =
        options.limit && options.limit < allSplit.length
          ? allSplit.filter((_, idx) => Math.floor((idx * options.limit) / allSplit.length) !== Math.floor(((idx - 1) * options.limit) / allSplit.length)).slice(0, options.limit)
          : allSplit;
      const concurrency = Math.max(1, Math.min(12, Math.trunc(options.concurrency ?? (live ? 6 : 1)) || 1));
      const maxRepairRetries = Math.max(0, Math.min(2, Math.trunc(options.maxRepairRetries ?? 1)));
      const rows = new Array(selected.length);
      let cursor = 0;

      async function evaluateOne(item) {
        const { id, group, text, program } = item;
        const cards = engine.selectRelevantKnowledgeCards(text, 3, profile.cards);
        const refs = engine.selectRelevantPrecedents(text, 4, profile.precedents);
        let spec = program;
        let llmStatus;
        let repairAttempts = 0;
        let latencyMs;
        let liveError;

        function mergeGuidance(output) {
          const next = { ...program };
          if (output.spatialIntent) next.spatialIntent = output.spatialIntent;
          if (output.spatialGrid) next.spatialGrid = output.spatialGrid;
          if (output.preferredStrategy) next.preferredStrategy = output.preferredStrategy;
          if (output.designReasoning) next.designReasoning = output.designReasoning;
          if (output.topologyGraph) next.topologyGraph = output.topologyGraph;
          return next;
        }

        function checkLiveSpec(candidateSpec) {
          const topo = candidateSpec.topologyGraph
            ? engine.validateTopologyGraph(candidateSpec.topologyGraph, candidateSpec)
            : { ok: false, issues: [{ code: 'topologyGraph', message: 'missing' }] };
          if (!topo.ok) return { ok: false, topo, solved: null };
          const solved = solve(candidateSpec);
          return { ok: solved.choices.length > 0, topo, solved };
        }

        if (live) {
          const t0 = performance.now();
          try {
            const raw = await live.floorplanProgram({ text }, AbortSignal.timeout(95000), profile);
            const output = programResponse(raw);
            if (output.status) throw Error('clarification');
            let currentSpec = mergeGuidance(output);
            let check = checkLiveSpec(currentSpec);
            if (check.ok) {
              spec = currentSpec;
              llmStatus = 'direct-pass';
            } else {
              let repairedOk = false;
              let prevProgram = output;
              for (let attempt = 1; attempt <= maxRepairRetries; attempt++) {
                if (!live.repairFloorplanProgram) break;
                repairAttempts = attempt;
                const diag = engine.formatRepairDiagnostics({
                  topology: check.topo,
                  feasibility: engine.checkProgramFeasibility(currentSpec),
                  failed_rules:
                    check.topo.ok && (!check.solved || !check.solved.choices.length)
                      ? [{ rule: 'hard_audit' }, ...(check.solved?.rejected?.values() ?? [])]
                      : [],
                });
                const fixedRaw = await live.repairFloorplanProgram(
                  { text, previousProgram: prevProgram, diagnostics: diag, attempt },
                  AbortSignal.timeout(60000),
                );
                const fixed = programResponse(fixedRaw);
                if (fixed.status) break;
                prevProgram = fixed;
                currentSpec = mergeGuidance(fixed);
                check = checkLiveSpec(currentSpec);
                if (check.ok) {
                  spec = currentSpec;
                  llmStatus = 'repaired-pass';
                  repairedOk = true;
                  break;
                }
              }
              if (!repairedOk) {
                const { topologyGraph, spatialGrid, ...safeBase } = currentSpec;
                spec = {
                  ...safeBase,
                  topologyGraph: engine.synthesizeProgramTopology(safeBase, undefined, safeBase.spatialIntent),
                };
                llmStatus = 'local-fallback';
              }
            }
          } catch (err) {
            liveError = err instanceof Error ? err.message : String(err);
            spec = program;
            llmStatus = 'error';
          } finally {
            latencyMs = Math.round(performance.now() - t0);
          }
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
          ...(llmStatus && { llmStatus, repairAttempts, latencyMs }),
          ...(liveError && { liveError }),
          ...diagnostics,
          weaknesses: [...(error > 0.03 ? ['area'] : []), ...(ged > 0 ? ['ged'] : []), ...missing],
        };
        return { ...row, score: aggregate([row]).score };
      }

      await Promise.all(
        Array.from({ length: Math.min(concurrency, selected.length) }, async () => {
          while (cursor < selected.length) {
            const idx = cursor++;
            rows[idx] = await evaluateOne(selected[idx]);
          }
        }),
      );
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
  const live = args.includes('--live');
  const limit = Number(flag('limit', '0')) || undefined;
  const concurrency = Number(flag('concurrency', live ? '6' : '1')) || 1;
  const maxRepairRetries = Number(flag('repair-retries', '1'));
  if (!['dev', 'test', 'all'].includes(split) || !Object.hasOwn(profiles, profile))
    throw Error('Unknown split or profile');
  if (live && !process.env.DEEPSEEK_API_KEY) throw Error('Live mode requires DEEPSEEK_API_KEY');
  const adapter = live ? createDeepSeekAdapter(process.env.DEEPSEEK_API_KEY) : undefined;
  await withEngine(async (evaluate) => {
    const report = { mode: live ? 'live' : 'offline', formula, profile };
    for (const key of split === 'all' ? ['dev', 'test'] : [split]) {
      const rows = await evaluate(key, profiles[profile], adapter, { limit, concurrency, maxRepairRetries });
      report[key] = aggregate(rows);
      const liveStats = summarizeLiveRows(rows);
      if (liveStats) report[key + 'Live'] = liveStats;
      if (key === 'dev') report.worstDev = worst(rows);
    }
    if (args.includes('--json')) console.log(JSON.stringify(report));
    else {
      console.log(report.mode, profile, formula);
      const { dev, test, devLive, testLive, worstDev } = report;
      console.table({ ...(dev && { Dev: dev }), ...(test && { Test: test }) });
      if (devLive || testLive) console.table({ ...(devLive && { DevLive: devLive }), ...(testLive && { TestLive: testLive }) });
      if (worstDev) console.log('Lowest five Dev', JSON.stringify(worstDev, null, 2));
    }
  });
}
