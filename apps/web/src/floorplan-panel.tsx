import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createFloorPlanAgent, type FloorPlanRun } from '@tessora/ai';
import { clearRectangles, traitLabels } from '@tessora/floorplan-gen';
import type { FloorPlanProposal, Polygon, LifestyleTrait, ResidentialProgram, ToolPermission } from '@tessora/contracts';
import { axis, bounds } from './building';
import { workspaceVersion, type Workspace } from './workspace';
import { StudioIcon } from './studio-icon';
import './floorplan-panel.css';

const permissions = new Set<ToolPermission>(['L1-read', 'L2-analyze', 'L3-propose']);
const types = { detached: '独栋住宅', apartment: '集合公寓' };
const percent = (n: number) => (100 * n).toFixed(1) + '%';

async function interpret(text: string) {
  const response = await fetch('/api/copilot/floorplan-program', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(14000),
    redirect: 'error',
  });
  if (!response.ok) throw Error();
  return (await response.json()).program;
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

function PlanLabel({ boundary, name, garden }: { boundary: Polygon; name: string; garden?: boolean }) {
  // Fit the entire label rectangle, including its height, inside a net polygon.
  const boxes = clearRectangles(boundary);
  const size = (b: typeof boxes[number]) => Math.min((b.w - 240) / (name.length * 1.1), (b.h - 240) / 1.3);
  const box = boxes.sort((a, b) => size(b) - size(a) || b.w * b.h - a.w * a.h)[0];
  if (!box || size(box) <= 0) return null;
  return (
    <text x={box.x + box.w / 2} y={-box.y - box.h / 2} textAnchor="middle" dominantBaseline="central"
      fill={garden ? '#305b3e' : 'currentColor'} fontSize={Math.min(535, size(box))}>
      {name}
    </text>
  );
}

function MiniPlan({ plan, archetype, courtyards, details }: FloorPlanProposal) {
  const { w, h } = bounds([...plan.walls.flatMap((w) => w.axis), ...courtyards.flatMap((c) => c.boundary.outer)]);
  return (
    <svg
      viewBox={[-300, -h - 300, w + 600, h + 600].join(' ')}
      role="img"
      aria-label={archetype.name + '平面图，北向上'}
    >
      <g transform="scale(1,-1)">
        {courtyards.map((c, i) => (
          <polygon key={i} points={c.boundary.outer.join(' ')} fill="#ddefd9" />
        ))}
        {plan.rooms.map((r) => (
          <polygon
            key={r.id}
            points={r.boundary.outer.join(' ')}
            fill={r.id === 'L' ? 'var(--accent-soft)' : archetype.rooms.find((v) => v.id === r.id)?.role === 'bathroom' ? '#e2eeeb' : '#f5f4f0'}
          />
        ))}
        {plan.walls.map(({ id, axis: [a, b], thickness }) => (
          <line
            key={id}
            x1={a[0]}
            y1={a[1]}
            x2={b[0]}
            y2={b[1]}
            stroke="currentColor"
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
          const radius = o.spanMm[1] - o.spanMm[0] - 2 * f;
          const hinge = d?.reverse ? o.spanMm[1] - f : o.spanMm[0] + f;
          const normal = sign * host.thickness / 2;
          const pivot = point(hinge, normal);
          const tip = point(hinge, normal + sign * radius);
          const closed = point(hinge + (d?.reverse ? -radius : radius), normal);
          return (
            <g key={o.id} stroke="white" strokeWidth={host.thickness + 20}>
              <line x1={x} y1={y} x2={u} y2={v} />
              {!('sillMm' in o) && (
                <g fill="none" stroke="currentColor">
                  <path d={['M', pivot, 'L', tip].join(' ')} strokeWidth={55} />
                  <path d={['M', tip, 'A', radius, radius, 0, 0, !!d.reverse !== !!d.flip ? 1 : 0, closed].join(' ')}
                    strokeWidth={28} opacity={0.65} />
                </g>
              )}
              {'sillMm' in o && <line x1={x} y1={y} x2={u} y2={v} stroke="var(--accent)" strokeWidth={85} />}
            </g>
          );
        })}
      </g>
      {plan.rooms.map((r) => <PlanLabel key={r.id} name={r.name ?? r.id} boundary={r.boundary} />)}
      {courtyards.map((c, i) => <PlanLabel key={i} name={c.name} boundary={c.boundary} garden />)}
    </svg>
  );
}

