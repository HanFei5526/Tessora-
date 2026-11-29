import { useReducer, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { validateLayoutParameters, validateTileSpec } from '@tessora/contracts';
import type { Point } from '@tessora/contracts';
import { fixtures } from '@tessora/fixtures';
import type { Fixture } from '@tessora/fixtures';
import { PlanPreview } from './plan-preview';
import { editVertex, openFixture, runFixturePreview, workspaceReducer, workspaceVersion } from './workspace';
import type { Workspace, WorkspaceAction } from './workspace';
import './styles.css';

function readNumber(data: FormData, name: string): number {
  const value = data.get(name);
  return typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
}

interface WorkbenchEditorProps {
  readonly fixture: Fixture;
  readonly state: Workspace;
  readonly dispatch: (action: WorkspaceAction) => void;
}

function WorkbenchEditor({ fixture, state, dispatch }: WorkbenchEditorProps) {
  const [roomIndex, setRoomIndex] = useState(0);
  const [vertexIndex, setVertexIndex] = useState(0);
  const [vertexError, setVertexError] = useState('');
  const [parameterError, setParameterError] = useState('');
  const { draft, preview } = state;
  const room = draft.plan.rooms[roomIndex];
  const point = room.boundary.outer[vertexIndex];

  function applyVertex(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const position: Point = [readNumber(data, 'x'), readNumber(data, 'y')];
    // The viewport must remain usable for numeric drafts outside ordinary room dimensions.
    if (position.some(value => !Number.isFinite(value) || Math.abs(value) > 1e9)) {
      setVertexError('请输入 −1,000,000,000 至 1,000,000,000 毫米之间的坐标。');
      return;
    }
    const result = editVertex(draft, room.id, vertexIndex, position, 'app-space-' + (state.revision + 1));
    if (!result.ok) {
      setVertexError(result.issues[0].message);
      return;
    }
    setVertexError('');
    dispatch({ type: 'edit', draft: result.value });
  }

  function applyLayout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const tile = validateTileSpec({
      ...draft.tile,
      widthMm: readNumber(data, 'width'), heightMm: readNumber(data, 'height'),
    });
    const layout = validateLayoutParameters({
      ...draft.layout,
      jointMm: readNumber(data, 'joint'),
      offsetMm: [readNumber(data, 'offset-x'), readNumber(data, 'offset-y')],
      angleDegrees: readNumber(data, 'angle'),
    });
    if (!tile.ok || !layout.ok) {
      setParameterError('砖宽和砖长须大于零，砖缝须为非负数，方向和偏移须为有效数字。');
      return;
    }
    setParameterError('');
    dispatch({ type: 'edit', draft: { ...draft, tile: tile.value, layout: layout.value } });
  }

  async function inspect() {
    const version = workspaceVersion(state, crypto.randomUUID());
    dispatch({ type: 'run', version });
    try {
      const response = await runFixturePreview({ version, input: draft });
      dispatch({ type: 'response', response });
    } catch {
      dispatch({ type: 'response', response: { version, result: {
        ok: false, kind: 'failed', issues: [{ code: 'preview-failed', path: '', message: '测试替身调用失败，可再次尝试。' }],
      } } });
    }
  }

  function restoreEdit(type: 'undo' | 'redo') {
    setVertexError('');
    setParameterError('');
    dispatch({ type });
  }

  let status = '';
  if (preview.state === 'running') status = '正在校验已应用的输入…';
  if (preview.state === 'ready') status = preview.result.ok
    ? '测试接口已响应 · ' + preview.result.value.rooms + ' 个房间，' + preview.result.value.connections + ' 处连接'
    : preview.result.issues.map(issue => issue.message).join(' ');

  return (
    <section className="detail" aria-labelledby="fixture-title">
      <div className="detail-heading">
        <div><span className="fixture-id">{fixture.id}</span><h2 id="fixture-title">{fixture.name}</h2></div>
        <div className="history" aria-label="编辑历史">
          <button disabled={!state.past.length} onClick={() => restoreEdit('undo')}>撤销</button>
          <button disabled={!state.future.length} onClick={() => restoreEdit('redo')}>重做</button>
        </div>
      </div>
      <p className="description">{fixture.description}</p>
      <PlanPreview plan={draft.plan} name={fixture.name} activeRoom={room.id} />
      <div className="editors">
        <form className="editor" aria-labelledby="vertex-title" onSubmit={applyVertex}>
          <h3 id="vertex-title">轮廓顶点</h3>
          <div className="field-grid">
            <label>房间<select value={roomIndex} onChange={event => {
              setRoomIndex(Number(event.target.value));
              setVertexIndex(0);
              setVertexError('');
            }}>
              {draft.plan.rooms.map((item, index) => <option key={item.id} value={index}>{'房间 ' + (index + 1)}</option>)}
            </select></label>
            <label>顶点<select value={vertexIndex} onChange={event => {
              setVertexIndex(Number(event.target.value));
              setVertexError('');
            }}>
              {room.boundary.outer.map((_, index) => <option key={index} value={index}>{'顶点 ' + (index + 1)}</option>)}
            </select></label>
            <label>X 坐标（mm）<input key={room.id + ':' + vertexIndex + ':x:' + point[0]} aria-describedby="vertex-error" aria-invalid={Boolean(vertexError)} name="x" type="number" step="any" required defaultValue={point[0]} /></label>
            <label>Y 坐标（mm）<input key={room.id + ':' + vertexIndex + ':y:' + point[1]} aria-describedby="vertex-error" aria-invalid={Boolean(vertexError)} name="y" type="number" step="any" required defaultValue={point[1]} /></label>
          </div>
          <p id="vertex-error" className="field-error" role="alert">{vertexError}</p>
          <button className="secondary" type="submit">应用顶点</button>
        </form>
        <form className="editor" aria-labelledby="layout-title" onSubmit={applyLayout}>
          <h3 id="layout-title">铺贴参数</h3>
          <div className="field-grid" key={JSON.stringify([draft.tile, draft.layout])}>
            <label>砖宽（mm）<input name="width" aria-describedby="parameter-error" type="number" required min="0" step="any" defaultValue={draft.tile.widthMm} /></label>
            <label>砖长（mm）<input name="height" aria-describedby="parameter-error" type="number" required min="0" step="any" defaultValue={draft.tile.heightMm} /></label>
            <label>砖缝（mm）<input name="joint" aria-describedby="parameter-error" type="number" required min="0" step="any" defaultValue={draft.layout.jointMm} /></label>
            <label>方向（°）<input name="angle" aria-describedby="parameter-error" type="number" required step="any" defaultValue={draft.layout.angleDegrees} /></label>
            <label>X 偏移（mm）<input name="offset-x" aria-describedby="parameter-error" type="number" required step="any" defaultValue={draft.layout.offsetMm[0]} /></label>
            <label>Y 偏移（mm）<input name="offset-y" aria-describedby="parameter-error" type="number" required step="any" defaultValue={draft.layout.offsetMm[1]} /></label>
          </div>
          <p id="parameter-error" className="field-error" role="alert">{parameterError}</p>
          <button className="secondary" type="submit">应用参数</button>
        </form>
      </div>
      <div className="test-area">
        <button className="action" onClick={() => { void inspect(); }} disabled={preview.state === 'running'}>调用测试替身</button>
        <output aria-live="polite">{status}</output>
      </div>
    </section>
  );
}

