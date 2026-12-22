// Offline post-furnishing regression. Match the baseline inputs, including legacy ratio-only footprints.
import { createServer } from 'vite';
const server = await createServer({
  configFile: false,
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
try {
  const { generatePlanCandidates: gen } = await server.ssrLoadModule('/core/floorplan-gen/src/index.ts');
  const { householdReview, compareResidence } = await server.ssrLoadModule('/apps/web/src/household-review.ts');
  const rows = [],
    bounded = [];
  for (const spec of [
    ...[
      [6, 15, 2, 2],
      [15, 6, 2, 1],
      [10, 10, 2, 1],
      [12, 9, 3, 2],
    ].map(([widthM, depthM, bedrooms, bathrooms]) => ({
      areaM2: widthM * depthM,
      bedrooms,
      bathrooms,
      planShape: 'rectangular',
      footprintM: { widthM, depthM },
    })),
    { areaM2: 155, bedrooms: 3, bathrooms: 2, planShape: 'l-shape', traits: ['courtyard'] },
    { areaM2: 180, bedrooms: 4, bathrooms: 3, planShape: 'u-shape', traits: ['courtyard'] },
    { buildingType: 'apartment', areaM2: 100, bedrooms: 2, bathrooms: 1, planShape: 'rectangular' },
  ])
    for (const entryFacade of ['north', 'south', 'east', 'west']) {
      const p = { buildingType: 'detached', traits: [], ...spec, entryFacade };
      if (p.footprintM) {
        const { widthM, depthM } = p.footprintM;
        const strict = gen({ ...p, footprintMode: 'fit' });
        for (const q of strict) {
          const points = q.plan.walls.flatMap((w) => w.axis);
          const extent = (i) => Math.max(...points.map((pt) => pt[i])) - Math.min(...points.map((pt) => pt[i])) + 200;
          if (extent(0) > widthM * 1000 || extent(1) > depthM * 1000) throw Error('Exceeded site ' + JSON.stringify(p));
        }
        if (!strict.length) throw Error('No bounded proposal ' + JSON.stringify(p));
        const first = strict.map((q) => ({ q, cost: compareResidence(q) })).sort((a, b) => a.cost - b.cost)[0].q;
        const { walks, seats, review } = householdReview(first);
        const missing = walks.filter((w) => !w.points.length).map((w) => w.name);
        bounded.push({
          site: widthM + '×' + depthM,
          entryFacade,
          choices: strict.length,
          seats,
          wc: review.baths.filter((b) => b.layout).length,
          baths: p.bathrooms,
          worktop: !!review.counter,
          unresolved: missing.join('、'),
        });
      }
      const choices = gen(p)
        .map((q) => ({ q, cost: compareResidence(q) }))
        .sort((a, b) => a.cost - b.cost);
      if (!choices.length) throw Error('No proposal ' + JSON.stringify(p));
      const { walks, seats, review } = householdReview(choices[0].q);
      const missing = walks.filter((w) => !w.points.length).map((w) => w.name);
      rows.push({
        target: p.footprintM?.widthM ?? p.planShape,
        entryFacade,
        choices: choices.length,
        wc: review.baths.filter((b) => b.layout).length,
        baths: p.bathrooms,
        worktop: !!review.counter,
        seats,
        paths: walks.length,
        unresolved: missing.join('、'),
      });
    }
  console.table(rows);
  console.log('全部路径找到', rows.filter((r) => !r.unresolved).length, '/', rows.length);
  console.log('另测外墙上限，生成且未越界', bounded.filter((r) => r.choices).length, '/', bounded.length);
  console.table(bounded);
  console.log('限定外墙后首选全部路径找到', bounded.filter((r) => !r.unresolved).length, '/', bounded.length);
  if (
    rows.some((r) => r.choices < 2) ||
    [...rows, ...bounded].some((r) => r.unresolved || r.wc !== r.baths || !r.worktop || r.seats < 2)
  )
    process.exitCode = 1;
} finally {
  await server.close();
}
