import { materialPatternContext } from './tile-surfaces';
import type { SurfaceProject } from './tile-surfaces';
import { useEffect, useMemo, useRef, useState } from 'react';
import { materialInputKey } from '@tessora/geometry';
import type { MaterialEstimate, MaterialInput } from '@tessora/geometry';
import type { StudioResult } from './studio-engine';

type Calculation = { key: string; state: 'running' } | { key: string; state: 'failed'; message: string }
  | { key: string; state: 'ready'; result: MaterialEstimate };

export function MaterialEstimatePanel({ result,surfaces,onEstimate,onConfirmDirection }: { result: StudioResult;surfaces?:SurfaceProject;onEstimate?:(estimate:MaterialEstimate|undefined)=>void;onConfirmDirection?:(angle:number)=>void }) {
  const notify=useRef(onEstimate);notify.current=onEstimate;
  const [kerfMm, setKerfMm] = useState(result.pattern?.materialOptions?.kerfMm??0);
  const [allowRotation, setAllowRotation] = useState(result.pattern?.materialOptions?.allowRotation??true);
  useEffect(()=>{setKerfMm(result.pattern?.materialOptions?.kerfMm??0);setAllowRotation(result.pattern?.materialOptions?.allowRotation??true);},[result.id]);
  const [retry, setRetry] = useState(0);
  const [calculation, setCalculation] = useState<Calculation>();
  const input: MaterialInput = useMemo(() => ({ tile: result.tile, tiles: result.tiles, kerfMm, allowRotation,pattern:materialPatternContext(surfaces,result.tile,result.tiles,result.pattern?.assignments) }),
    [result.tile, result.tiles, result.pattern, kerfMm, allowRotation,surfaces]);
  const angle=((result.layout.angleDegrees%360)+360)%360;
  const affectedFaces=input.pattern?.faces.filter(face=>input.pattern!.constraints.some(c=>c.strength==='hard'&&c.rule.kind==='rotation'&&c.id===face.faceId+':rotation'&&!c.rule.allowedRotationsDeg.some(a=>Math.abs(((a-angle+540)%360)-180)<1e-6)))??[];
  const key = useMemo(() => materialInputKey(input), [input]);
  useEffect(() => {
    let worker: Worker | undefined;
    let stopped = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    setCalculation({ key, state: 'running' });
    const timer = setTimeout(() => {
      try {
        worker = new Worker(new URL('./material-worker.ts', import.meta.url), { type: 'module' });
        timeout = setTimeout(() => {
          worker?.terminate();
          if (!stopped) setCalculation({ key, state: 'failed', message: '本次核算超时，请重试或缩小铺贴区域。' });
        }, 20000);
        worker.onmessage = (event: MessageEvent<{ ok: true; result: MaterialEstimate } | { ok: false; message: string }>) => {
          clearTimeout(timeout); worker?.terminate();
          if (stopped) return;
          const response = event.data;
          if (response.ok) {
            if (response.result.inputKey !== key) {
              setCalculation({ key, state: 'failed', message: '材料核算版本不一致，请重新核算。' });
              return;
            }
            setCalculation({ key, state: 'ready', result: response.result });
          } else setCalculation({ key, state: 'failed', message: response.message });
        };
        worker.onerror = () => {
          clearTimeout(timeout); worker?.terminate();
          if (!stopped) setCalculation({ key, state: 'failed', message: '材料计算线程异常，请重试。' });
        };
        worker.postMessage(JSON.parse(key) as MaterialInput);
      } catch {
        clearTimeout(timeout); worker?.terminate();
        if (!stopped) setCalculation({ key, state: 'failed', message: '材料计算暂不可用，请重试。' });
      }
    }, 180);
    return () => { stopped = true; clearTimeout(timer); clearTimeout(timeout); worker?.terminate(); };
  }, [key, retry]);
  const current = calculation?.key === key ? calculation : undefined;
  const estimate = current?.state === 'ready' ? current.result : undefined;
  useEffect(()=>{notify.current?.(estimate);},[estimate]);
  const area = (value: number) => (value / 1e6).toLocaleString('zh-CN', { maximumFractionDigits: 4 });
  return <section className="material-estimate" aria-labelledby="material-estimate-heading">
    <h3 id="material-estimate-heading">材料核算预估</h3>
    <p className="muted">当前铺贴区域 · 含区域内余料复用</p>
    <div role="status" aria-live="polite">
      {(!current || current.state === 'running') && <p>正在核算用砖量…</p>}
      {current?.state === 'failed' && <div className="material-error">
        {affectedFaces.length>0 ? <><p>当前铺贴为 {angle}°，部分已确认砖面未允许这个安装方向。材料核算已停止，未更改你的方向限制。</p><p>请核对厂家方向要求；允许当前方向会更新当前规格已确认砖面的方向条件；不会改变铺贴位置。</p>{onConfirmDirection&&<button onClick={()=>onConfirmDirection(angle)}>允许当前 {angle}° 方向并重新核算</button>}<details><summary>查看原始错误</summary>{current.message}</details></> : <p>{current.message}</p>}
        <button onClick={() => setRetry(n => n+1)}>重新核算</button>
      </div>}
      {estimate && <span className="sr-only">核算完成：用砖 {estimate.stockCount} 块，整砖 {estimate.fullTileCount} 块，需切割原砖 {estimate.cutStockCount} 块。</span>}
    </div>
    <dl className="material-totals" aria-label="材料核算数量">
      <div><dt>所需原砖</dt><dd>{estimate ? estimate.stockCount : '—'} <small>块原砖</small></dd></div>
      <div><dt>整砖直接铺</dt><dd>{estimate ? estimate.fullTileCount : '—'} <small>块</small></dd></div>
      <div><dt>需裁切原砖</dt><dd>{estimate ? estimate.cutStockCount : '—'} <small>块原砖</small></dd></div>
    </dl>
    {estimate && <>
      <p className="muted">需要 {estimate.cutPieceCount} 片裁切砖，其中 {estimate.reusedPieceCount} 片由裁切余料提供。</p>
      <details><summary>统计口径与计算明细</summary>
        <p>所需原砖＝整砖直接铺＋需裁切原砖。每块原砖可裁出多片用于铺贴的砖片，剩余材料会继续用于其他位置。</p>
        <p>原砖投入 {area(estimate.stockCount * result.tile.widthMm * result.tile.heightMm)} m² · 实际铺贴 {area(estimate.installedAreaMm2)} m²</p>
        <p>最终余料 {area(estimate.remainingAreaMm2)} m² · 切缝损耗 {area(estimate.kerfAreaMm2)} m²</p>
        <p>总用料包含实际铺贴、余料和切缝损耗，不要求等于铺贴净面积；不同铺法可能需要更多原砖。</p>
        <p>{estimate.optimalCountProved ? '当前几何方案已达到面积下界。' : '当前为已验证的可行预估，未证明最少用砖量。'}</p>
        <p>仅统计当前方案，未含采购备料。余料以真实形状匹配；结果为理论几何利用，不代表施工工艺已确认。</p>
      </details>
    </>}
    <details><summary>材料核算设置</summary><div className="fields">
      <label>材料切缝（mm）<input aria-label="材料切缝" type="number" min="0" step="0.1" value={kerfMm}
        onChange={event => { const value = Number(event.target.value); if (Number.isFinite(value) && value >= 0) setKerfMm(value); }} /></label>
      <label className="material-rotation"><input type="checkbox" checked={allowRotation} onChange={event => setAllowRotation(event.target.checked)} />允许余料旋转（90°倍数）</label>
      </div><p className="muted">材料切缝与铺贴砖缝分别计算；修改这里不会改变铺贴设计。</p>
    </details>
  </section>;
}
