import { useEffect, useMemo, useRef, useState } from 'react';
import { createCopilotController, requestsDoorway } from '@tessora/ai';
import type { CopilotContext, CopilotIntent, CopilotRunResult } from '@tessora/ai';
import { doorwayFloorTargets } from '@tessora/spatial';
import type { TilingZone } from '@tessora/contracts';
import { copilotConfigured, interpretDesign } from './copilot-client';
import { materialConditionsFor } from './material-conditions';
import { PatternTilePanel } from './pattern-tile-panel';
import { recommendWithCancellation } from './studio-client';
import { surfaceRevision } from './tile-surfaces';
import type { StudioResult } from './studio-engine';
import type { AssistantHistoryEntry, TileSurface } from './tile-surfaces';
import type { Draft, ZoneDesign } from './workspace';

const strategies = { material: '材料优先', visual: '美观优先', balanced: '综合平衡' } as const;
const constraintLabels: Record<string, string> = {
  direction: '铺贴角度', 'material-count': '原砖数量上限',
  'material-spec': '沿用当前砖规格', 'full-tile': '整砖覆盖率下限', edge: '最窄切边下限',
  'doorway-full-tile': '所有门洞的房间侧入口中心均覆盖整砖',
};
const goalLabels: Record<string, string> = {
  'material-count': '节省原砖', 'full-tile': '改善整砖覆盖', edge: '减少细窄边砖', direction: '调整铺贴方向',
  'doorway-full-tile': '门口整砖',
};
const format = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });
const suggestions = ['尽量节省材料', '改善视觉完整性', '兼顾整砖和材料用量'];

interface Props {
  readonly draft: Draft;
  readonly zone: TilingZone;
  readonly design: ZoneDesign;
  readonly busy: boolean;
  readonly active: boolean;
  readonly onPreview: (result: StudioResult | undefined) => void;
  readonly onApply: (result: StudioResult) => Promise<boolean>;
  readonly onRecord: (entry: AssistantHistoryEntry) => void;
  readonly onApplySurface: (face: TileSurface) => Promise<boolean>;
}

interface Outcome {
  readonly version: string;
  readonly result: CopilotRunResult;
  readonly candidates: readonly StudioResult[];
}

