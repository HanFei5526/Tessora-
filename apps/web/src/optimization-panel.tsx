import {materialConditionsFor} from './material-conditions';
import type {MaterialConditions} from './material-conditions';
import { useEffect, useRef, useState } from 'react';
import type { TilingZone } from '@tessora/contracts';
import type { DesignStrategy } from '@tessora/design';
import type { Draft, ZoneDesign } from './workspace';
import type { StudioResult } from './studio-engine';
import { recommendWithCancellation } from './studio-client';

interface Props {
  readonly draft: Draft;
  readonly zone: TilingZone;
  readonly design: ZoneDesign;
  readonly busy: boolean;
  readonly onConditionsChange?:(conditions:MaterialConditions)=>void;
  readonly onPreview: (result: StudioResult) => void;
  readonly onApply: (result: StudioResult) => void;
  readonly baseline?: { readonly result: StudioResult; readonly stockCount?: number };
  readonly previewedId?: string;
}
interface Batch {
  readonly version: string;
  readonly controls: string;
  readonly candidates: readonly StudioResult[];
  readonly baseline?: Props['baseline'];
}
const strategies: readonly {value: DesignStrategy; label: string; description: string}[] = [
  {value:'material',label:'材料优先',description:'满足已确认条件后，比较实际原砖投入和材料损耗。'},
  {value:'visual',label:'美观优先',description:'比较铺贴完整性、边缘质量及有证据的花纹指标。'},
  {value:'balanced',label:'综合平衡',description:'保留材料与视觉效果之间的可比较折中方案。'},
];
const percentage = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? '不可评价' : `${(value*100).toLocaleString('zh-CN',{maximumFractionDigits:1})}%`;
const format = (value: number | null | undefined, digits = 0) => value === null || value === undefined || !Number.isFinite(value)
  ? '未核算' : value.toLocaleString('zh-CN',{maximumFractionDigits:digits});