function Workbench() {
  const [selected, setSelected] = useState<Fixture>(fixtures[1]);
  const [drafts, dispatch] = useReducer(
    (drafts: ReadonlyMap<string, Workspace>, event: { fixture: Fixture; action: WorkspaceAction }) => {
      const id = event.fixture.id;
      const previous = drafts.get(id) ?? openFixture(event.fixture);
      const next = workspaceReducer(previous, event.action);
      return next === previous ? drafts : new Map(drafts).set(id, next);
    },
    new Map<string, Workspace>(),
  );

  return (
    <>
      <header><div className="identity"><span className="mark" aria-hidden="true" /><strong>Tessora</strong><span>序格</span></div><span className="version">v0.1.0-alpha</span></header>
      <main>
        <h1>研发工作台</h1>
        <div className="workspace">
          <nav aria-label="标准夹具">
            <h2>标准夹具</h2>
            {fixtures.map(fixture => (
              <button key={fixture.id} aria-pressed={selected.id === fixture.id} onClick={() => setSelected(fixture)}>
                <span>{fixture.id}</span>{fixture.name}
              </button>
            ))}
          </nav>
          <WorkbenchEditor key={selected.id} fixture={selected} state={drafts.get(selected.id) ?? openFixture(selected)}
            dispatch={action => dispatch({ fixture: selected, action })} />
        </div>
      </main>
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing workbench root.');
createRoot(root).render(<Workbench />);
