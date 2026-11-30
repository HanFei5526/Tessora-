import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Polygon, TileSpec } from '@tessora/contracts';
import { planMaterialCuts } from './material-cutting';
import type { MaterialCuttingPlan } from './material-cutting';
import type { StudioResult } from './studio-engine';

const area = new Intl.NumberFormat('zh-CN',{maximumFractionDigits:4});
const metres = (value: number) => `${area.format(value / 1e6)} m²`;
const path = (polygon: Polygon) => [polygon.outer,...polygon.holes].map(ring => 'M '+ring.map(([x,y])=>`${x},${-y}`).join(' L ')+' Z').join(' ');
export function MaterialPanel({result,tile,busy}:{readonly result:StudioResult;readonly tile:TileSpec;readonly busy:boolean}) {
  const [kerf,setKerf] = useState('');
  const [minimum,setMinimum] = useState('');
  const [rotation,setRotation] = useState('');
  const [confirmed,setConfirmed] = useState(false);
  const [working,setWorking] = useState(false);
  const [plan,setPlan] = useState<MaterialCuttingPlan>();
  const [error,setError] = useState('');
  const [stockIndex,setStockIndex] = useState(0);
  const [selectedOperation,setSelectedOperation] = useState('');
  const request = useRef(0);
  useEffect(() => () => { request.current++; },[]);
  useEffect(() => { if (busy) { request.current++;setPlan(undefined);setWorking(false); } },[busy]);
  function invalidate() { request.current++;setPlan(undefined);setError('');setConfirmed(false); }
  const valid = kerf.trim() !== '' && minimum.trim() !== '' && [Number(kerf),Number(minimum)].every(value=>Number.isFinite(value)&&value>=0) && rotation !== '' && confirmed;
  async function calculate(event:FormEvent) {
    event.preventDefault();
    if (!valid || busy || working) return;
    const id = ++request.current;
    setWorking(true);setError('');setPlan(undefined);
    try {
      await new Promise<void>(resolve=>setTimeout(resolve,0));
      if (id !== request.current) return;
      const value = await planMaterialCuts(result,tile,{kerfMm:Number(kerf),minPieceMm:Number(minimum),allowRotation:rotation==='yes'});
      if (id !== request.current) return;
      setPlan(value);setStockIndex(0);setSelectedOperation('');
    } catch (failure) { if (id === request.current) setError(failure instanceof Error ? failure.message : '材料试算未完成，请重试。'); }
    finally { if (id === request.current) setWorking(false); }
  }
  const stock = plan?.stocks[stockIndex];
  const operations = plan?.operations.filter(operation=>operation.stockId===stock?.id) ?? [];
  const selected = operations.find(operation=>operation.id===selectedOperation) ?? operations[0];
  const points = result.domain.surface.flatMap(polygon=>polygon.outer);
  const xs=points.map(point=>point[0]), ys=points.map(point=>-point[1]);
  const left=Math.min(...xs),top=Math.min(...ys),width=Math.max(...xs)-left,height=Math.max(...ys)-top;
  const padding=Math.max(width,height)*.04;
  return <details className="material-panel">
    <summary>材料裁切与余料复用</summary>
    <p className="muted">按当前区域试算矩形构件，不改变铺贴位置。先确认加工条件；结果为理论方案，不是施工认证或采购建议。</p>
    <form aria-label="材料试算条件" onSubmit={calculate}>
      <fieldset disabled={busy || working}>
        <div className="fields">
          <label>切缝宽（mm）<input aria-label="材料切缝宽度" type="number" min="0" step="any" required value={kerf} onChange={event=>{invalidate();setKerf(event.target.value);}} /></label>
          <label>最小可用尺寸（mm）<input aria-label="材料最小尺寸" type="number" min="0" step="any" required value={minimum} onChange={event=>{invalidate();setMinimum(event.target.value);}} /></label>
          <label>允许原料旋转<select aria-label="材料旋转条件" required value={rotation} onChange={event=>{invalidate();setRotation(event.target.value);}}>
            <option value="">请选择条件</option><option value="no">不允许</option><option value="yes">允许旋转90°</option>
          </select></label>
        </div>
        <label className="check-item"><input type="checkbox" checked={confirmed} onChange={event=>{setConfirmed(event.target.checked);setPlan(undefined);}} />我确认以上条件用于本次理论试算</label>
        <button type="submit" disabled={!valid || busy || working}>{working?'正在试算…':'计算材料复用'}</button>
      </fieldset>
    </form>
    {error && <p role="alert" className="warn-text">{error}</p>}
    {plan && <div className="material-results" aria-live="polite">
      <p className="material-status">{plan.state==='complete'?'当前区域：矩形构件理论方案':'部分构件理论方案，非整区用量'}</p>
      <p className="muted">已支持 {plan.supportedCount} 片，未支持 {plan.unsupportedCount} 片。只对已支持的需求统计。</p>
      <dl className="metrics">
        <div><dt>理论原砖投入</dt><dd>{plan.originalCount} 块</dd></div>
        <div><dt>余料复用安装片</dt><dd>{plan.reusedPieceCount} 片</dd></div>
        <div><dt>相比逐片取新砖减少</dt><dd>{plan.savedOriginalCount} 块</dd></div>
        <div><dt>已支持安装面积</dt><dd>{metres(plan.installedAreaMm2)}</dd></div>
        <div><dt>切缝损耗面积</dt><dd>{metres(plan.kerfAreaMm2)}</dd></div>
        <div><dt>理论可用余料</dt><dd>{metres(plan.reusableAreaMm2)}</dd></div>
        <div><dt>低于所填尺寸的余料</dt><dd>{metres(plan.wasteAreaMm2)}</dd></div>
      </dl>
      <p className="muted">减少量对比相同已支持构件逐片取新砖的基准，未经全局最优证明。余料是否现场可用，还需核查批次、原厂边和工具能力。采购建议尚未生成。</p>
      {plan.unsupportedCount>0 && <details><summary>查看未支持构件（{plan.unsupportedCount}）</summary><ul className="material-unsupported">{plan.unsupported.map(item=><li key={item.id}>{item.id.split(',').at(-1)?.slice(-30)}：{item.reason}</li>)}</ul></details>}
      {stock && <details className="material-drawings">
        <summary>查看原砖裁切与铺贴位置</summary>
        <label>原砖<select aria-label="查看裁切原砖" value={stockIndex} onChange={event=>{setStockIndex(Number(event.target.value));setSelectedOperation('');}}>{plan.stocks.map((item,index)=><option key={item.id} value={index}>原砖 {index+1} · {item.width} × {item.height} mm</option>)}</select></label>
        <svg className="material-stock-svg" viewBox={`0 0 ${stock.width} ${stock.height}`} role="img" aria-label="原砖真实裁切示意">
          <rect className="material-stock" width={stock.width} height={stock.height} />
          <g transform={`translate(0 ${stock.height}) scale(1 -1)`}>
            {plan.offcuts.filter(offcut=>offcut.rootId===stock.id&&offcut.state!=='consumed').map(offcut=><rect key={offcut.id} className={'material-offcut '+offcut.state} {...offcut.rect}><title>{offcut.id} · {offcut.state==='available'?'理论可用余料':'低于最小尺寸余料'}</title></rect>)}
            {operations.flatMap(operation=>operation.kerf.map((rect,index)=><rect key={operation.id+':kerf:'+index} className="material-kerf" {...rect} />))}
            {operations.map(operation=><rect key={operation.id} className={'material-piece'+(operation.id===selected?.id?' selected':'')} {...operation.piece} tabIndex={0} role="button" aria-label={'定位安装片 '+operation.componentId} onClick={()=>setSelectedOperation(operation.id)} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();setSelectedOperation(operation.id);}}}><title>{operation.componentId} · 来源 {operation.sourceId} · 旋转 {operation.rotation}°</title></rect>)}
          </g>
        </svg>
        <p className="muted">深色为选中安装片，浅色为其他安装片，虚线为余料，细带为切缝。点击安装片查看铺贴位置。</p>
        {selected && <>
          <p>砖位 {selected.tileId} · 安装片 {selected.componentId}</p>
          <p className="muted">原砖 {selected.stockId}，本次取自 {selected.sourceId}；原砖局部尺寸 {selected.piece.width} × {selected.piece.height} mm，原料排样旋转 {selected.rotation}°。</p>
          <svg className="material-location-svg" viewBox={`${left-padding} ${top-padding} ${width+2*padding} ${height+2*padding}`} role="img" aria-label="对应真实铺贴位置">
            {result.domain.surface.map((polygon,index)=><path key={index} className="material-domain" d={path(polygon)} fillRule="evenodd" />)}
            <path className="material-installed-location" d={path(selected.installedShape)} fillRule="evenodd" />
          </svg>
        </>}
      </details>}
    </div>}
  </details>;
}