/** One non-destructive recommendation workflow, shared with the existing real geometry/material workers. */
export function OptimizationPanel({draft,zone,design,busy,onPreview,onApply,onConditionsChange,baseline,previewedId}: Props) {
  const [strategy,setStrategy] = useState<DesignStrategy>('balanced');
  const [kerf,setKerf] = useState(String(materialConditionsFor(design).kerfMm));
  const [lockDirection,setLockDirection] = useState(true);
  const [allowRotation,setAllowRotation] = useState(materialConditionsFor(design).allowRotation);
  const [running,setRunning] = useState(false);
  const [message,setMessage] = useState('');
  const [batch,setBatch] = useState<Batch>();
  const version = JSON.stringify([draft.plan.id,draft.plan.revision,zone,design,draft.surfaces]);
  const controls = JSON.stringify([strategy,kerf,lockDirection,allowRotation]);
  const current = useRef({version,controls,busy});
  current.current = {version,controls,busy};
  const sequence = useRef(0);
  const mounted = useRef(true);
  const requestAbort = useRef<AbortController | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function invalidate() {
    sequence.current++;
    requestAbort.current?.abort(); requestAbort.current = undefined;
    clearTimeout(timer.current); timer.current = undefined;
  }
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; invalidate(); };
  },[]);
  useEffect(() => {
    invalidate(); setRunning(false); setBatch(undefined); setMessage('');
  },[version,controls]);
  useEffect(() => {
    if (busy) { invalidate(); setRunning(false); setBatch(undefined); setMessage('铺贴正在更新，完成后可重新生成方案。'); }
  },[busy]);
  async function generate() {
    if (busy || running) return;
    if (!kerf.trim() || !Number.isFinite(Number(kerf)) || Number(kerf) < 0) {
      setMessage('请在计算条件中填写本次材料切缝宽度；允许输入 0。'); return;
    }
    const shared=materialConditionsFor(design);
    if(Number(kerf)!==shared.kerfMm||allowRotation!==shared.allowRotation){setMessage('请先应用材料条件，核算与优化将使用同一条件。');return;}
    invalidate(); const request = ++sequence.current;
    const sourceVersion = version, sourceControls = controls;
    setBatch(undefined); setRunning(true); setMessage('正在比较真实铺贴、花纹和材料结果…');
    const controller = new AbortController();
    requestAbort.current = controller;
    let expired = false;
    timer.current = setTimeout(() => { expired = true; controller.abort(); }, 30000);
    try {
      const faces = (draft.surfaces?.faces ?? []).map(({originalUrl:_original,imageUrl:_image,...face})=>face);
      const computed = await recommendWithCancellation(controller.signal,draft.plan,zone,design.tile,design.layout,design.focus,{
        faces,strategy,kerfMm:Number(kerf),allowMaterialRotation:allowRotation,maxLayouts:8,
        allowedDirections:lockDirection?[design.layout.angleDegrees]:[design.layout.angleDegrees,0,45,90,135],
      });
      if (!mounted.current || request !== sequence.current || sourceVersion !== current.current.version || sourceControls !== current.current.controls || current.current.busy) return;
      const candidates = [...new Map([computed.current,...computed.candidates].map(candidate=>[candidate.id,candidate])).values()];
      if (!candidates.length) throw Error('当前条件没有可比较方案，请检查砖面方向和材料条件。');
      setBatch({version:sourceVersion,controls:sourceControls,candidates,baseline});
      setMessage('');
    } catch (error) {
      if (mounted.current && request === sequence.current) setMessage(expired ? '方案生成超过30秒，请缩小铺贴区域后重试。'
        : error instanceof Error ? error.message : '方案生成失败，请重试。');
    } finally {
      if (request === sequence.current) {
        clearTimeout(timer.current); timer.current = undefined; requestAbort.current = undefined;
        if (mounted.current) setRunning(false);
      }
    }
  }
  function select(candidate: StudioResult,apply: boolean) {
    if (busy || running || !batch || batch.version !== current.current.version || batch.controls !== current.current.controls
      || !batch.candidates.some(item=>item.id===candidate.id)) {
      setMessage('方案条件已变化，请重新生成后再操作。'); return;
    }
    if (!apply) onPreview(candidate);
    else if (candidate.id === previewedId) onApply(candidate);
  }
  const visible = batch?.version === version && batch.controls === controls ? batch.candidates : [];
  const comparison = visible.length ? batch?.baseline : undefined;
  const measured = (id: string) => {
    const value = comparison?.result.evaluations.find(metric => metric.metricId === id)?.value;
    return value?.state === 'measured' ? value.value : undefined;
  };
  function change(before: number | undefined, after: number | null | undefined, unit: string, factor = 1) {
    if (before === undefined || typeof after !== 'number') return '无共同数据';
    const delta = (after - before) * factor;
    return `${delta > 0 ? '+' : ''}${format(delta, 1)} ${unit}`;
  }
  return <section className="section settings-card optimization-panel" aria-labelledby="optimization-heading">
    <h2 id="optimization-heading" className="section-eyebrow">智能优化</h2>
    <div className="strategy-pills" role="radiogroup" aria-label="方案优化方向">
      {strategies.map(item => (
        <button key={item.value} type="button" role="radio"
          aria-checked={strategy === item.value}
          aria-pressed={strategy === item.value}
          disabled={running}
          title={item.description}
          onClick={() => setStrategy(item.value)}>
          {item.label}
        </button>
      ))}
    </div>
    <details className="quiet-fold">
      <summary>切缝条件 · {kerf.trim() ? `${kerf} mm` : '未填写'}</summary>
      <label>材料切缝（mm）<input aria-label="推荐材料切缝" type="number" min="0" step="any" value={kerf} disabled={running} onChange={event=>setKerf(event.target.value)}/></label>
      <label className="check-item"><input type="checkbox" checked={lockDirection} disabled={running} onChange={event=>setLockDirection(event.target.checked)}/>保持当前铺贴方向</label>
      <label className="check-item"><input type="checkbox" checked={allowRotation} disabled={running} onChange={event=>setAllowRotation(event.target.checked)}/>允许材料复用时旋转原砖90°</label>
      {onConditionsChange&&<button type="button" disabled={running||busy||kerf.trim()===''||!Number.isFinite(Number(kerf))||Number(kerf)<0} onClick={()=>onConditionsChange({kerfMm:Number(kerf),allowRotation})}>应用材料条件</button>}
    </details>
    <div className="run-actions"><button type="button" className="optimize-trigger" disabled={busy||running} onClick={()=>void generate()}>{running?'正在生成…':'生成优化方案'}</button>
      {running&&<button type="button" onClick={()=>{invalidate();setRunning(false);setBatch(undefined);setMessage('已取消本次任务，后续返回结果不会应用。');}}>取消</button>}
    </div>
    {message&&<p className="panel-status-msg" role="status">{message}</p>}
    {comparison && <p className="muted baseline-summary">
      当前方案 · 原砖 {format(comparison.stockCount)} 块 · 整砖 {percentage(measured('focus-full-tile-coverage'))}
      {' · 最窄切边 '}{format(measured('min-cut-envelope-width'), 1)} mm
    </p>}
    {visible.map((candidate,index)=><div className="candidate" key={candidate.id}>
      <div className="candidate-head">
        <strong>方案 {index+1}</strong>
        <span>{candidate.layout.angleDegrees}°</span>
      </div>
      <dl className="candidate-kpis">
        <div><dt>原砖</dt><dd>{format(candidate.pattern?.values['material-count'])}</dd></div>
        <div><dt>整砖覆盖</dt><dd>{percentage(candidate.pattern?.values['visual-integrity'])}</dd></div>
        <div><dt>最窄切边</dt><dd>{format(candidate.pattern?.values['edge-width'], 1)} mm</dd></div>
      </dl>
      {comparison && <p className="candidate-delta">
        对比当前 · 原砖 {change(comparison.stockCount, candidate.pattern?.values['material-count'], '块')}
        {' · 整砖 '}{change(measured('focus-full-tile-coverage'), candidate.pattern?.values['visual-integrity'], '%', 100)}
      </p>}
      <div className="candidate-actions"><button disabled={busy||running} aria-pressed={candidate.id===previewedId} onClick={()=>select(candidate,false)}>{candidate.id===previewedId?'预览中':'预览'}</button><button className={candidate.id===previewedId?'primary':undefined} disabled={busy||running||candidate.id!==previewedId} onClick={()=>select(candidate,true)}>确认应用</button></div>
      <details className="quiet-fold"><summary>方案依据与限制</summary>
        <dl>{Object.entries(candidate.pattern?.values??{}).map(([id,value])=><div key={id}><dt>{({'material-count':'原砖投入（块）','material-waste':'切缝损耗（mm²）','material-offcut-area':'剩余可用材料面积（mm²）','visual-integrity':'整砖覆盖率','edge-width':'裁切包络宽度（mm）','pattern-direction-deviation':'花纹方向偏差（°）','pattern-edge-color-difference':'相邻砖面边缘色差','focus-full-tile-coverage':'重点范围整砖覆盖率','min-cut-envelope-width':'裁切包络宽度（mm）','joint-mirror-deviation':'砖缝对称偏差（mm）','reference-joint-distance':'参考线对齐偏差（mm）','pattern-adjacent-repeat-ratio':'相邻砖面重复比例','pattern-confirmed-relation-mismatch':'已确认拼接关系冲突数'} as Record<string,string>)[id]??id}</dt><dd>{format(value,4)}</dd></div>)}</dl>
        {!!candidate.pattern?.unavailableObjectives.length&&<p className="muted">部分目标缺少可比较证据，本次未计入：{candidate.pattern.unavailableObjectives.join('、')}</p>}
        <p className="muted">有限搜索结果，不保证全局最优；材料数量为几何可行预估，不含采购备料。</p>
      </details>
    </div>)}
  </section>;
}