export function DesignCopilotPanel(props: Props) {
  const { draft, zone, design, busy, active, onPreview } = props;
  const [text, setText] = useState('');
  const [patternPrompt, setPatternPrompt] = useState<{ text: string }>();
  const [lockDirection, setLockDirection] = useState(false);
  const [configured, setConfigured] = useState<boolean>();
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState('');
  const [outcome, setOutcome] = useState<Outcome>();
  const [previewed, setPreviewed] = useState<string>();
  const [clarification, setClarification] = useState<{ version: string; text: string }>();
  const job = useRef<AbortController | undefined>(undefined);
  const computed = useRef(new Map<string, StudioResult>());
  const ownsPreview = useRef(false);
  const { kerfMm, allowRotation: allowMaterialRotation } = materialConditionsFor(design);
  const kerf = String(kerfMm);
  const doorways = useMemo(() => doorwayFloorTargets(draft.plan, zone), [draft.plan, zone]);
  const openingCount = new Set(doorways.map(target => target.openingId)).size;
  const version = JSON.stringify([draft.plan.id, draft.plan.revision, zone, design,
    surfaceRevision(draft.surfaces), kerf, allowMaterialRotation, lockDirection, busy]);
  const latest = useRef({ ...props, version, kerf, lockDirection, allowMaterialRotation, doorways });
  latest.current = { ...props, version, kerf, lockDirection, allowMaterialRotation, doorways };

  const controller = useMemo(() => {
    function context(): CopilotContext {
      const state = latest.current;
      return {
        projectId: state.draft.plan.id, spaceRevision: state.draft.plan.revision,
        designRevision: state.version, zoneId: state.zone.id, tile: state.design.tile, layout: state.design.layout,
        doorwayCount: state.doorways.length,
        locks: { material: true, direction: state.lockDirection ? state.design.layout.angleDegrees : undefined },
      };
    }

    return createCopilotController({
      getContext: context,
      requirePreview: true,
      interpret: (intent, angle) => interpretDesign(intent, angle, job.current!.signal),
      async search(intent, budget) {
        const state = latest.current;
        const request = job.current;
        if (!request || state.busy) throw Error('设计正在更新，请稍后再试。');
        const { draft, zone, design } = state;
        const hardNumber = (field: CopilotIntent['constraints'][number]['field']) => {
          const values = intent.constraints.filter(c => c.field === field && c.kind === 'hard').map(c => c.value)
            .filter((value): value is number => typeof value === 'number');
          if (!values.length) return undefined;
          return field === 'material-count' ? Math.min(...values) : Math.max(...values);
        };
        const direction = hardNumber('direction');
        const doorways = hardNumber('doorway-full-tile') ? state.doorways : undefined;
        const angles = direction === undefined ? [design.layout.angleDegrees, 0, 90, 180, 270] : [direction];
        if (doorways?.length && direction === undefined) {
          const normals = [...new Set(doorways.map(doorway => Math.atan2(doorway.inward[1], doorway.inward[0]) * 180 / Math.PI))];
          angles.unshift(...normals.slice(0, 4).flatMap(normal => [normal, normal + 90]));
        }
        const directions = [...new Set(angles.map(angle => ((angle % 360) + 360) % 360))].slice(0, 8);
        const faces = (draft.surfaces?.faces ?? []).map(({ originalUrl: _original, imageUrl: _image, ...face }) => face);
        const result = await recommendWithCancellation(request.signal, draft.plan, zone, design.tile, design.layout, design.focus, {
          faces,
          strategy: intent.strategy,
          kerfMm: Number(state.kerf),
          allowMaterialRotation: state.allowMaterialRotation,
          maxLayouts: Math.min(12, Math.max(directions.length, budget.iteration * 6)),
          allowedDirections: directions,
          includeAlternatives: true,
          doorways,
          limits: { maxStockCount: hardNumber('material-count'), minFullTileCoverage: hardNumber('full-tile'), minEdgeWidthMm: hardNumber('edge') },
        });
        if (request.signal.aborted || job.current !== request || latest.current.version !== state.version) {
          throw Error('stale-version');
        }
        const candidates = [...new Map([result.current, ...result.candidates].map(c => [c.id, c])).values()]
          .slice(0, budget.maxCandidates);
        return candidates.map(candidate => {
          computed.current.set(candidate.id, candidate);
          const values = candidate.pattern?.values;
          return {
            id: candidate.id,
            version: { spaceRevision: draft.plan.revision, designRevision: state.version },
            parameters: { ...candidate.layout, tileId: candidate.tile.id, widthMm: candidate.tile.widthMm, heightMm: candidate.tile.heightMm },
            metrics: { ...values, 'full-tile': values?.['visual-integrity'] ?? null, edge: values?.['edge-width'] ?? null },
            evidenceIds: ['layout:' + candidate.id, ...candidate.evaluations.flatMap(e => e.evidence.map(ref => JSON.stringify(ref)))],
          };
        });
      },
      async apply(candidate) {
        const actual = computed.current.get(candidate.id);
        const state = latest.current;
        if (!actual || actual.zoneId !== state.zone.id || state.busy || !state.active) throw Error('候选已失效');
        if (!await state.onApply(actual)) throw Error('候选应用未完成');
      },
    });
  }, []);

  useEffect(() => {
    if (!active) return;
    const request = new AbortController();
    void copilotConfigured(request.signal).then(value => { if (!request.signal.aborted) setConfigured(value); });
    return () => request.abort();
  }, [active]);

  useEffect(() => {
    return () => {
      job.current?.abort();
      job.current = undefined;
      controller.cancel();
      if (ownsPreview.current) {
        ownsPreview.current = false;
        onPreview(undefined);
      }
    };
  }, [controller, onPreview, version]);

  useEffect(() => {
    setRunning(false);
    setMessage('');
    setPreviewed(undefined);
  }, [version]);

  useEffect(() => {
    if (!active && ownsPreview.current) {
      ownsPreview.current = false;
      onPreview(undefined);
      setPreviewed(undefined);
    }
  }, [active, onPreview]);

  function clearPreview() {
    if (ownsPreview.current) onPreview(undefined);
    ownsPreview.current = false;
    setPreviewed(undefined);
  }

  async function run(confirmDoorway = false) {
    if (busy || running) return;
    const entered = text.trim();
    if (!entered && !confirmDoorway) return;
    if (!confirmDoorway
      && /(?:画|生成|设计|制作|做).{0,32}(?:砖面|纹样|图案|花纹|纹理|木纹|大理石纹|棋盘|格纹|方格|格子|圆点|波点|点纹|条纹|竖纹|横纹|斜纹|纯色|单色)/.test(entered)
      && !/(?:根据|按|沿用|使用).{0,16}(?:现有|已有|当前|这款|这个).{0,12}(?:砖面|纹样|图案|花纹|纹理)/.test(entered)) {
      clearPreview();
      setOutcome(undefined);
      setClarification(undefined);
      setPatternPrompt({ text: entered });
      setMessage('已转到砖面预览。确认砖面后才会重新铺贴。');
      return;
    }
    if (!configured) { setMessage('DeepSeek 暂不可用，可直接使用文字生成砖面或手动优化。'); return; }
    if (!kerf.trim() || !Number.isFinite(Number(kerf)) || Number(kerf) < 0) {
      setMessage('请在计算条件中填写有效的材料切缝。');
      return;
    }
    const previous = clarification?.version === version ? clarification.text : '';
    const input = confirmDoorway ? previous : previous ? `原设计请求：${previous}\n用户补充：${entered}` : entered;
    if (requestsDoorway(input) && !doorways.length) {
      setMessage('当前铺贴区没有可定位的门洞。请在空间建模中添加门洞，并确认它连接当前房间。');
      return;
    }
    if (input.length > 1800 || /\bsk-[a-zA-Z0-9_-]{16,}/i.test(input)) {
      setMessage('请缩短设计意图，并移除可能包含的密钥。');
      return;
    }

    clearPreview();
    job.current?.abort();
    const request = new AbortController();
    const timer = setTimeout(() => request.abort(), 41000);
    job.current = request;
    computed.current.clear();
    setOutcome(undefined);
    setRunning(true);
    setMessage('正在解析意图并调用本地铺贴计算。');
    try {
      const result = await controller.run({ text: input, maxIterations: 2, maxCandidates: 5, timeBudgetMs: 40000, signal: request.signal, confirmDoorway,
        onStage: stage => {
          if (job.current !== request) return;
          setMessage(stage === 'interpret' ? '正在理解设计要求…' : '正在计算铺贴并核验约束。画布仍显示已应用方案。');
        },
      });
      if (job.current !== request || latest.current.version !== version) return;
      setMessage(result.question ?? (result.state === 'ready'
        ? `已生成 ${result.candidates.length} 个 AI 参考方案。点击「预览」查看，确认后才会应用。`
        : '本次计算未完成，请重试或继续手动设计。'));
      setOutcome({ version, result, candidates: result.candidates.flatMap(candidate => {
        const actual = computed.current.get(candidate.id);
        return actual ? [actual] : [];
      }) });
      if (result.state === 'clarification' && !request.signal.aborted) {
        setClarification({ version, text: input });
        setText('');
      } else if (result.state === 'ready') {
        setClarification(undefined);
        setText(entered || input);
      }
      if (result.state === 'ready' || result.state === 'clarification') {
        latest.current.onRecord({
          mode: result.mode, text: entered || input, summary: result.question ?? '已生成可验证的候选。',
          createdAt: new Date().toISOString(),
          audit: result.audit.map(item => ({ tool: item.tool, state: item.state, detail: item.message ?? '' })),
        });
      }
    } finally {
      clearTimeout(timer);
      if (job.current === request) {
        setRunning(false);
        job.current = undefined;
        request.abort();
      }
    }
  }

  function cancel() {
    job.current?.abort();
    job.current = undefined;
    controller.cancel();
    clearPreview();
    setOutcome(undefined);
    setRunning(false);
    setMessage('已取消本次请求。');
  }

  const current = outcome?.version === version ? outcome : undefined;
  const followingUp = clarification?.version === version;
  const doorIntent = requestsDoorway(text) || (followingUp && requestsDoorway(clarification.text)) ||
    current?.result.intent?.constraints.some(constraint => constraint.field === 'doorway-full-tile');
  function preview(candidate: StudioResult) {
    const id = current?.result.proposalId;
    if (!id || busy || !active || !controller.preview(id, candidate.id)) {
      setMessage('候选已失效，请重新生成建议。');
      return;
    }
    ownsPreview.current = true;
    setPreviewed(candidate.id);
    onPreview(candidate);
    setMessage('画布正在预览候选。确认后才会保存到项目。');
  }

  async function apply(candidate: StudioResult) {
    const id = current?.result.proposalId;
    if (!id || candidate.id !== previewed || busy || !active) return;
    const response = await controller.confirm({ proposalId: id, candidateId: candidate.id, confirmed: true });
    if (response.ok) {
      ownsPreview.current = false;
      setPreviewed(undefined);
      setOutcome(undefined);
    }
    setMessage(response.message);
  }

  return <section className="section settings-card assistant-workflow" aria-busy={running}>
    <p className="assistant-context">当前区域 · {zone.name || '已选铺贴范围'} · 瓷砖 {design.tile.widthMm} × {design.tile.heightMm} mm</p>
    <p className="muted">{configured === false
      ? 'DeepSeek 暂不可用。可在设计设置中手动计算和优化。'
      : '发送时，DeepSeek 读取你的描述及已锁定角度。户型、底图和计算结果留在本地。'}</p>
    <form onSubmit={event => { event.preventDefault(); void run(); }}>
      <label>{followingUp ? '补充设计条件' : '你希望怎样改善这个空间？'}
        <textarea aria-label="协同设计意图" rows={4} maxLength={1800} disabled={running} value={text}
          onChange={event => setText(event.target.value)} placeholder="例如：尽量省砖，最多用 30 块原砖" />
      </label>
      {doorIntent && openingCount > 0 && <p className="muted">将自动核验当前铺贴区的全部 {openingCount} 个已建模门洞。</p>}
      {followingUp
        ? <button type="button" disabled={running} onClick={() => { setClarification(undefined); setOutcome(undefined); setMessage(''); }}>重新描述</button>
        : <div className="intent-suggestions" aria-label="设计意图示例">
            {suggestions.map(suggestion => <button type="button" key={suggestion} disabled={running} onClick={() => setText(suggestion)}>{suggestion}</button>)}
          </div>}
      <details className="assistant-calculation">
        <summary>计算条件 · 切缝 {kerf || '待填写'} mm</summary>
        <p className="muted">沿用设计设置的切缝 {kerf} mm，{allowMaterialRotation ? '允许' : '禁止'}余料旋转。</p>
        <label className="check-item"><input type="checkbox" disabled={running} checked={lockDirection}
          onChange={event => setLockDirection(event.target.checked)} />锁定当前铺贴方向</label>
      </details>
      <div className="assistant-run-actions">
        <button className="primary" type="submit" disabled={busy || running || !text.trim()}>
          {running ? '正在分析与计算…' : followingUp ? '发送补充并计算' : '分析并生成建议'}
        </button>
        {running && <button type="button" onClick={cancel}>取消任务</button>}
      </div>
    </form>
    <p role="status" aria-atomic="true">{message}</p>
    {current?.result.confirmDoorway && <button className="primary" type="button" disabled={busy || running}
      onClick={() => void run(true)}>按全部门洞整砖计算</button>}
    <PatternTilePanel key={JSON.stringify(design.tile)} tile={design.tile} busy={busy} prompt={patternPrompt} onApply={props.onApplySurface} />
    {current?.result.intent && <details open>
      <summary>本次求解 · {strategies[current.result.intent.strategy]}</summary>
      {current.result.intent.objectives.length > 0 && <p>{current.result.intent.objectives.map(goal => goalLabels[goal]).join('、')}</p>}
      <ul>{current.result.intent.constraints.map((constraint, index) => <li key={index}>
        {constraintLabels[constraint.field] ?? constraint.field}
        {typeof constraint.value === 'number' && constraint.field !== 'doorway-full-tile' && ` · ${constraint.field === 'full-tile' ? percent.format(constraint.value) : format.format(constraint.value)}${constraint.field === 'direction' ? '°' : constraint.field === 'edge' ? ' mm' : ''}`}
      </li>)}</ul>
    </details>}
    {current?.candidates.map((candidate, index) => {
      const values = candidate.pattern?.values;
      const count = values?.['material-count'];
      const integrity = values?.['visual-integrity'];
      const edge = values?.['edge-width'];
      const doorCovered = doorways.length > 0 && values?.['doorway-full-tile'] === doorways.length;
      const isPreview = previewed === candidate.id;
      return <article className="candidate" key={candidate.id}>
        <strong>AI 参考方案 {index + 1}</strong>
        {doorCovered && <p>全部 {openingCount} 个门洞的整砖要求已验证</p>}
        <p>角度 {format.format(candidate.layout.angleDegrees)}° · 起铺点 {candidate.layout.offsetMm.map(n => format.format(n)).join('，')} mm</p>
        <p>{design.focus ? '重点范围整砖覆盖' : '整砖覆盖'} {typeof integrity === 'number' ? percent.format(integrity) : '缺少证据'}
          {' · 最窄切片包络 '}{typeof edge === 'number' ? format.format(edge) + ' mm' : '无测量值'}
          {' · 原砖 '}{typeof count === 'number' ? count + ' 块' : '未核算'}</p>
        <button disabled={busy || running} aria-pressed={isPreview} onClick={() => isPreview ? clearPreview() : preview(candidate)}>
          {isPreview ? '退出预览' : '预览'}
        </button>
        <button disabled={busy || running || !isPreview} onClick={() => void apply(candidate)}>确认应用</button>
      </article>;
    })}
    {current?.result.audit.length ? <details><summary>计算依据</summary>
      <ul>{current.result.audit.map((entry, index) => <li key={index}>
        {entry.tool === 'design.read-context' ? '读取当前铺贴区'
          : entry.tool === 'design.interpret-intent' ? 'DeepSeek 解析意图' : '本地候选求解'}
        {' · '}{entry.state === 'started' ? '开始' : entry.state === 'completed' ? '完成' : '失败'}
        {entry.message && ' · ' + entry.message}
      </li>)}</ul>
    </details> : null}
  </section>;
}

