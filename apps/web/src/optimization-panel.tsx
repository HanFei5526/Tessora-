import {materialConditionsFor} from './material-conditions';
import type {MaterialConditions} from './material-conditions';
import { useEffect, useRef, useState } from 'react';
import type { TilingZone } from '@tessora/contracts';
import type { DesignStrategy } from '@tessora/design';
import type { Draft, ZoneDesign } from './workspace';
import type { StudioResult } from './studio-engine';
import { recommendStudio } from './studio-client';

interface Props {
  readonly draft: Draft;
  readonly zone: TilingZone;
  readonly design: ZoneDesign;
  readonly busy: boolean;
  readonly onConditionsChange?:(conditions:MaterialConditions)=>void;
  readonly onPreview: (result: StudioResult) => void;
  readonly onApply: (result: StudioResult) => void;
}
interface Batch { readonly version: string; readonly controls: string; readonly candidates: readonly StudioResult[] }
const strategies: readonly {value: DesignStrategy; label: string; description: string}[] = [
  {value:'material',label:'材料优先',description:'满足已确认条件后，比较实际原砖投入和材料损耗。'},
  {value:'visual',label:'美观优先',description:'比较铺贴完整性、边缘质量及有证据的花纹指标。'},
  {value:'balanced',label:'综合平衡',description:'保留材料与视觉效果之间的可比较折中方案。'},
];
const percentage = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? '不可评价' : `${(value*100).toLocaleString('zh-CN',{maximumFractionDigits:1})}%`;
const format = (value: number | null | undefined, digits = 0) => value === null || value === undefined || !Number.isFinite(value)
  ? '未核算' : value.toLocaleString('zh-CN',{maximumFractionDigits:digits});

