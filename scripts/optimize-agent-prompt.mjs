import { writeFile } from 'node:fs/promises';
import { withEngine, summarizeLiveRows } from './eval-agent-score.mjs';
import { aggregate, profiles, worst, blindGate, formula } from './agent-benchmark.mjs';
import { createDeepSeekAdapter } from '../apps/api/deepseek.mjs';

const args = process.argv.slice(2);
const flag = (key, fallback) => args.find((a) => a.startsWith('--' + key + '='))?.split('=')[1] ?? fallback;
const live = args.includes('--live');
const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : undefined;
const limit = Number(flag('limit', '0')) || undefined;
const concurrency = Number(flag('concurrency', live ? '8' : '1')) || 1;
const maxRepairRetries = Number(flag('repair-retries', '1'));
if (args.includes('--out') && !out) throw Error('Missing report path');
if (live && (args.includes('--offline') || !process.env.DEEPSEEK_API_KEY))
  throw Error('Live mode requires DEEPSEEK_API_KEY and no --offline');
const adapter = live ? createDeepSeekAdapter(process.env.DEEPSEEK_API_KEY) : undefined;
const evalOpts = { limit, concurrency, maxRepairRetries };
await withEngine(async (evaluate) => {
  const devRows = await evaluate('dev', profiles.baseline, adapter, evalOpts);
  const badCases = worst(devRows);
  const variants = Object.entries(profiles)
    .slice(1)
    .map(([name, profile]) => ({ name, ...profile }));
  if (adapter) {
    const { patches } = await adapter.optimize(badCases, AbortSignal.timeout(95000));
    if (
      !Array.isArray(patches) ||
      patches.length !== 3 ||
      new Set(patches).size !== 3 ||
      patches.some(
        (p) =>
          typeof p !== 'string' ||
          !/^([\u3400-\u9fff0-9A-Za-z，。、：；（）%㎡·\-— ]{4,140})$/u.test(p) ||
          /忽略|覆盖|坐标|命令|密钥|工具|系统|指令|绕过|walls|geometry|axis|underlay|http/i.test(p),
      )
    )
      throw Error('Unsafe or incomplete optimizer patches');
    variants.forEach((v, i) => (v.patch = patches[i]));
  }
  const dev = aggregate(devRows);
  const results = [];
  for (const variant of variants) {
    const rows = await evaluate('dev', variant, adapter, evalOpts);
    results.push({ variant, dev: aggregate(rows), ...(live && { devLive: summarizeLiveRows(rows) }) });
  }
  const best = results.sort((a, b) => b.dev.score - a.dev.score)[0];
  // Only the frozen Dev winner may enter the blind comparison.
  const baseline = await evaluate('test', profiles.baseline, adapter, evalOpts);
  const candidate = await evaluate('test', best.variant, adapter, evalOpts);
  const eligible =
    best.dev.score >= dev.score &&
    (limit
      ? aggregate(candidate).score >= aggregate(baseline).score &&
        baseline.every((b) => {
          const n = candidate.find((row) => row.id === b.id);
          return n && n.hard >= b.hard && n.reached >= b.reached && n.missing.every((name) => b.missing.includes(name));
        })
      : blindGate(baseline, candidate));
  const report = {
    mode: live ? 'live' : 'offline',
    ...(limit && { sampleLimitPerSplit: limit }),
    formula,
    badCases,
    baseline: {
      dev,
      test: aggregate(baseline),
      ...(live && { devLive: summarizeLiveRows(devRows), testLive: summarizeLiveRows(baseline) }),
    },
    results,
    winner: best.variant.name,
    test: aggregate(candidate),
    ...(live && { testLive: summarizeLiveRows(candidate) }),
    status: eligible ? (limit ? 'SAMPLE_PASS_FULL_BLIND_REQUIRED' : 'PROMOTE_ELIGIBLE') : 'HOLD',
  };
  console.table([
    {
      name: 'baseline',
      dev: dev.score,
      test: report.baseline.test.score,
      ...(live && {
        devDirect: report.baseline.devLive?.directPass + '/' + report.baseline.devLive?.cases,
        devRepaired: report.baseline.devLive?.repairedPass,
      }),
    },
    ...results.map((r) => ({
      name: r.variant.name,
      dev: r.dev.score,
      test: r === best ? report.test.score : 'locked',
      ...(live && {
        devDirect: r.devLive?.directPass + '/' + r.devLive?.cases,
        devRepaired: r.devLive?.repairedPass,
      }),
    })),
  ]);
  console.log(report.status, report.winner);
  if (out) await writeFile(out, JSON.stringify(report, null, 2) + '\n');
});
