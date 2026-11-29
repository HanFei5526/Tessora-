import { useReducer, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { validateLayoutParameters, validatePolygon, validateTileSpec } from '@tessora/contracts';
import type { EvaluationResult, Point, Polygon } from '@tessora/contracts';
import { fixtures } from '@tessora/fixtures';
import { HybridRoomForm } from './hybrid-room-form';
import { PlanPreview } from './plan-preview';
import type { ShapeSelection } from './plan-preview';
import { runStudio } from './studio-engine';
import type { StudioResult } from './studio-engine';
import { openFixture, workspaceReducer } from './workspace';
import type { Draft } from './workspace';
import './styles.css';

type Drawing = { mode: 'rectangle' | 'polygon' | 'exclusion'; points: readonly Point[] };
const projectKey = 'tessora-alpha-studio-project-v1';
function newLocalId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

const areaFormatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });

function MetricList({ evaluations }: { evaluations: readonly EvaluationResult[] }) {
  if (!evaluations.length) return <p className="muted">当前计算未返回可展示的指标。</p>;
  const names: Readonly<Record<string, string>> = {
    'joint-mirror-deviation': '砖缝镜像', 'focus-full-tile-coverage': '重点区整砖覆盖',
    'reference-joint-distance': '砖缝对齐', 'min-rectangular-cut-width': '最小边砖宽',
  };
  return <dl className="metrics">{evaluations.map((item, index) => <div key={item.metricId + index}>
    <dt>{names[item.metricId] ?? item.metricId}</dt>
    <dd title={item.value.state === 'measured' ? undefined : item.value.reason}>{item.value.state === 'measured' ? areaFormatter.format(item.value.value) + (item.unit ? ' ' + item.unit : '') : {missing:'待设参考', 'not-applicable':'不适用', invalid:'输入无效', failed:'计算失败'}[item.value.state]}</dd>
  </div>)}</dl>;
}

