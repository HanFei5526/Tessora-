import { recordFeedback, exportFeedback } from './floorplan-feedback';
import { useMemo, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createFloorPlanAgent, type FloorPlanRun } from '@tessora/ai';
import { clearRectangles, spatialConceptCatalog, traitLabels } from '@tessora/floorplan-gen';
import type {
  FloorPlanProposal,
  Polygon,
  LifestyleTrait,
  ResidentialProgram,
  RoomBudgetKey,
  ToolPermission,
} from '@tessora/contracts';
import { axis, bounds } from './building';
import { workspaceVersion, type Workspace } from './workspace';
import { StudioIcon } from './studio-icon';
import { compareResidence, householdReview } from './household-review';
import { PlanFixtures } from './plan-fixtures';
import { Projection } from './projection';
import './floorplan-panel.css';

const permissions = new Set<ToolPermission>(['L1-read', 'L2-analyze', 'L3-propose']);
const types = { detached: '独栋住宅', apartment: '集合公寓' };
const percent = (n: number) => (100 * n).toFixed(1) + '%';

async function requestProgram(payload: object, repair=false) {
  const response = await fetch('/api/copilot/' + (repair ? 'floorplan-repair' : 'floorplan-program'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(100000),
    redirect: 'error',
  }).catch((error) => {
    throw Error(error?.name === 'TimeoutError' ? 'timeout' : 'provider-unavailable');
  });
  const data = await response.json().catch(() => undefined);
  if (!response.ok) throw Error(data?.code);
  if (!data?.program) throw Error('invalid-response');
  return data.shapeRepair ? data : data.program;
}

function compare(candidates: readonly FloorPlanProposal[]) {
  const range = (get: (p: FloorPlanProposal) => number, unit: string) => {
    const values = candidates.map(get);
    const low = Math.min(...values),
      high = Math.max(...values);
    return low.toFixed(1) + (low.toFixed(1) === high.toFixed(1) ? '' : '–' + high.toFixed(1)) + unit;
  };
  return (
    '净面积 ' +
    range((c) => c.metrics.netAreaM2, ' ㎡') +
    '，走廊占比 ' +
    range((c) => 100 * c.metrics.corridorRatio, '%') +
    '，有窗房间面积占比 ' +
    range((c) => 100 * c.metrics.daylightRatio, '%') +
    '。'
  );
}

function ringAreaM2(outer: Polygon['outer']) {
  return (
    Math.abs(
      outer.reduce((s, [x, y], i) => {
        const [a, b] = outer[(i + 1) % outer.length];
        return s + x * b - y * a;
      }, 0) / 2,
    ) / 1e6
  );
}

function PlanLabel({ boundary, name, garden }: { boundary: Polygon; name: string; garden?: boolean }) {
  // Fit the entire label rectangle, including its height, inside a net polygon.
  const boxes = clearRectangles(boundary);
  const size = (b: (typeof boxes)[number]) => Math.min((b.w - 220) / (name.length * 1.12), (b.h - 220) / 2.2);
  const box = boxes.sort((a, b) => size(b) - size(a) || b.w * b.h - a.w * a.h)[0];
  if (!box || size(box) <= 0) return null;
  const fs = Math.min(460, Math.max(220, size(box)));
  const cx = box.x + box.w / 2;
  const cy = -box.y - box.h / 2;
  const m2 = ringAreaM2(boundary.outer);
  return (
    <g
      textAnchor="middle"
      dominantBaseline="central"
      paintOrder="stroke"
      stroke="#ffffff"
      strokeWidth={Math.round(fs * 0.28)}
      strokeLinejoin="round"
    >
      <text x={cx} y={garden ? cy : cy - fs * 0.56} fill={garden ? '#305b3e' : '#1f2329'} fontWeight={600} fontSize={fs}>
        {name}
      </text>
      {!garden && (
        <text x={cx} y={cy + fs * 0.56} fill="#3a4048" fontSize={fs * 0.84}>
          {m2.toFixed(1)} m²
        </text>
      )}
    </g>
  );
}

