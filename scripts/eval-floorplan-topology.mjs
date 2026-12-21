// Offline evaluation. Use the workspace TypeScript loader without starting an HTTP listener.
import { createServer } from 'vite';
import { performance } from 'node:perf_hooks';

const server = await createServer({
  configFile: false, appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }
});
try {
  const { generatePlanCandidates, evaluateTopologyAgainstPrecedents, extractPlanTopology, topologyGed } =
    await server.ssrLoadModule('/core/floorplan-gen/src/index.ts');
  const sides = ['north', 'south', 'east', 'west'];
  const scenarios = [
    ...[[6, 15, 2, 2], [15, 6, 2, 1], [10, 10, 2, 1], [12, 9, 3, 2]].map(([widthM, depthM, bedrooms, bathrooms]) =>
      ({ label: widthM + '×' + depthM, areaM2: widthM * depthM, bedrooms, bathrooms, planShape: 'rectangular', footprintM: { widthM, depthM } })),
    { label: 'L 庭院', areaM2: 155, bedrooms: 3, bathrooms: 2, planShape: 'l-shape', traits: ['courtyard'] },
    { label: 'U 庭院', areaM2: 180, bedrooms: 4, bathrooms: 3, planShape: 'u-shape', traits: ['courtyard'] },
    { label: '公寓', buildingType: 'apartment', areaM2: 100, bedrooms: 2, bathrooms: 1, planShape: 'rectangular' },
  ];
  const results = [];
  const timings = [];
  for (const { label, ...spec } of scenarios) for (const entryFacade of sides) {
    const p = { buildingType: 'detached', traits: [], ...spec, entryFacade };
    const [q] = generatePlanCandidates(p);
    const record = { label, entryFacade, ok: false, rect: p.planShape === 'rectangular' };
    results.push(record);
    if (!q) { console.error(label, entryFacade, '无解'); continue; }
    const graph = extractPlanTopology(q);
    const { metrics: m, plan, archetype: a } = q;
    const corners = new Map();
    for (const w of plan.walls.filter(w => w.thickness === 200)) for (const pt of w.axis) {
      const axis = w.axis[0][0] === w.axis[1][0] ? 1 : 2;
      corners.set(pt.join(), (corners.get(pt.join()) ?? 0) | axis);
    }
    const count = [...corners.values()].filter(x => x === 3).length;
    const pts = plan.walls.flatMap(w => w.axis);
    const footprint = Math.max(...pts.map(pt => pt[0])) * Math.max(...pts.map(pt => pt[1])) / 1e6;
    const pure = count === 4 && footprint === m.grossAreaM2 && a.rooms.filter(r => r.id !== 'L').every(r => r.boxes.length === 1);
    const ged = evaluateTopologyAgainstPrecedents(graph, p.buildingType);
    const ok = Object.values(q.audit.checks).every(Boolean) && q.topologyAudit.ok
      && graph.entryFacade === entryFacade && topologyGed(graph, q.topologyGraph).ged === 0
      && q.topologyAudit.metrics.ringLoopCount > 0 && ged.ged === q.topologyGed.ged
      && (record.rect ? pure : count === (p.planShape === 'l-shape' ? 6 : 8));
    Object.assign(record, {
      ok, pure, ged: ged.ged, normalized: ged.normalizedGed,
      error: Math.abs(m.netAreaM2 / p.areaM2 - 1), corridor: m.corridorRatio
    });
    if (!ok) console.error(label, entryFacade, count, q.topologyAudit.issues);
    const start = performance.now();
    for (let i = 0; i < 10; i++) evaluateTopologyAgainstPrecedents(graph, p.buildingType);
    timings.push((performance.now() - start) / 10);
  }
  function summary(label, rows) {
    const measured = rows.filter(r => r.ged !== undefined);
    const rect = rows.filter(r => r.rect);
    const mean = key => measured.reduce((s, r) => s + r[key], 0) / measured.length;
    const percent = n => (100 * n).toFixed(2) + '%';
    return {
      场景: label, 通过: rows.filter(r => r.ok).length + '/' + rows.length, 通过率: percent(rows.filter(r => r.ok).length / rows.length),
      GED: mean('ged').toFixed(2), 归一化: mean('normalized').toFixed(3), 净面积绝对误差: percent(mean('error')),
      走廊率: percent(mean('corridor')), 纯矩形率: rect.length ? percent(rect.filter(r => r.pure).length / rect.length) : '—'
    };
  }
  console.table([...scenarios.map(s => summary(s.label, results.filter(r => r.label === s.label))), summary('总计', results)]);
  console.log('同类先例检索平均耗时', (timings.reduce((s, v) => s + v, 0) / timings.length).toFixed(3), 'ms');
  if (results.some(r => !r.ok)) process.exitCode = 1;
} finally { await server.close(); }
