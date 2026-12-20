import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createFloorPlanAgent, type FloorPlanRun } from '@tessora/ai';
import { traitLabels } from '@tessora/floorplan-gen';
import type { FloorPlanProposal, LifestyleTrait, ResidentialProgram, ToolPermission } from '@tessora/contracts';
import { axis, bounds, center } from './building';
import { workspaceVersion, type Workspace } from './workspace';
import { StudioIcon } from './studio-icon';
import './floorplan-panel.css';

const permissions = new Set<ToolPermission>(['L1-read', 'L2-analyze', 'L3-propose']);
const families = { CN: '中国', CH: '瑞士', DE: '德国' };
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

function MiniPlan({ plan, archetype }: FloorPlanProposal) {
  const { w, h } = bounds(plan.walls.flatMap((w) => w.axis));
  return (
    <svg
      viewBox={[-300, -h - 300, w + 600, h + 600].join(' ')}
      role="img"
      aria-label={archetype.name + '平面图，北向上'}
    >
      <g transform="scale(1,-1)">
        {plan.rooms.map((r) => (
          <polygon
            key={r.id}
            points={r.boundary.outer.join(' ')}
            fill={r.id === 'L' ? 'var(--accent-soft)' : r.id === 'S' || r.id === 'D' ? '#e2eeeb' : '#f5f4f0'}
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
          return (
            <g key={o.id} stroke="white" strokeWidth={host.thickness + 20}>
              <line x1={x} y1={y} x2={u} y2={v} />
              {'sillMm' in o && <line x1={x} y1={y} x2={u} y2={v} stroke="var(--accent)" strokeWidth={85} />}
            </g>
          );
        })}
      </g>
      {plan.rooms.map((r) => {
        const [x, y] = center(r);
        const box = bounds(r.boundary.outer);
        const label = r.name?.replace('兼开放厨房', '+厨') ?? '';
        // Compute available horizontal chord at label centroid y so L-shaped/narrow rooms never overflow walls.
        const ys = r.boundary.outer;
        const xs: number[] = [];
        for (let i = 0; i < ys.length; i++) {
          const [x1, y1] = ys[i], [x2, y2] = ys[(i + 1) % ys.length];
          if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
            xs.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
          }
        }
        xs.sort((a, b) => a - b);
        let chordW = box.w;
        for (let i = 0; i + 1 < xs.length; i += 2) {
          if (x >= xs[i] - 1 && x <= xs[i + 1] + 1) {
            chordW = xs[i + 1] - xs[i];
            break;
          }
        }
        const availW = Math.max(800, Math.min(box.w, chordW) - 240);
        const availH = Math.max(600, box.h - 240);
        const fontSize = Math.max(
          180,
          Math.min(440, availW / Math.max(1, label.length * 1.05), availH * 0.45),
        );
        return (
          <text
            key={r.id}
            x={x}
            y={-y}
            fill="currentColor"
            textAnchor="middle"
            dominantBaseline="middle"
            fontSize={fontSize}
          >
            {label}
          </text>
        );
      })}
    </svg>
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
    areaM2: 100,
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
                  placeholder="例如，100 平米三室两卫，父母同住，经常在家办公"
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
                    min="80"
                    max="125"
                    value={program.areaM2 || ''}
                    onChange={(e) => change({ areaM2: Number(e.target.value) })}
                  />
                </label>
                {(['bedrooms', 'bathrooms'] as const).map((k) => (
                  <label key={k}>
                    {k === 'bedrooms' ? '卧室' : '卫生间'}
                    <select value={program[k]} onChange={(e) => change({ [k]: Number(e.target.value) })}>
                      {[1, 2, 3].slice(0, k === 'bedrooms' ? 3 : 2).map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                ))}
                <label>
                  建筑流派
                  <select
                    value={program.family ?? ''}
                    onChange={(e) =>
                      change({ family: (e.target.value || undefined) as ResidentialProgram['family'] })
                    }
                  >
                    <option value="">跨流派</option>
                    {Object.entries(families).map(([k, v]) => (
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
                共 {run.candidates.length} 套 · 北向上，蓝线为窗。应用会替换当前户型、铺贴区与家具场景，可撤销。
              </div>
              <div className="fp-comparison">{compare(run.candidates)}</div>
              <div className="fp-results">
                {run.candidates.map((c) => {
                  const { archetype: a, metrics: m } = c;
                  return (
                    <article key={c.plan.id}>
                      <h3>
                        {families[a.family]} · {a.name}
                      </h3>
                      <MiniPlan {...c} />
                      <dl>
                        {[
                          ['净面积', m.netAreaM2.toFixed(1) + ' ㎡'],
                          ['走廊率', percent(m.corridorRatio)],
                          ['采光率', percent(m.daylightRatio)],
                          ['视线轴', m.sightAxes.length + ' 条'],
                        ].map(([label, value]) => (
                          <div key={label}>
                            <dt>{label}</dt>
                            <dd>{value}</dd>
                          </div>
                        ))}
                      </dl>
                      <p>
                        起居区 {m.rooms.find((r) => r.role === 'living')!.areaM2.toFixed(1)} ㎡{' · '}
                        {c.changes.join(' · ') || '独立厨房'}
                      </p>
                      <button
                        className="fp-primary"
                        onClick={() => {
                          if (agent.confirm(run.version, c.plan.id, true)) dialog.current?.close();
                          else setMessage('预览已过期，请重新生成。');
                        }}
                      >
                        应用到画布
                      </button>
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
