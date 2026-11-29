import wasmUrl from './node_modules/clipper2-wasm/dist/es/clipper2z.wasm?url';
import { fixtures } from '@tessora/fixtures';
import { createNetSpatialEngine } from '@tessora/spatial';
import { createStraightCoverageEngine } from '@tessora/geometry';
import { createSpikeAdapter, spikePolicy } from './adapter.mjs';

const output = document.querySelector('#result');
if (!output) throw new Error('Missing probe output.');

try {
  const started = performance.now();
  const adapter = await createSpikeAdapter(wasmUrl);
  const initialized = performance.now();
  const fixture = fixtures[2];
  const spatial = createNetSpatialEngine(adapter);
  const domain = await spatial.buildDomain({ ...fixture.input, policyId: spikePolicy });
  if (!domain.ok) throw new Error(JSON.stringify(domain.issues));
  const engine = createStraightCoverageEngine(adapter);
  const layout = { ...fixture.layout, jointMm: 0, offsetMm: [-75, 125] } as const;
  const result = await engine.calculateCoverage({ domain: domain.value, tile: fixture.tile, layout });
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  const area = result.value.installedAreaMm2;
  if (Math.abs(area - fixture.expected.roomAreaMm2) >= 0.1) throw new Error('Unexpected F03 area: ' + area);
  output.textContent = JSON.stringify({
    status: 'passed', fixture: fixture.id, areaMm2: area, slots: result.value.tiles.length,
    wasmInitializationMs: initialized - started, domainAndCoverageMs: performance.now() - initialized,
  });
} catch (error) {
  output.textContent = JSON.stringify({ status: 'failed', detail: String(error) });
}