function MiniPlan({ proposal,items,walk }: {
  proposal:FloorPlanProposal;
  items:ReturnType<typeof householdReview>['items'];
  walk?:ReturnType<typeof householdReview>['walks'][number];
}) {
  const {plan,archetype,courtyards,details}=proposal;
  const { w, h } = bounds([...plan.walls.flatMap((w) => w.axis), ...courtyards.flatMap((c) => c.boundary.outer)]);
  return (
    <svg
      viewBox={[-340, -h - 340, w + 680, h + 680].join(' ')}
      role="img"
      aria-label={archetype.name + '平面图，北向上'}
      style={{ background: '#ffffff' }}
    >
      <g transform="scale(1,-1)">
        {courtyards.map((c, i) => (
          <polygon key={i} points={c.boundary.outer.join(' ')} fill="#f3f6f1" stroke="#b9c3b6" strokeWidth={30} />
        ))}
        {plan.rooms.map((r) => (
          <polygon key={r.id} points={r.boundary.outer.join(' ')} fill="#ffffff" />
        ))}
      </g>
      <g>
        <PlanFixtures plan={plan} details={details} />
        {items.map((item) => (
          <Projection key={item.id} item={item} />
        ))}
      </g>
      <g transform="scale(1,-1)">
        {plan.walls.map(({ id, axis: [a, b], thickness }) => (
          <line
            key={id}
            x1={a[0]}
            y1={a[1]}
            x2={b[0]}
            y2={b[1]}
            stroke="#5c6066"
            strokeWidth={thickness}
            strokeLinecap="square"
          />
        ))}
        {[...plan.openings, ...(plan.windows ?? [])].map((o) => {
          const host = plan.walls.find((v) => v.id === o.wallId)!;
          const { point } = axis(host),
            [x, y] = point(o.spanMm[0], 0),
            [u, v] = point(o.spanMm[1], 0);
          const d = details[o.id];
          const sign = d?.flip ? -1 : 1;
          const f = d?.frame ?? 45;
          const width = o.spanMm[1] - o.spanMm[0];
          const isPortal = !('sillMm' in o) && o.id.startsWith('portal-');
          const doubleLeaf = !('sillMm' in o) && !isPortal && width >= 1600;
          const radius = width - 2 * f;
          const leaf = radius / 2;
          const hinge = d?.reverse ? o.spanMm[1] - f : o.spanMm[0] + f;
          const normal = (sign * host.thickness) / 2;
          const pivot = point(hinge, normal);
          const tip = point(hinge, normal + sign * radius);
          const closed = point(hinge + (d?.reverse ? -radius : radius), normal);
          const leftPivot = point(o.spanMm[0] + f, normal);
          const leftTip = point(o.spanMm[0] + f, normal + sign * leaf);
          const rightPivot = point(o.spanMm[1] - f, normal);
          const rightTip = point(o.spanMm[1] - f, normal + sign * leaf);
          const midClosed = point((o.spanMm[0] + o.spanMm[1]) / 2, normal);
          return (
            <g key={o.id} stroke="#ffffff" strokeWidth={host.thickness + 24}>
              <line x1={x} y1={y} x2={u} y2={v} />
              {!('sillMm' in o) && !isPortal && !doubleLeaf && (
                <g fill="none">
                  <path d={['M', pivot, 'L', tip].join(' ')} stroke="#7d838b" strokeWidth={46} />
                  <path
                    d={['M', tip, 'A', radius, radius, 0, 0, !!d?.reverse !== !!d?.flip ? 1 : 0, closed].join(' ')}
                    stroke="#a0a6af"
                    strokeWidth={26}
                  />
                </g>
              )}
              {doubleLeaf && (
                <g fill="none">
                  <path
                    d={['M', leftPivot, 'L', leftTip, 'M', rightPivot, 'L', rightTip].join(' ')}
                    stroke="#7d838b"
                    strokeWidth={46}
                  />
                  <path
                    d={[
                      'M', leftTip, 'A', leaf, leaf, 0, 0, d?.flip ? 1 : 0, midClosed,
                      'M', rightTip, 'A', leaf, leaf, 0, 0, d?.flip ? 0 : 1, midClosed,
                    ].join(' ')}
                    stroke="#a0a6af"
                    strokeWidth={26}
                  />
                </g>
              )}
              {'sillMm' in o && (
                <g>
                  <line x1={x} y1={y} x2={u} y2={v} stroke="#737880" strokeWidth={host.thickness + 34} />
                  <line x1={x} y1={y} x2={u} y2={v} stroke="#ffffff" strokeWidth={host.thickness - 24} />
                  <line x1={x} y1={y} x2={u} y2={v} stroke="#7b8088" strokeWidth={28} />
                </g>
              )}
            </g>
          );
        })}
      </g>
      {plan.rooms.map((r) => (
        <PlanLabel key={r.id} name={r.name ?? r.id} boundary={r.boundary} />
      ))}
      {courtyards.map((c, i) => (
        <PlanLabel key={i} name={c.name} boundary={c.boundary} garden />
      ))}
      {walk && walk.points.length>0 && <g transform="scale(1,-1)" fill="#097a6e" stroke="white" strokeWidth={22}>
        <polyline points={walk.points.join(' ')} fill="none" stroke="white" strokeWidth={95}/>
        <polyline points={walk.points.join(' ')} fill="none" stroke="#097a6e" strokeWidth={60} strokeDasharray="135 42"/>
        <circle cx={walk.points[0][0]} cy={walk.points[0][1]} r={100} fill="white" stroke="#097a6e" strokeWidth={40}/>
        <circle cx={walk.points.at(-1)![0]} cy={walk.points.at(-1)![1]} r={115}/>
      </g>}
    </svg>
  );
}