function Workbench() {
  const [workspace, dispatch] = useReducer(workspaceReducer, undefined, () => {
    const defaults = openFixture(fixtures[0]);
    return { ...defaults, snapshotId: 'custom', draft: {
      ...defaults.draft,
      plan: { ...defaults.draft.plan, id: 'custom-plan', revision: 'empty', rooms: [], walls: [], openings: [], elements: [], connections: [] },
    } };
  });
  const [fixtureId, setFixtureId] = useState('');
  const [roomIndex, setRoomIndex] = useState(0);
  const [selection, setSelection] = useState<ShapeSelection | null>(null);
  const [vertex, setVertex] = useState(0);
  const [drawing, setDrawing] = useState<Drawing | undefined>({ mode: 'rectangle', points: [] });
  const [result, setResult] = useState<StudioResult>();
  const appliedResult = useRef<StudioResult>(undefined);
  const [candidates, setCandidates] = useState<readonly StudioResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const serial = useRef(0);
  const gridDrag = useRef<{ frame?: number; offset: Point }>(undefined);
  const { draft } = workspace;
  const room = draft.plan.rooms[roomIndex] ?? draft.plan.rooms[0];
  const focus = draft.plan.elements.find(item => item.id === 'studio-focus')?.footprint;
  const [focusStart, , focusEnd] = focus?.outer ?? [];
  const [viewingCandidate, setViewingCandidate] = useState(false);
  const target = selection?.kind === 'room'
    ? draft.plan.rooms.find(item => item.id === selection.id)?.boundary
    : draft.plan.elements.find(item => item.id === selection?.id)?.footprint;
  const selectedVertex = target?.outer[vertex];

  function clearResults() {
    ++serial.current;
    if (gridDrag.current?.frame !== undefined) cancelAnimationFrame(gridDrag.current.frame);
    gridDrag.current = undefined;
    setBusy(false);
    setResult(undefined);
    appliedResult.current = undefined;
    setCandidates([]);
    setViewingCandidate(false);
  }

  function edit(next: Draft) {
    clearResults();
    dispatch({ type: 'edit', draft: next });
    setStatus('');
  }

  function loadFixture(id: string) {
    const fixture = fixtures.find(item => item.id === id);
    if (fixture) {
      const next = openFixture(fixture).draft;
      edit(next);
      const firstRoom = next.plan.rooms[0];
      if (firstRoom) void compute(next, firstRoom.id, false);
    }
    else edit({ ...draft, plan: { ...draft.plan, id: 'custom-plan', revision: newLocalId(),
      rooms: [], walls: [], openings: [], elements: [], connections: [] } });
    setFixtureId(id);
    setRoomIndex(0);
    setSelection(null);
    setDrawing(fixture ? undefined : { mode: 'rectangle', points: [] });
  }

  function finishShape(tool: Drawing) {
    const { points, mode } = tool;
    if (mode !== 'exclusion' && room?.wallBoundary) {
      setStatus('此房间由墙体派生，请通过「编辑墙体模型」改变尺寸。');
      setDrawing(undefined);
      return;
    }
    const [a, b] = points;
    const outer: readonly Point[] = mode === 'rectangle' && a && b
      ? [a, [b[0], a[1]], b, [a[0], b[1]]] : points;
    const checked = validatePolygon({ outer, holes: [] });
    if (!checked.ok) {
      setStatus('请绘制至少三个不重复的顶点。矩形应有非零宽高。');
      if (mode === 'rectangle') setDrawing({ mode, points: [] });
      return;
    }
    const next = { ...draft.plan, revision: newLocalId() };
    if (mode === 'exclusion') {
      const element = { id: newLocalId(), footprint: checked.value, role: 'confirmed-exclusion' as const };
      const updated = { ...draft, plan: { ...next, elements: [...next.elements, element] } };
      edit(updated);
      if (room) void compute(updated, room.id, false, focus);
      setSelection({ kind: 'element', id: element.id });
    } else {
      const id = room?.id ?? newLocalId();
      const rooms = room
        ? next.rooms.map(item => item.id === id ? { ...item, boundary: checked.value } : item)
        : [{ id, boundary: checked.value }];
      const updated = { ...draft, plan: { ...next, rooms } };
      edit(updated);
      setSelection({ kind: 'room', id });
      void compute(updated, id, false, focus);
    }
    setVertex(0);
    setDrawing(undefined);
  }

  function appendPoint(point: Point) {
    if (!drawing) return;
    const next = { ...drawing, points: [...drawing.points, point] };
    setDrawing(next);
    if (next.mode === 'rectangle' && next.points.length === 2) finishShape(next);
  }

  function updateVertex(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selection || !target) return;
    if (selection.kind === 'room' && draft.plan.rooms.find(item => item.id === selection.id)?.wallBoundary) {
      setStatus('请编辑墙体模型。');
      return;
    }
    const data = new FormData(event.currentTarget);
    const point: Point = [Number(data.get('x')), Number(data.get('y'))];
    const checked = validatePolygon({ ...target, outer: target.outer.map((item, i) => i === vertex ? point : item) });
    if (!checked.ok) { setStatus('该坐标无效或与其他顶点重合。'); return; }
    const plan = { ...draft.plan, revision: newLocalId() };
    const spatialUpdate = selection.kind === 'room'
      ? { rooms: plan.rooms.map(item => item.id === selection.id ? { ...item, boundary: checked.value } : item) }
      : { elements: plan.elements.map(item => item.id === selection.id ? { ...item, footprint: checked.value } : item) };
    const updated = { ...draft, plan: { ...plan, ...spatialUpdate } };
    edit(updated);
    if (room) void compute(updated, room.id, false, updated.plan.elements.find(item => item.id === 'studio-focus')?.footprint);
  }

  async function calculate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!room) return;
    const data = new FormData(event.currentTarget);
    const read = (key: string) => Number(data.get(key));
    const tile = validateTileSpec({ ...draft.tile, widthMm: read('width'), heightMm: read('height') });
    const layout = validateLayoutParameters({
      ...draft.layout, jointMm: read('joint'), angleDegrees: read('angle'), offsetMm: [read('x'), read('y')],
    });
    if (!tile.ok || !layout.ok) { setStatus('请检查砖规格、砖缝、方向和偏移。'); return; }
    const focusInput = ['focus-x', 'focus-y', 'focus-width', 'focus-height'].map(key => String(data.get(key) ?? '').trim());
    let focusShape: Polygon | undefined;
    if (focusInput.some(Boolean)) {
      const [x, y, width, height] = focusInput.map(Number);
      if (focusInput.some(value => !value) || ![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
        setStatus('请填写重点区域的起点、宽度与高度，或清空全部字段。');
        return;
      }
      focusShape = { outer: [[x, y], [x + width, y], [x + width, y + height], [x, y + height]], holes: [] };
    }
    const unchangedFocus = JSON.stringify(focus) === JSON.stringify(focusShape);
    const otherElements = draft.plan.elements.filter(item => item.id !== 'studio-focus');
    const elements = focusShape
      ? [...otherElements, { id: 'studio-focus', footprint: focusShape, role: 'reference' as const }]
      : otherElements;
    const plan = unchangedFocus ? draft.plan : { ...draft.plan, revision: newLocalId(), elements };
    const next = { ...draft, plan, tile: tile.value, layout: layout.value };
    const optimize = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'optimize';
    edit(next);
    void compute(next, room.id, optimize, focusShape);
  }

  async function compute(next: Draft, roomId: string, optimize: boolean, focusShape?: Polygon) {
    const id = serial.current;
    setBusy(true);
    setStatus(optimize ? '正在比较真实铺贴方案…' : '正在计算真实铺贴…');
    try {
      const computed = await runStudio(next.plan, roomId, next.tile, next.layout, optimize, focusShape);
      if (id !== serial.current) return;
      appliedResult.current = computed.current;
      setResult(computed.current);
      setCandidates(computed.candidates);
      setStatus(optimize && !computed.candidates.length
        ? '已生成铺贴。当前目标没有可比较的候选方案。'
        : '已计算真实铺贴。可拖动砖面调整起铺位置。');
    } catch (error) {
      if (id === serial.current) setStatus('计算未完成。' + (error instanceof Error ? ' ' + error.message : ' 请重试。'));
    } finally {
      if (id === serial.current) setBusy(false);
    }
  }

  function moveGrid(delta: Point, phase: 'move' | 'end' | 'cancel') {
    if (!room || viewingCandidate) return;
    const roomId = room.id;
    const active = gridDrag.current;
    if (active?.frame !== undefined) cancelAnimationFrame(active.frame);
    const id = ++serial.current;
    if (phase === 'cancel') {
      gridDrag.current = undefined;
      setResult(appliedResult.current);
      return;
    }
    const drag = gridDrag.current ??= { offset: draft.layout.offsetMm };
    const offsetMm: Point = [
      Math.round(drag.offset[0] + delta[0]),
      Math.round(drag.offset[1] + delta[1]),
    ];
    const next = { ...draft, layout: { ...draft.layout, offsetMm } };
    setCandidates([]);
    async function preview() {
      try {
        const { current } = await runStudio(next.plan, roomId, next.tile, next.layout, false, focus);
        if (id !== serial.current) return;
        setResult(current);
        if (phase === 'end') {
          appliedResult.current = current;
          dispatch({ type: 'edit', draft: next });
        }
        setStatus('');
      } catch (error) {
        if (id !== serial.current) return;
        setResult(appliedResult.current);
        setStatus(error instanceof Error ? error.message : '无法更新铺贴位置。');
      }
    }
    if (phase === 'move') drag.frame = requestAnimationFrame(() => { void preview(); });
    else {
      gridDrag.current = undefined;
      void preview();
    }
  }

  function projectAction(action: 'save' | 'restore') {
    try {
      if (action === 'save') {
        localStorage.setItem(projectKey, JSON.stringify({ version: 1, fixtureId, draft }));
        setStatus('已将应用的空间与参数保存到此浏览器。');
        return;
      }
      const value = JSON.parse(localStorage.getItem(projectKey) ?? 'null') as null | { version: number; fixtureId: string; draft: Draft };
      if (value?.version !== 1 || !Array.isArray(value.draft.plan.rooms) || !validateTileSpec(value.draft.tile).ok
        || !validateLayoutParameters(value.draft.layout).ok) throw new Error();
      edit(value.draft);
      setFixtureId(value.fixtureId);
      setSelection(null);
      setRoomIndex(0);
      setDrawing(undefined);
      const restored = value.draft.plan.rooms[0];
      if (restored) void compute(value.draft, restored.id, false, value.draft.plan.elements.find(item => item.id === 'studio-focus')?.footprint);
      else setStatus('已恢复空白项目。');
    } catch { setStatus(action === 'save' ? '浏览器无法保存项目。' : '未找到可恢复的项目。'); }
  }

  function selectShape(next: ShapeSelection | null) {
    setSelection(next);
    setVertex(0);
    if (next?.kind === 'room' && next.id !== room?.id) {
      setRoomIndex(draft.plan.rooms.findIndex(item => item.id === next.id));
      clearResults();
      void compute(draft, next.id, false, focus);
    }
  }

  function applyCandidate(candidate: StudioResult) {
    ++serial.current;
    dispatch({ type: 'edit', draft: { ...draft, layout: candidate.layout } });
    appliedResult.current = candidate;
    setResult(candidate);
    setViewingCandidate(false);
    setStatus('候选方案已应用。');
  }

  function history(type: 'undo' | 'redo') {
    const restored = type === 'undo' ? workspace.past.at(-1) : workspace.future[0];
    if (!restored) return;
    clearResults();
    dispatch({ type });
    setSelection(null);
    setDrawing(undefined);
    setStatus('');
    const restoredRoom = restored.plan.rooms[roomIndex] ?? restored.plan.rooms[0];
    if (restoredRoom) void compute(restored, restoredRoom.id, false, restored.plan.elements.find(item => item.id === 'studio-focus')?.footprint);
  }

  const fixtureName = fixtures.find(item => item.id === fixtureId)?.name ?? '本地项目';
  const editedShape: Polygon | undefined = target;
  return (
    <>
      <header className="project-bar">
        <div className="identity"><span className="mark" aria-hidden="true" /><div><strong>Tessora</strong><span>Alpha Test Studio</span></div></div>
        <label className="project-select"><span className="sr-only">标准测试空间</span><select value={fixtureId} onChange={event => loadFixture(event.target.value)}>
          <option value="">自绘空间</option>
          {fixtures.map(item => <option key={item.id} value={item.id}>{item.id} · {item.name}</option>)}
        </select></label>
        <div className="project-actions">
          <button onClick={() => loadFixture('')}>新建</button>
          <button title="撤销" disabled={!workspace.past.length} onClick={() => history('undo')}>撤销</button>
          <button title="重做" disabled={!workspace.future.length} onClick={() => history('redo')}>重做</button>
          <button onClick={() => projectAction('restore')}>恢复</button>
          <button title="保存已应用的空间与参数" className="save" onClick={() => projectAction('save')}>保存</button>
        </div>
      </header>
      <main className="studio">
        <section className="canvas-area" aria-label="空间画布">
          <div className="canvas-tools" aria-label="绘制工具">
            <button aria-pressed={!drawing} onClick={() => setDrawing(undefined)}>选取</button>
            {([['rectangle', '矩形'], ['polygon', '多边形'], ['exclusion', '排除区']] as const).map(([mode, name]) =>
              <button key={mode} aria-pressed={drawing?.mode === mode} onClick={() => { setDrawing({ mode, points: [] }); setStatus(''); }}>{name}</button>,
            )}
            {drawing && drawing.mode !== 'rectangle' && <button disabled={drawing.points.length < 3} onClick={() => finishShape(drawing)}>完成绘制</button>}
          </div>
          <PlanPreview plan={draft.plan} name={fixtureName} selected={selection} roomId={room?.id}
            tiles={result?.tiles ?? []} drawing={drawing?.points} onAdd={appendPoint} onSelect={selectShape} onVertex={setVertex} onGridDrag={moveGrid} />
          <div className="canvas-label">
            <span>{drawing ? drawing.mode === 'rectangle' ? room ? '点击两个对角点，替换当前轮廓' : '点击两个对角点，绘制房间并计算铺贴' : '逐点点击画布，然后完成绘制' : !room ? '选择矩形或多边形，在空白画布绘制房间' : result && !viewingCandidate ? '拖动砖面，实时调整铺贴位置' : fixtureName}</span>
            <span>mm</span>
          </div>
        </section>
        <aside className="inspector" aria-label="参数与设计结果">
          <h1>{selection ? selection.kind === 'element' ? '排除区' : '空间轮廓' : '铺贴设计'}</h1>
          <HybridRoomForm key={room?.id + ':' + draft.plan.revision} plan={draft.plan} room={room}
            makeId={newLocalId} onError={setStatus} onApply={(plan, roomId) => {
              const next = { ...draft, plan };
              edit(next);
              setFixtureId('');
              setDrawing(undefined);
              setSelection({ kind: 'room', id: roomId });
              setVertex(0);
              setRoomIndex(plan.rooms.findIndex(item => item.id === roomId));
              void compute(next, roomId, false, focus);
            }} />
          {room?.wallBoundary && <p className="muted">墙体派生净尺寸：{areaFormatter.format(room.boundary.outer[1][0] - room.boundary.outer[0][0])} × {areaFormatter.format(room.boundary.outer[2][1] - room.boundary.outer[0][1])} mm</p>}
          <form onSubmit={calculate} className="section" key={JSON.stringify([draft.tile, draft.layout, focus])}>
            <h2>铺贴参数</h2>
            <div className="fields">
              <label>砖宽（mm）<input name="width" type="number" min="0.01" step="any" required defaultValue={draft.tile.widthMm} /></label>
              <label>砖长（mm）<input name="height" type="number" min="0.01" step="any" required defaultValue={draft.tile.heightMm} /></label>
              <label>砖缝（mm）<input name="joint" type="number" min="0" step="any" required defaultValue={draft.layout.jointMm} /></label>
              <label>方向（°，支持 0°）<input name="angle" type="number" step="any" required defaultValue={draft.layout.angleDegrees} /></label>
            </div>
            <details><summary>精确偏移</summary><div className="fields">
              <label>X（mm）<input name="x" type="number" step="any" required defaultValue={draft.layout.offsetMm[0]} /></label>
              <label>Y（mm）<input name="y" type="number" step="any" required defaultValue={draft.layout.offsetMm[1]} /></label>
            </div></details>
            <details><summary>重点区域</summary><div className="fields">
              <label>起点 X（mm）<input name="focus-x" type="number" step="any" defaultValue={focusStart?.[0]} /></label>
              <label>起点 Y（mm）<input name="focus-y" type="number" step="any" defaultValue={focusStart?.[1]} /></label>
              <label>宽（mm）<input name="focus-width" type="number" step="any" defaultValue={focusStart && focusEnd ? focusEnd[0] - focusStart[0] : undefined} /></label>
              <label>高（mm）<input name="focus-height" type="number" step="any" defaultValue={focusStart && focusEnd ? focusEnd[1] - focusStart[1] : undefined} /></label>
            </div></details>
            {!room && <p className="muted">先在画布画出房间，或从顶部选择标准测试空间。轮廓就绪后会自动计算。</p>}
            <div className="run-actions">
              <button className="primary" disabled={busy || !room} type="submit" value="calculate">计算铺贴</button>
              <button disabled={busy || !room} type="submit" value="optimize">优化方案</button>
            </div>
          </form>
          {editedShape && selectedVertex && !(selection?.kind === 'room' && room?.wallBoundary) && <form className="section" onSubmit={updateVertex} key={selection?.id + ':' + vertex + ':' + selectedVertex.join(',')}>
            <h2>对象顶点</h2>
            <label>当前顶点<select value={vertex} onChange={event => setVertex(Number(event.target.value))}>
              {editedShape.outer.map((_, i) => <option key={i} value={i}>{i + 1}</option>)}
            </select></label>
            <div className="fields">
              <label>X（mm）<input name="x" type="number" step="any" required defaultValue={selectedVertex[0]} /></label>
              <label>Y（mm）<input name="y" type="number" step="any" required defaultValue={selectedVertex[1]} /></label>
            </div>
            <button type="submit">应用坐标</button>
          </form>}
          <output className="status" aria-live="polite">{status}</output>
          {result && <section className="section results">
            <h2>{viewingCandidate ? '候选预览' : '设计结果'}</h2>
            {viewingCandidate && <button onClick={() => {
              setResult(appliedResult.current);
              setViewingCandidate(false);
            }}>返回已应用方案</button>}
            <p>{result.tiles.length} 个格位 · {areaFormatter.format(result.areaMm2 / 1e6)} m²</p>
            <MetricList evaluations={result.evaluations} />
            {candidates.length > 0 && <details open><summary>候选方案（{candidates.length}）</summary><p className="muted">{focus ? '依据重点区域整砖覆盖率' : '依据最小矩形边砖宽度'}比较最多 5 组起铺偏移。</p>
              {candidates.map((candidate, i) => <div className="candidate" key={candidate.id}>
                <strong>方案 {i + 1}</strong>
                <p>偏移 {candidate.layout.offsetMm.map(v => areaFormatter.format(v)).join(' / ')} mm</p>
                <MetricList evaluations={candidate.evaluations} />
                <div className="candidate-actions">
                  <button aria-pressed={result.id === candidate.id} onClick={() => { setResult(candidate); setViewingCandidate(true); }}>预览</button>
                  <button onClick={() => applyCandidate(candidate)}>应用</button>
                </div>
              </div>)}
            </details>}
          </section>}
          <details className="section advanced"><summary>高级工具</summary>
            <p className="muted">设计参考轴和 AI 工具待接入。</p>
            {result && <details><summary>几何证据</summary><ul className="evidence">{result.evaluations.flatMap(metric => metric.evidence).map((item, index) => <li key={index}>{item.kind} · {item.objectId}</li>)}</ul></details>}
            <p className="muted">引擎错误会显示在当前操作下方。</p>
          </details>
        </aside>
      </main>
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing workbench root.');
createRoot(root).render(<Workbench />);
