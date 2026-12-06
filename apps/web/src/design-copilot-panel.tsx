import { useEffect,useMemo,useRef,useState } from 'react';
import { createCopilotController } from '@tessora/ai';
import type { CopilotContext,CopilotIntent,CopilotRunResult } from '@tessora/ai';
import type { TilingZone } from '@tessora/contracts';
import type { Draft,ZoneDesign } from './workspace';
import type { StudioResult } from './studio-engine';
import { recommendStudio } from './studio-client';
import type { AssistantHistoryEntry } from './tile-surfaces';

export function DesignCopilotPanel({draft,zone,design,busy,onPreview,onApply,onRecord}:{draft:Draft;zone:TilingZone;design:ZoneDesign;busy:boolean;onPreview:(r:StudioResult)=>void;onApply:(r:StudioResult)=>void;onRecord:(e:AssistantHistoryEntry)=>void}){
 const [kerf,setKerf]=useState(''),[text,setText]=useState(''),[running,setRunning]=useState(false),[message,setMessage]=useState(''),[result,setResult]=useState<CopilotRunResult>(),[candidates,setCandidates]=useState<readonly StudioResult[]>([]),[lockDirection,setLockDirection]=useState(false);
 const latest=useRef({draft,zone,design,lockDirection});latest.current={draft,zone,design,lockDirection};
 const version=JSON.stringify([draft.plan.revision,zone,design,draft.surfaces]);const versionRef=useRef(version);versionRef.current=version;
 const results=useRef(new Map<string,StudioResult>()),abort=useRef<AbortController | undefined>(undefined);
 const context=():CopilotContext=>{const p=latest.current;return {projectId:p.draft.plan.id,spaceRevision:p.draft.plan.revision,designRevision:versionRef.current,zoneId:p.zone.id,tile:p.design.tile,layout:p.design.layout,locks:{material:true,...(p.lockDirection?{direction:p.design.layout.angleDegrees}:{})}};};
 async function search(intent:Pick<CopilotIntent,'strategy'|'constraints'>,iteration=1){
  const p=latest.current;const start=versionRef.current;
  const direction=intent.constraints.find(c=>c.kind==='hard'&&c.field==='direction');
  const faces=(p.draft.surfaces?.faces??[]).map(({originalUrl:_a,imageUrl:_b,...face})=>face);
  const computed=await recommendStudio(p.draft.plan,p.zone,p.design.tile,p.design.layout,p.design.focus,{faces,strategy:intent.strategy,kerfMm:Number(kerf),allowMaterialRotation:false,maxLayouts:Math.min(12,iteration*4),allowedDirections:direction&&typeof direction.value==='number'?[direction.value]:p.lockDirection?[p.design.layout.angleDegrees]:[0,90,180,270]});
  if(start!==versionRef.current||abort.current?.signal.aborted)throw Error('设计已变化或任务已取消，请重新计算。');
  const all=[...new Map([computed.current,...computed.candidates].map(c=>[c.id,c])).values()];all.forEach(c=>results.current.set(c.id,c));return all;
 }
 const controller=useMemo(()=>createCopilotController({getContext:context,search:async(intent,budget)=>{
  const all=await search(intent,budget.iteration);return all.slice(0,budget.maxCandidates).map(c=>({id:c.id,version:{spaceRevision:context().spaceRevision,designRevision:context().designRevision},parameters:{angleDegrees:c.layout.angleDegrees,offsetMm:c.layout.offsetMm,jointMm:c.layout.jointMm,tileId:c.tile.id,widthMm:c.tile.widthMm,heightMm:c.tile.heightMm},metrics:{...c.pattern?.values,'full-tile':c.pattern?.values['visual-integrity']??null,'pattern-direction':c.pattern?.values['pattern-direction-deviation']??null},evidenceIds:c.evaluations.flatMap(e=>e.evidence.map(x=>JSON.stringify(x)))}));
 },apply:async candidate=>{const actual=results.current.get(candidate.id);if(!actual)throw Error('候选已失效');onApply(actual);}}),[version,kerf,lockDirection]);
 useEffect(()=>()=>{abort.current?.abort();controller.cancel();},[controller]);
 async function run(){if(!kerf.trim()||!Number.isFinite(Number(kerf))||Number(kerf)<0){setMessage('请先填写本次材料核算的切缝宽度。');return;}abort.current?.abort();abort.current=new AbortController();setRunning(true);setMessage('正在调用真实铺贴、花纹及材料计算…');setCandidates([]);setResult(undefined);results.current.clear();try{
  {const value=await controller.run({text,maxIterations:2,maxCandidates:8,timeBudgetMs:30000,signal:abort.current.signal});setResult(value);setCandidates(value.candidates.map(c=>results.current.get(c.id)!).filter(Boolean));setMessage(value.question??'约束已验证，请预览并确认应用。');onRecord({mode:'deterministic-simulator',text,summary:value.question??value.state,createdAt:new Date().toISOString(),audit:value.audit.map(a=>({tool:a.tool,state:a.state,detail:a.message??a.sourceVersion}))});}
 }catch(e){setMessage(e instanceof Error?e.message:'计算失败');}finally{setRunning(false);}}
 return <section className="section settings-card assistant-workflow">
 <p className="assistant-context">当前区域 · {zone.name || '已选铺贴范围'} · 瓷砖 {design.tile.widthMm} × {design.tile.heightMm} mm</p>
 <p className="muted">AI协调：确定性模拟，未接入语言模型；铺贴、花纹和材料由真实引擎计算。</p>
 <label>你希望怎样改善这个空间？<textarea aria-label="协同设计意图" rows={4} value={text} onChange={e=>setText(e.target.value)} placeholder="例如：保持规格不变，尽量节省材料"/></label>
 <div className="intent-suggestions" aria-label="设计意图示例">
   <button disabled={running} onClick={()=>setText('保持规格不变，尽量节省材料')}>尽量节省材料</button>
   <button disabled={running} onClick={()=>setText('保持规格不变，优先改善铺贴的视觉完整性')}>改善视觉完整性</button>
   <button disabled={running} onClick={()=>setText('保持规格不变，兼顾美观和材料用量')}>比较综合取舍</button>
 </div>
 <details className="assistant-calculation">
 <summary>计算条件{kerf.trim() ? ' · 已设置' : ' · 请填写材料切缝'}</summary>
 <label>材料切缝（mm）<input aria-label="助手计算切缝" type="number" min="0" step="any" value={kerf} onChange={e=>{setKerf(e.target.value);setCandidates([]);setResult(undefined);}}/></label>
 <label className="check-item"><input type="checkbox" checked={lockDirection} onChange={e=>{setLockDirection(e.target.checked);setCandidates([]);}}/>锁定当前铺贴方向</label>
 <p className="muted">保留当前瓷砖规格。切缝为本次计算条件，请填写实际数值。</p>
 </details>
 <div className="assistant-run-actions">
 <button className="primary" disabled={busy||running||!text.trim()} onClick={()=>void run()}>{running?'正在分析与计算…':'分析并生成建议（模拟）'}</button>
 {running && <button onClick={()=>{abort.current?.abort();controller.cancel();setCandidates([]);setMessage('已取消，不应用结果。');}}>取消任务</button>}
 </div><p role="status">{message}</p>
 {result?.intent&&<details><summary>查看识别的约束</summary><ul>{result.intent.constraints.map((constraint,index)=><li key={index}>{constraint.field} · {String(constraint.value)} · {constraint.kind==='hard'?'必须满足':'设计偏好'}</li>)}</ul></details>}
 {candidates.map((c,i)=><div className="candidate" key={c.id}><strong>候选 {i+1}</strong><p>方向 {c.layout.angleDegrees}° · 原砖 {c.pattern?.values['material-count']??'未核算'} · 完整性 {c.pattern?.values['visual-integrity']?.toFixed(3)??'不可评价'}</p><button onClick={()=>onPreview(c)}>预览</button><button disabled={running||busy} onClick={()=>{if(result?.proposalId)void controller.confirm({proposalId:result.proposalId,candidateId:c.id,confirmed:true}).then(r=>setMessage(r.message));else if(versionRef.current===version)onApply(c);}}>确认应用</button></div>)}
 {result&&<details><summary>工具调用记录（{result.audit.length}）</summary>{result.audit.map((a,i)=><p key={i}>{a.tool} · {a.state} {a.message}</p>)}</details>}
 <p className="muted">需轴线、局部标记或厂家连纹资料而信息不足时将澄清或报告未支持，不猜测几何事实。</p></section>;
}