function ReviewPlan({ q }: { q: FloorPlanProposal }) {
  const { items, walks, seats, review, issues } = useMemo(() => householdReview(q), [q]);
  const card = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState('');
  const walk = walks.find((w) => w.name === selected);
  const pts = q.plan.walls.flatMap((w) => w.axis);
  const size = [0, 1].map((i) => (Math.max(...pts.map((p) => p[i])) + 200) / 1000);
  function exportReview() {
    const svg = card.current?.querySelector('svg')?.cloneNode(true) as SVGSVGElement | undefined;
    if (!svg) return;
    svg.setAttribute('width', '1600');
    svg.setAttribute('height', String(Math.round((1600 * svg.viewBox.baseVal.height) / svg.viewBox.baseVal.width)));
    for (const g of svg.querySelectorAll('.plan-fixtures,.furnish')) g.setAttribute('stroke-width', '20');
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
    const a = document.createElement('a');
    a.download = q.plan.id + '-' + (selected || '平面') + '.svg';
    a.href = url;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <div className="fp-review" ref={card}>
      <MiniPlan proposal={q} items={items} walk={walk} />
      <div className="fp-walks" aria-label="住户流线">
        {walks.map((w) => (
          <button
            key={w.name}
            type="button"
            aria-pressed={selected === w.name}
            onClick={() => setSelected(w.name === selected ? '' : w.name)}
          >
            {w.name}
            {!w.points.length ? ' · 待核' : ''}
          </button>
        ))}
      </div>
      <p aria-live="polite">
        {walk
          ? walk.points.length
            ? !walk.lengthMm
              ? '两处接近区相邻，需核对实际使用净空。'
              : walk.name + ' · 公共区路径约 ' + (walk.lengthMm / 1000).toFixed(1) + ' m，实心点为终点'
            : '当前门扇与家具条件下未找到路径，请复核。'
          : '选择日常活动，在图上查看路径。'}
      </p>
      <small>
        外墙范围 {size.join(' × ')} m · 餐椅 {seats} 把 · 三件卫浴试排{' '}
        {review.baths.filter((b) => b.layout?.shower).length} 间
      </small>
      {issues.map((msg) => (
        <p className="fp-risk" key={msg}>
          {msg}
        </p>
      ))}
      <details>
        <summary>空间关系与检查依据</summary>
        <button onClick={exportReview}>保存当前审图 SVG</button>
        {review.observations.map((msg) => (
          <p key={msg}>{msg}</p>
        ))}
        {review.lessons.map(([id, idea]) => (
          <p key={id}>
            参考图 {id} · {idea}
          </p>
        ))}
        <p>
          按公共区门口或家具近旁估算，100 mm 网格，预留半宽 {q.axiomPlan.constraints.accessible ? 400 : 250}{' '}
          mm。计入已摆家具与打开的门扇。未模拟卧室内部、拉椅、轮椅转弯及多人交会。
        </p>
        <p>
          参考 GB 55038-2025 第 4.1.4、4.1.6、4.1.14
          条初筛部分面积、洁具和门宽。通行净宽、采光通风、设备安装及地方要求需专业复核。
        </p>
      </details>
    </div>
  );
}

