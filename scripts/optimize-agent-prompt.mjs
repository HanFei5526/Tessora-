import { writeFile } from 'node:fs/promises';
import { withEngine } from './eval-agent-score.mjs';
import { aggregate, profiles, worst, blindGate, formula } from './agent-benchmark.mjs';
import { createDeepSeekAdapter } from '../apps/api/deepseek.mjs';

const args = process.argv.slice(2);
const live = args.includes('--live');
const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : undefined;
if (args.includes('--out') && !out) throw Error('Missing report path');
if (live && (args.includes('--offline') || !process.env.DEEPSEEK_API_KEY))
  throw Error('Live mode requires DEEPSEEK_API_KEY and no --offline');
const adapter = live ? createDeepSeekAdapter(process.env.DEEPSEEK_API_KEY) : undefined;
await withEngine(async (evaluate) => {
  const devRows = await evaluate('dev', profiles.baseline, adapter);
  const badCases = worst(devRows);
  const variants = Object.entries(profiles)
    .slice(1)
    .map(([name, profile]) => ({ name, ...profile }));
  if (adapter) {
    const { patches } = await adapter.optimize(badCases, AbortSignal.timeout(55000));
    if (
      !Array.isArray(patches) ||
      patches.length !== 3 ||
      new Set(patches).size !== 3 ||
      patches.some(
        (p) =>
          typeof p !== 'string' ||
          !/^([\u3400-\u9fff，。、：； ]{4,120})$/u.test(p) ||
          /忽略|覆盖|坐标|命令|密钥|工具|系统|指令|绕过/.test(p),
      )
    )
      throw Error('Unsafe or incomplete optimizer patches');
    variants.forEach((v, i) => (v.patch = patches[i]));
  }
  const dev = aggregate(devRows);
  const results = [];
  for (const variant of variants)
    results.push({ variant, dev: aggregate(await evaluate('dev', variant, adapter)) });
  const best = results.sort((a, b) => b.dev.score - a.dev.score)[0];
  // Only the frozen Dev winner may enter the blind comparison.
  const baseline = await evaluate('test', profiles.baseline, adapter);
  const candidate = await evaluate('test', best.variant, adapter);
  const eligible = best.dev.score >= dev.score && blindGate(baseline, candidate);
  const report = {
    mode: live ? 'live' : 'offline',
    formula,
    badCases,
    baseline: { dev, test: aggregate(baseline) },
    results,
    winner: best.variant.name,
    test: aggregate(candidate),
    status: eligible ? 'PROMOTE_ELIGIBLE' : 'HOLD',
  };
  console.table([
    { name: 'baseline', dev: dev.score, test: report.baseline.test.score },
    ...results.map((r) => ({
      name: r.variant.name,
      dev: r.dev.score,
      test: r === best ? report.test.score : 'locked',
    })),
  ]);
  console.log(report.status, report.winner);
  if (out) await writeFile(out, JSON.stringify(report, null, 2) + '\n');
});