function Reasoning({ proposal: p }: { proposal: FloorPlanProposal }) {
  const { circulationSummary: paths, architecturalRationale: rationale } = p;
  const route = (ids: readonly string[]) => ids.map((id) => p.plan.rooms.find((r) => r.id === id)?.name).join(' → ');
  const levels = { hard: '硬约束', priority: '优先', standard: '常规' };
  return (
    <details className="fp-reasoning">
      <summary>查看需求、公理与生成过程</summary>
      <h4>1 · 需求拆解</h4>
      {p.requirements.map((r) => (
        <div key={r.key}>{r.label} → {p.axiomPlan.axioms.filter((a) => a.requirements.includes(r.key)).map((a) => a.id).join('、')}</div>
      ))}
      <h4>2 · 公理匹配与回检</h4>
      {p.axiomPlan.axioms.map((a) => (
        <div className="fp-rule" key={a.id}>
          <strong>{a.id} {a.name}</strong> · {levels[a.level]} · {p.audit.checks[a.id] ? '通过' : '未通过'}
          <div>{a.directives.join('。')}</div>
          <small>{a.precedents.join(' / ')}</small>
        </div>
      ))}
      <h4>3 · 空间推演</h4>
      <ul>{p.changes.map((change, i) => <li key={i}>{change}</li>)}</ul>
      <div>公共动线 · {route(paths.public)}</div>
      <div>家务动线 · {route(paths.domestic)}</div>
      {paths.private.map((ids) => <div key={ids.join()}>私密动线 · {route(ids)}</div>)}
      <div>{rationale.daylight}</div>
      <div>{rationale.furniture}</div>
      <small>门扇干涉 {p.audit.swingCollisions} 处 · 碎窗 {p.audit.fragmentedWindows} 处 · 共轴门对 {p.metrics.sightAxes.length} 组</small>
    </details>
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
      interpret,
      apply: (p) => latest.current.apply(p),
    }),
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('');
  const [gateway, setGateway] = useState(false);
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
    setRun(response);
    if (response.program && response.state === 'ready') setProgram(response.program);
    setMessage(response.message ?? (response.state === 'cancelled' ? '工程已变化，请重新生成。' : ''));
  }
  return (
    <>
      <button className="fp-launch" onClick={() => dialog.current?.showModal()}>
        <StudioIcon name="sparkle" />
        AI 户型生成
      </button>
      {createPortal(
        <dialog
          ref={dialog}
          className="fp-dialog"
          aria-labelledby="fp-title"
          onClose={reset}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <header>
            <h2 id="fp-title">AI 户型生成</h2>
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
                  placeholder="例如，145 平米独栋，三室两卫，有庭院，居家办公"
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
                    setGateway(e.target.value === 'gateway');
                  }}
                >
                  <option value="local">离线解析</option>
                  <option value="gateway">DeepSeek 网关</option>
                </select>
                <button disabled={!text.trim() || busy} onClick={() => void generate(true)}>
                  按描述生成
                </button>
              </div>
              <small>
                {gateway
                  ? '仅向模型发送上方文字，请勿填写隐私或工程数据。'
                  : '离线识别中英文面积、卧室数、卫浴数及生活习惯。'}
              </small>
            </div>
            <div>
              <div className="fp-fields">
                <label>
                  目标面积 (㎡)
                  <input
                    type="number"
                    min="50"
                    max="260"
                    value={program.areaM2 || ''}
                    onChange={(e) => change({ areaM2: Number(e.target.value) })}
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
                  <select value={program.buildingType}
                    onChange={(e) => change({ buildingType: e.target.value as ResidentialProgram['buildingType'] })}>
                    {Object.entries(types).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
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
          <div role="status">{busy ? '正在解析需求并求解轴网…' : message}</div>
          {run?.state === 'ready' && (
            <>
              <div className="fp-note">
                共 {run.candidates.length} 套 · 北向上，蓝线为窗，浅绿为室外空间。应用会替换当前户型、铺贴区与家具场景，可撤销。
              </div>
              <div className="fp-comparison">{compare(run.candidates)}</div>
              <div className="fp-results">
                {run.candidates.map((c) => {
                  const { archetype: a, metrics: m } = c;
                  return (
                    <article key={c.plan.id}>
                      <h3>
                        {a.name}
                      </h3>
                      <MiniPlan {...c} />
                      <dl>
                        {[
                          ['净面积', m.netAreaM2.toFixed(1) + ' ㎡'],
                          ['走廊率', percent(m.corridorRatio)],
                          ['采光率', percent(m.daylightRatio)],
                          [c.courtyards[0]?.name === '檐廊' ? '檐廊' : '庭院', m.courtyardAreaM2.toFixed(1) + ' ㎡'],
                        ].map(([label, value]) => (
                          <div key={label}>
                            <dt>{label}</dt>
                            <dd>{value}</dd>
                          </div>
                        ))}
                      </dl>
                      <p>{c.strategy}</p>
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
                目标面积按套内净面积计算（误差 ±3% 内）。走廊率和采光率分别为过厅与玄关、有外窗房间占总净面积的比例。视线轴按共用房间的共轴门对计。
              </small>
            </>
          )}
        </dialog>,
        document.body,
      )}
    </>
  );
}
