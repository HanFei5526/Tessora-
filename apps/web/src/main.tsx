import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { isCurrentResponse } from '@tessora/contracts';
import { fixtures } from '@tessora/fixtures';
import type { Fixture } from '@tessora/fixtures';
import { inspectFixtureStub } from './fixture-stub';
import './styles.css';

function Workbench() {
  const [selected, setSelected] = useState<Fixture>(fixtures[1]);
  const [status, setStatus] = useState('');
  function inspect() {
    const { plan, designRevision } = selected.input;
    const version = { requestId: crypto.randomUUID(), snapshotId: selected.id, spaceRevision: plan.revision, designRevision };
    const response = inspectFixtureStub({ version, input: plan });
    if (!isCurrentResponse(version, response.version)) return;
    setStatus(response.result.ok
      ? `测试接口已响应 · ${response.result.value.rooms} 个房间，${response.result.value.connections} 处连接`
      : response.result.issues.map(issue => issue.message).join(' '));
  }

  return (
    <>
      <header><div className="identity"><span className="mark" aria-hidden="true" /><strong>Tessora</strong><span>序格</span></div><span className="version">v0.1.0-alpha</span></header>
      <main>
        <h1>研发工作台</h1>
        <div className="workspace">
          <nav aria-label="标准夹具">
            <h2>标准夹具</h2>
            {fixtures.map(fixture => (
              <button key={fixture.id} aria-pressed={selected.id === fixture.id} onClick={() => { setSelected(fixture); setStatus(''); }}>
                <span>{fixture.id}</span>{fixture.name}
              </button>
            ))}
          </nav>
          <section className="detail" aria-labelledby="fixture-title">
            <span className="fixture-id">{selected.id}</span>
            <h2 id="fixture-title">{selected.name}</h2>
            <p>{selected.description}</p>
            <dl>
              <div><dt>房间</dt><dd>{selected.input.plan.rooms.length}</dd></div>
              <div><dt>坐标单位</dt><dd>mm</dd></div>
              <div><dt>房间面积基准</dt><dd>{selected.expected.roomAreaMm2 / 1000000} m²</dd></div>
              <div><dt>砖规格</dt><dd>{selected.tile.widthMm} × {selected.tile.heightMm} mm</dd></div>
            </dl>
            <div className="test-area">
              <button className="action" onClick={inspect}>调用测试替身</button>
              <output aria-live="polite">{status}</output>
            </div>
          </section>
        </div>
      </main>
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing workbench root.');
createRoot(root).render(<Workbench />);