/** One non-destructive recommendation workflow, shared with the existing real geometry/material workers. */
export function OptimizationPanel({draft,zone,design,busy,onPreview,onApply,onConditionsChange}: Props) {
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
  const stop = useRef<(() => void) | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function invalidate() {
    sequence.current++;
    stop.current?.(); stop.current = undefined;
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
    let rejectCancellation: (reason: Error) => void = () => {};
    const cancelled = new Promise<never>((_,reject) => { rejectCancellation = reject; });
    stop.current = () => rejectCancellation(Error('已取消本次方案生成。'));
    timer.current = setTimeout(() => rejectCancellation(Error('方案生成超过30秒，请缩小铺贴区域后重试。')),30000);
    try {
      const faces = (draft.surfaces?.faces ?? []).map(({originalUrl:_original,imageUrl:_image,...face})=>face);
      const computed = await Promise.race([recommendStudio(draft.plan,zone,design.tile,design.layout,design.focus,{
        faces,strategy,kerfMm:Number(kerf),allowMaterialRotation:allowRotation,maxLayouts:8,
        allowedDirections:lockDirection?[design.layout.angleDegrees]:[design.layout.angleDegrees,0,45,90,135],
      }),cancelled]);
      if (!mounted.current || request !== sequence.current || sourceVersion !== current.current.version || sourceControls !== current.current.controls || current.current.busy) return;
      const candidates = [...new Map([computed.current,...computed.candidates].map(candidate=>[candidate.id,candidate])).values()];
      if (!candidates.length) throw Error('当前条件没有可比较方案，请检查砖面方向和材料条件。');
      setBatch({version:sourceVersion,controls:sourceControls,candidates});
      setMessage(`已生成 ${candidates.length} 个实际方案，请预览后确认应用。`);
    } catch (error) {
      if (mounted.current && request === sequence.current) setMessage(error instanceof Error ? error.message : '方案生成失败，请重试。');
    } finally {
      if (request === sequence.current) {
        clearTimeout(timer.current); timer.current = undefined; stop.current = undefined;
        if (mounted.current) setRunning(false);
      }
    }
  }
  function select(candidate: StudioResult,apply: boolean) {
    if (busy || running || !batch || batch.version !== current.current.version || batch.controls !== current.current.controls
      || !batch.candidates.some(item=>item.id===candidate.id)) {
      setMessage('方案条件已变化，请重新生成后再操作。'); return;
    }
    if (apply) onApply(candidate); else onPreview(candidate);
  }
  const visible = batch?.version === version && batch.controls === controls ? batch.candidates : [];
  return <section className="section settings-card optimization-panel" aria-labelledby="optimization-heading">
    <h2 id="optimization-heading">方案优化方向</h2>
    <label>优化方向<select aria-label="方案优化方向" value={strategy} disabled={running} onChange={event=>setStrategy(event.target.value as DesignStrategy)}>
      {strategies.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}
    </select></label>
    <p className="muted">{strategies.find(item=>item.value===strategy)?.description}</p>
    <details>
      <summary>计算条件{kerf.trim() ? ` · 切缝 ${kerf} mm` : ' · 请填写切缝'}</summary>
      <label>材料切缝（mm）<input aria-label="推荐材料切缝" type="number" min="0" step="any" value={kerf} disabled={running} onChange={event=>setKerf(event.target.value)}/></label>
      <label className="check-item"><input type="checkbox" checked={lockDirection} disabled={running} onChange={event=>setLockDirection(event.target.checked)}/>保持当前铺贴方向</label>
      <label className="check-item"><input type="checkbox" checked={allowRotation} disabled={running} onChange={event=>setAllowRotation(event.target.checked)}/>允许材料复用时旋转原砖90°</label>
      {onConditionsChange&&<button type="button" disabled={running||busy||kerf.trim()===''||!Number.isFinite(Number(kerf))||Number(kerf)<0} onClick={()=>onConditionsChange({kerfMm:Number(kerf),allowRotation})}>应用材料条件</button>}
      <p className="muted">材料核算与方案优化共用此条件。材料规格保持不变，切缝不是通用施工标准。</p>
    </details>
    <div className="run-actions"><button className="primary" disabled={busy||running} onClick={()=>void generate()}>{running?'正在生成…':'生成优化方案'}</button>
      {running&&<button onClick={()=>{invalidate();setRunning(false);setBatch(undefined);setMessage('已取消本次任务，后续返回结果不会应用。');}}>取消</button>}
    </div>
    {message&&<p role="status">{message}</p>}
    {visible.map((candidate,index)=><div className="candidate" key={candidate.id}>
      <strong>方案 {index+1}</strong>
      <p>原砖 {format(candidate.pattern?.values['material-count'])} · 完整性 {percentage(candidate.pattern?.values['visual-integrity'])}</p>
      <p className="muted">铺贴方向 {candidate.layout.angleDegrees}°</p>
      <div className="candidate-actions"><button disabled={busy||running} onClick={()=>select(candidate,false)}>预览</button><button disabled={busy||running} onClick={()=>select(candidate,true)}>确认应用</button></div>
      <details><summary>方案依据与限制</summary>
        <dl>{Object.entries(candidate.pattern?.values??{}).map(([id,value])=><div key={id}><dt>{({'material-count':'原砖投入（块）','material-waste':'切缝损耗（mm²）','material-offcut-area':'剩余可用材料面积（mm²）','visual-integrity':'整砖覆盖率','edge-width':'裁切包络宽度（mm）','pattern-direction-deviation':'花纹方向偏差（°）','pattern-edge-color-difference':'相邻砖面边缘色差','focus-full-tile-coverage':'重点范围整砖覆盖率','min-cut-envelope-width':'裁切包络宽度（mm）','joint-mirror-deviation':'砖缝对称偏差（mm）','reference-joint-distance':'参考线对齐偏差（mm）','pattern-adjacent-repeat-ratio':'相邻砖面重复比例','pattern-confirmed-relation-mismatch':'已确认拼接关系冲突数'} as Record<string,string>)[id]??id}</dt><dd>{format(value,4)}</dd></div>)}</dl>
        {!!candidate.pattern?.unavailableObjectives.length&&<p className="muted">部分目标缺少可比较证据，本次未计入：{candidate.pattern.unavailableObjectives.join('、')}</p>}
        <p className="muted">有限搜索结果，不保证全局最优；材料数量为几何可行预估，不含采购备料。无统一审美总分。</p>
      </details>
    </div>)}
  </section>;
}