function Reasoning({ proposal: p }: { proposal: FloorPlanProposal }) {
  const { circulationSummary: paths, architecturalRationale: rationale } = p;
  const route = (ids: readonly string[]) =>
    ids.map((id) => p.plan.rooms.find((r) => r.id === id)?.name).join(' → ');
  const levels = { priority: '优先参考', standard: '参考' };
  return (
    <details className="fp-reasoning">
      <summary>需求拆解 · 流线策略 · 算法推演</summary>
      <h4>1 · 需求拆解</h4>
      {p.requirements.map((r) => (
        <div key={r.key}>{r.label}</div>
      ))}
      <h4>2 · 空间与流线策略匹配</h4>
      <div>{p.strategy}</div>
      <div>公共动线 · {route(paths.public)}</div>
      <div>家务动线 · {route(paths.domestic)}</div>
      {paths.private.map((ids) => (
        <div key={ids.join()}>私密动线 · {route(ids)}</div>
      ))}
      <details>
        <summary>建筑手法参考</summary>
        {p.axiomPlan.axioms.map((a) => (
          <div className="fp-rule" key={a.id}>
            <strong>{a.name}</strong> · {levels[a.level]}
            <div>{a.directives.join('。')}</div>
            <small>{a.precedents.join(' / ')}</small>
          </div>
        ))}
      </details>
      <h4>3 · 算法推演</h4>
      <ul>
        {p.changes.map((change, i) => (
          <li key={i}>{change}</li>
        ))}
      </ul>
      <div>{rationale.daylight}</div>
      <div>{rationale.furniture}</div>
      <small>
        门扇干涉 {p.audit.swingCollisions} 处 · 碎窗 {p.audit.fragmentedWindows} 处 · 共轴门对{' '}
        {p.metrics.sightAxes.length} 组
      </small>
    </details>
  );
}

const budgetNames: Record<RoomBudgetKey, string> = {
  master: '主卧', living: '起居厅', dining: '餐厅', kitchen: '厨房',
  secondaryBedroom: '次卧', study: '书房', bathroom: '卫浴',
};

function actualArea(c: FloorPlanProposal, key: RoomBudgetKey) {
  const areas = c.metrics.rooms.filter(({ id, role }) =>
    key === 'master' ? id === 'A' : key === 'secondaryBedroom' ? role === 'bedroom' && id !== 'A' : role === key,
  ).map(r => r.areaM2.toFixed(1));
  return areas.join(' / ') || '—';
}

function DesignReasoning({ design, program, candidates }: {
  design: NonNullable<ResidentialProgram['designReasoning']>;
  program: ResidentialProgram;
  candidates: readonly FloorPlanProposal[];
}) {
  const budgets = design.roomBudgetsM2;
  const open = candidates[0].axiomPlan.constraints.kitchen === 'open';
  const mergedKeys = new Set<RoomBudgetKey>(open ? ['living', 'dining', 'kitchen'] : ['living', 'dining']);
  const mergedTarget = (budgets.living ?? 0) + (budgets.dining ?? 0) + (open ? (budgets.kitchen ?? 0) : 0);
  const keys = (Object.keys(budgetNames) as RoomBudgetKey[]).filter(k => budgets[k] !== undefined);
  const shapeText = program.planShape === 'rectangular' ? '规整矩形' : program.planShape === 'l-shape' ? 'L 型' : program.planShape === 'u-shape' ? 'U 型围院' : '';
  return (
    <section className="fp-design" aria-label="DeepSeek 建筑设计推理与空间模拟">
      <div>
        <h3>
          DeepSeek 建筑设计推理与空间模拟
          {(shapeText || program.footprintM) && (
            <small>
              {[shapeText, program.footprintM && `${program.footprintM.widthM} × ${program.footprintM.depthM} m`].filter(Boolean).join(' · ')}
            </small>
          )}
        </h3>
        {!!design.spatialSimulation?.length && (
          <>
            <strong>空间组织与邻接模拟</strong>
            <ul>{design.spatialSimulation.map(step => <li key={step}>{step}</li>)}</ul>
          </>
        )}
        <p><strong>功能布局</strong>　{design.summary}</p>
        <p><strong>生活流线</strong>　{design.circulationPlan}</p>
        <strong>参考案例</strong>
        <ul>{design.referencedPrecedents.map(ref => <li key={ref}>{ref}</li>)}</ul>
      </div>
      <div>
        <table>
          <caption>功能面积预算与实算净面积（㎡）</caption>
          <thead><tr>
            <th scope="col">房间</th><th scope="col">目标</th>
            {candidates.map((c, i) => <th key={c.plan.id} scope="col">方案 {i + 1}</th>)}
          </tr></thead>
          <tbody>
            {keys.map(k => (
              <tr key={k}>
                <th scope="row">{budgetNames[k]}</th><td>{budgets[k]}</td>
                {candidates.map(c => <td key={c.plan.id}>
                  {mergedKeys.has(k) ? '开放合厅' : actualArea(c, k)}
                </td>)}
              </tr>
            ))}
            {mergedTarget > 0 && (
              <tr>
                <th scope="row">{open ? '客餐厨厅' : '客餐厅'}</th>
                <td>{mergedTarget.toFixed(1)}</td>
                {candidates.map(c => <td key={c.plan.id}>{actualArea(c, 'living')}</td>)}
              </tr>
            )}
          </tbody>
        </table>
        <small>目标按单间估算。门厅、客厅、餐厅与开放走廊段无墙连通（靠家具与动线分区），实算按连续开放区净面积列出。</small>
      </div>
    </section>
  );
}

