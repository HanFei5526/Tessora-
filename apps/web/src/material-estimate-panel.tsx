import type {MaterialConditions} from './material-conditions';
import { materialPatternContext } from './tile-surfaces';
import type { SurfaceProject } from './tile-surfaces';
import { useEffect, useMemo, useRef, useState } from 'react';
import { materialInputKey } from '@tessora/geometry';
import type { MaterialEstimate, MaterialInput } from '@tessora/geometry';
import type { StudioResult } from './studio-engine';

type Calculation = { key: string; state: 'running' } | { key: string; state: 'failed'; message: string }
  | { key: string; state: 'ready'; result: MaterialEstimate };

export function MaterialEstimatePanel({ result,surfaces,onEstimate,conditions }: { result: StudioResult;conditions?:MaterialConditions;surfaces?:SurfaceProject;onEstimate?:(estimate:MaterialEstimate|undefined)=>void }) {
  const notify=useRef(onEstimate);notify.current=onEstimate;
  const kerfMm=conditions?.kerfMm??result.pattern?.materialOptions?.kerfMm??0;
  const allowRotation=conditions?.allowRotation??result.pattern?.materialOptions?.allowRotation??true;
  const [retry, setRetry] = useState(0);
  const [calculation, setCalculation] = useState<Calculation>();
  const input: MaterialInput = useMemo(() => ({ tile: result.tile, tiles: result.tiles, kerfMm, allowRotation,pattern:materialPatternContext(surfaces,result.tile,result.tiles,result.pattern?.assignments) }),
    [result.tile, result.tiles, result.pattern, kerfMm, allowRotation,surfaces]);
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
  return <section className="material-estimate" aria-label="材料数量核算">
    <div role="status" aria-live="polite">
      {(!current || current.state === 'running') && <p>正在核算用砖量…</p>}
      {current?.state === 'failed' && <p className="material-error">{current.message} <button onClick={()=>setRetry(n=>n+1)}>重新核算</button></p>}
      {estimate && <span className="sr-only">核算完成：用砖 {estimate.stockCount} 块，整砖 {estimate.fullTileCount} 块，需切割原砖 {estimate.cutStockCount} 块。</span>}
    </div>
    <dl className="material-totals" aria-label="材料核算数量">
      <div><dt>所需瓷砖</dt><dd>{estimate ? estimate.stockCount : '—'} <small>块原砖</small></dd></div>
      <div><dt>整砖直接铺</dt><dd>{estimate ? estimate.fullTileCount : '—'} <small>块</small></dd></div>
      <div><dt>需切割瓷砖</dt><dd>{estimate ? estimate.cutStockCount : '—'} <small>块原砖</small></dd></div>
    </dl>
    {estimate && <details className="calculation-details"><summary>裁切与余料明细</summary>
      <dl className="metrics">
        <div><dt>裁切安装片</dt><dd>{estimate.cutPieceCount} 片</dd></div>
        <div><dt>余料满足</dt><dd>{estimate.reusedPieceCount} 片</dd></div>
        <div><dt>实际铺贴面积</dt><dd>{(estimate.installedAreaMm2/1e6).toLocaleString('zh-CN',{maximumFractionDigits:4})} m²</dd></div>
        <div><dt>剩余材料面积</dt><dd>{(estimate.remainingAreaMm2/1e6).toLocaleString('zh-CN',{maximumFractionDigits:4})} m²</dd></div>
        <div><dt>切缝损耗</dt><dd>{(estimate.kerfAreaMm2/1e6).toLocaleString('zh-CN',{maximumFractionDigits:4})} m²</dd></div>
        <div><dt>材料利用率</dt><dd>{estimate.stockCount>0?(100*estimate.installedAreaMm2/(estimate.stockCount*result.tile.widthMm*result.tile.heightMm)).toFixed(1)+'%':'—'}</dd></div>
      </dl><p className="muted">当前方案的理论几何利用，未含采购备料。{estimate.optimalCountProved?'用砖量已达到面积下界。':'当前为可行预估，未证明最少用砖。'}</p>
    </details>}
  </section>;
}