export function FloorPlanPanel(props: { workspace: Workspace; apply: (proposal: FloorPlanProposal) => void }) {
  const latest = useRef(props);
  latest.current = props;
  const request = useRef(0);
  const [agent] = useState(() =>
    createFloorPlanAgent({
      version: () => workspaceVersion(latest.current.workspace, 'floorplan-' + request.current),
      allowed: () => permissions,
      interpret: text => requestProgram({text}),
      onTelemetry: recordFeedback,
      repair: payload => requestProgram(payload,true),
      apply: (p) => latest.current.apply(p),
    }),
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('');
  const [gateway, setGateway] = useState(false);
  const [connection, setConnection] = useState('');
  const [checking, setChecking] = useState(false);
  const probe = useRef(0);
  async function openPanel() {
    dialog.current?.showModal();
    const id = ++probe.current;
    setGateway(false);
    setChecking(true);
    setConnection('正在检测本地网关…');
    try {
      const response = await fetch('/api/copilot/status', {
        signal: AbortSignal.timeout(3000),
        redirect: 'error',
      });
      const data = await response.json();
      if (!response.ok || typeof data?.configured !== 'boolean') throw Error();
      if (id !== probe.current) return;
      setGateway(data.configured);
      setConnection(data.configured ? 'DeepSeek 已连接' : 'DeepSeek 未配置');
    } catch {
      if (id === probe.current) setConnection('网关离线');
    } finally {
      if (id === probe.current) setChecking(false);
    }
  }
  const [program, setProgram] = useState<ResidentialProgram>({
    buildingType: 'detached',
    areaM2: 145,
    bedrooms: 3,
    bathrooms: 2,
    traits: [],
  });
  const [busy, setBusy] = useState(false);
  const [run, setRun] = useState<FloorPlanRun>();
  const [message, setMessage] = useState('');
  useEffect(() => () => agent.cancel(), [agent]);
  useEffect(() => {
    if (run?.state === 'ready') for (const c of run.candidates) agent.preview(run.version, c.plan.id);
  }, [agent, run]);
  function reset() {
    request.current++;
    agent.cancel();
    setBusy(false);
    setRun(undefined);
    setMessage('');
  }
  function change(patch: Partial<ResidentialProgram>) {
    reset();
    setProgram({ ...program, ...patch });
  }
  async function generate(fromText: boolean) {
    reset();
    const id = request.current;
    setBusy(true);
    const response = await agent.run(fromText ? { text, gateway } : { program });
    if (id !== request.current) return;
    setBusy(false);
    if(response.state==='ready') {
      const candidates=response.candidates.map(q=>({q,cost:compareResidence(q)}))
        .sort((a,b)=>a.cost-b.cost).map(v=>v.q);
      setRun({...response,candidates});
    } else setRun(response);
    if (response.program) {
      // Manual regeneration only uses editable fields, never stale model guidance.
      const { preferredStrategy, designReasoning, spatialGrid, topologyGraph, ...editable } = response.program;
      setProgram(editable);
    }
    if (response.gatewayFailed) setConnection('网关请求失败');
    else if (fromText && gateway && response.state !== 'cancelled') setConnection('DeepSeek 已连接');
    setMessage(response.message ?? (response.state === 'cancelled' ? '工程已变化，请重新生成。' : ''));
  }
  return (
    <>
      <button className="fp-launch" onClick={() => void openPanel()}>
        <StudioIcon name="sparkle" />
        AI 户型生成
      </button>
      {createPortal(
        <dialog
          ref={dialog}
          className="fp-dialog"
          aria-labelledby="fp-title"
          onClose={() => {
            probe.current++;
            reset();
          }}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <header>
            <h2 id="fp-title">AI 户型生成</h2>
            <button type="button" className="fp-feedback" title="仅导出本机匿名统计 JSONL" onClick={exportFeedback}>导出反馈</button>
            <button type="button" aria-label="关闭户型生成" onClick={() => dialog.current?.close()}>
              ×
            </button>
          </header>
          <div className="fp-entry">
            <div>
              <label>
                居住需求
                <textarea
                  maxLength={1800}
                  value={text}
                  placeholder={
                    gateway
                      ? '例如，一家四口，父母偶住，常聚餐、在家办公，想要 150 平带院独栋'
                      : '例如，145 平米独栋，三室两卫，有庭院，居家办公'
                  }
                  onChange={(e) => {
                    reset();
                    setText(e.target.value);
                  }}
                />
              </label>
              <div className="fp-actions">
                <select
                  aria-label="解析模式"
                  value={gateway ? 'gateway' : 'local'}
                  onChange={(e) => {
                    reset();
                    probe.current++;
                    setChecking(false);
                    setConnection('');
                    setGateway(e.target.value === 'gateway');
                  }}
                >
                  <option value="local">离线解析</option>
                  <option value="gateway">DeepSeek 网关</option>
                </select>
                <button disabled={!text.trim() || busy || checking} onClick={() => void generate(true)}>
                  按描述生成
                </button>
              </div>
              <small>
                {connection && <strong>{connection} · </strong>}
                {gateway
                  ? '模型将收到需求和公共案例，修复时附上策划与检查结果。请勿填写隐私或工程数据。'
                  : '离线识别中英文面积、卧室数、卫浴数及生活习惯。'}
              </small>
            </div>
            <div>
              <div className="fp-fields">
                <label>
                  {program.footprintMode==='fit'?'外框面积 (㎡)':'目标净面积 (㎡)'}
                  <input
                    type="number"
                    min="50"
                    max="240"
                    value={program.areaM2 || ''}
                    onChange={(e) => change({ areaM2: Number(e.target.value),...(program.footprintMode?{footprintMode:'limit' as const}:{}) })}
                  />
                </label>
                {(['bedrooms', 'bathrooms'] as const).map((k) => (
                  <label key={k}>
                    {k === 'bedrooms' ? '卧室' : '卫生间'}
                    <select value={program[k]} onChange={(e) => change({ [k]: Number(e.target.value) })}>
                      {[1, 2, 3, 4].slice(0, k === 'bedrooms' ? 4 : 3).map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                ))}
                <label>
                  住宅类型
                  <select
                    value={program.buildingType}
                    onChange={(e) =>
                      change({ buildingType: e.target.value as ResidentialProgram['buildingType'] })
                    }
                  >
                    {Object.entries(types).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {program.footprintM && <p>宽深 {program.footprintM.widthM} × {program.footprintM.depthM} m · {program.footprintMode==='fit'?'按外墙上限回算净面积':program.footprintMode?'同时限制外墙与净面积':'比例参考'}
                <button onClick={()=>{reset();const {footprintM,footprintMode,...rest}=program;setProgram(rest)}}>解除宽深限制</button></p>}
              {program.buildingType==='detached' && <button aria-pressed={!!program.singleStorey} onClick={()=>change({singleStorey:!program.singleStorey})}>单层无楼梯</button>}
              <div className="fp-traits">
                {(Object.keys(traitLabels) as LifestyleTrait[]).map((t) => {
                  const active = program.traits.includes(t);
                  return (
                    <button
                      key={t}
                      aria-pressed={active}
                      onClick={() =>
                        change({ traits: active ? program.traits.filter((v) => v !== t) : [...program.traits, t] })
                      }
                    >
                      {traitLabels[t]}
                    </button>
                  );
                })}
              </div>
              <button className="fp-primary" disabled={busy} onClick={() => void generate(false)}>
                按参数生成
              </button>
            </div>
          </div>
          <div role="status">{busy ? '正在拆解需求并校验房间尺度…' : message}</div>
          {run?.gatewayFailed && (
            <button
              onClick={() => {
                reset();
                setGateway(false);
                setConnection('');
              }}
            >
              切换到离线解析
            </button>
          )}
          {run?.program && !!run.assumptions?.length && (
            <p className="fp-inference">
              <strong>请核对推断项</strong> ·{' '}
              {run.assumptions
                .map(
                  (k) =>
                    ({
                      areaM2: run.program!.areaM2 + ' ㎡',
                      bedrooms: run.program!.bedrooms + ' 间卧室',
                      bathrooms: run.program!.bathrooms + ' 间卫浴',
                      buildingType: types[run.program!.buildingType],
                      planShape:
                        run.program!.planShape === 'rectangular'
                          ? '规整矩形'
                          : run.program!.planShape === 'l-shape'
                            ? 'L 型'
                            : run.program!.planShape === 'u-shape'
                              ? 'U 型围院'
                              : '默认形态',
                      footprintM: run.program!.footprintM
                        ? `${run.program!.footprintM.widthM}×${run.program!.footprintM.depthM} m`
                        : '自由比例',
                      traits: run.program!.traits.map((t) => traitLabels[t]).join('、') || '未设生活偏好',
                    })[k],
                )
                .join('、')}
              。可修改上方参数后重新生成。
            </p>
          )}
          {run?.state === 'ready' && (
            <>
              {run.program?.designReasoning && (
                <DesignReasoning design={run.program.designReasoning} program={run.program} candidates={run.candidates} />
              )}
              <div className="fp-note">
                共 {run.candidates.length} 套 ·
                北向上，双线白框为窗，浅绿为室外空间。应用会替换当前户型、铺贴区与家具场景，可撤销。
              </div>
              <div className="fp-comparison">{compare(run.candidates)}</div>
              <div className="fp-results">
                {run.candidates.map((c, i) => {
                  const { archetype: a, metrics: m } = c;
                  return (
                    <article key={c.plan.id+'-'+request.current}>
                      <h3>方案 {i+1} · {c.conceptLabel ?? a.name}</h3>
                      <div className="fp-concept-tags">
                        {c.spatialConcept && (
                          <span className="fp-concept-pill">
                            {{
                              'island-core': '360°环形洄游',
                              'axial-gallery': '直线贯通轴',
                              'z-meander': 'Z型曲折线',
                              'light-slit': '十字光缝',
                              'service-poche': 'L型折线通厅',
                              'courtyard-pavilion': '围院折线亭',
                            }[c.spatialConcept]}
                          </span>
                        )}
                        <small>{c.plan.id.endsWith('-wing')?'分区变化 · ':''}{!c.plan.rooms.some(r=>r.id==='K')?'开放餐厨':c.plan.connections.filter(v=>v.rooms.includes('K')).length===1?'单门厨房':'双门厨房'}</small>
                      </div>
                      {c.topologyGraph && c.topologyAudit && c.topologyGed && (
                        <p title={`最接近的先例转译图 · ${c.topologyGed.matchedWork}`}>
                          {{ north: '北', south: '南', east: '东', west: '西' }[c.topologyGraph.entryFacade]}向入户
                          {' · '}{c.topologyAudit.ok ? '拓扑通过' : '拓扑待复核'}
                          {' · '}{c.topologyAudit.metrics.ringLoopCount} 条环路 · GED {c.topologyGed.ged}
                          {c.spatialGrid && ` · ${c.spatialGrid.cells.length}×${c.spatialGrid.cells[0].length} 气泡网格`}
                        </p>
                      )}
                      <ReviewPlan q={c} />
                      <dl>
                        {[
                          ['净面积', m.netAreaM2.toFixed(1) + ' ㎡'],
                          ['走廊率', percent(m.corridorRatio)],
                          ['有窗面积占比', percent(m.daylightRatio)],
                          [
                            c.courtyards[0]?.name === '檐廊' ? '檐廊' : '庭院',
                            m.courtyardAreaM2.toFixed(1) + ' ㎡',
                          ],
                        ].map(([label, value]) => (
                          <div key={label}>
                            <dt>{label}</dt>
                            <dd>{value}</dd>
                          </div>
                        ))}
                      </dl>
                      <p>
                        {c.strategy}

                      </p>
                      {c.spatialConcept && c.realLayerDirectives && (() => {
                        const spec = spatialConceptCatalog[c.spatialConcept];
                        const usePromptIntent = c.spatialIntent?.primaryConcept === c.spatialConcept;
                        return (
                          <details className="fp-layers">
                            <summary>三层设计推演（意象 → 真实约束 → 拓扑）</summary>
                            <p><strong>入口体验：</strong>{usePromptIntent ? c.spatialIntent!.arrivalExperience : spec.arrivalExperience}</p>
                            <p><strong>视线通轴：</strong>{usePromptIntent ? c.spatialIntent!.sightlineAxis : spec.sightlineAxis}</p>
                            <p><strong>空间趣味：</strong>{usePromptIntent ? c.spatialIntent!.spatialDelight : spec.spatialDelight}</p>
                            <ul>
                              {c.realLayerDirectives.guidanceNotes.map((note) => (
                                <li key={note}>{note}</li>
                              ))}
                            </ul>
                          </details>
                        );
                      })()}
                      <small className="fp-source">{c.architecturalRationale.precedents.join(' / ')}</small>
                      <button
                        className="fp-primary"
                        onClick={() => {
                          if (agent.confirm(run.version, c.plan.id, true)) dialog.current?.close();
                          else setMessage('预览已过期，请重新生成。');
                        }}
                      >
                        应用到画布
                      </button>
                      <Reasoning proposal={c} />
                      {c.spatialGrid && (
                        <details>
                          <summary>功能方块气泡图（北向上）</summary>
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: `repeat(${c.spatialGrid.cells[0].length}, minmax(0, 1fr))`,
                              gap: '3px',
                              marginTop: '6px',
                              fontSize: '11px',
                              textAlign: 'center',
                            }}
                          >
                            {c.spatialGrid.cells.flatMap((row, r) =>
                              row.map((tok, col) => {
                                const label =
                                  tok === 'G' ? '明廊' : tok === 'H' ? '环廊' : tok === 'OUT' ? '庭院' : a.rooms.find((rm) => rm.id === tok)?.name ?? tok;
                                const bg =
                                  tok === 'L' ? '#e8f0fb' : tok === 'G' || tok === 'H' ? '#eef1f5' : ['K', 'S', 'D', 'ST'].includes(tok) ? '#e3f0ed' : tok === 'OUT' ? '#e1f2de' : '#f4f2ec';
                                return (
                                  <span key={`${r}-${col}`} style={{ background: bg, padding: '4px 2px', borderRadius: '3px', border: '1px solid #d7dbe2' }}>
                                    {label}
                                  </span>
                                );
                              }),
                            )}
                          </div>
                        </details>
                      )}
                      <details>
                        <summary>房间尺寸与视线轴</summary>
                        <small>外墙轴线面积 {m.grossAreaM2.toFixed(2)} ㎡ · 净面外接尺寸 (mm)</small>
                        {m.rooms.map((r) => (
                          <div className="fp-line" key={r.id}>
                            <span>{c.plan.rooms.find((v) => v.id === r.id)?.name}</span>
                            <span>
                              {r.widthMm} × {r.depthMm} · {r.areaM2.toFixed(1)} ㎡
                            </span>
                          </div>
                        ))}
                        {m.sightAxes.map((s) => (
                          <div key={s.openingIds.join()}>共轴门距 {(s.lengthMm / 1000).toFixed(2)} m</div>
                        ))}
                      </details>
                    </article>
                  );
                })}
              </div>
              <small>
                {run.program?.footprintMode==='fit'?'已按外墙宽深上限回算室内净面积。':'目标面积按套内净面积计算，误差 ±3% 以内。'}
                仅供方案比较。预览中的厨卫符号用于空间复核，不代表设备施工图。
              </small>
            </>
          )}
        </dialog>,
        document.body,
      )}
    </>
  );
}
