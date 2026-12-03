import { expect, it } from 'vitest';
import { evaluatePattern, selectDesignCandidates } from '@tessora/design';
import type { PatternFaceInput } from '@tessora/design';
import { createCopilotController, parseCopilotIntent, toDesignIntent, createToolRegistry } from '@tessora/ai';
import type { CopilotContext, CopilotCandidate } from '@tessora/ai';
const face=(faceId:string,value=0):PatternFaceInput=>({faceId,analysisVersion:'test-pixels-v1',dominantDirectionDeg:0,directionStrength:1,confidence:1,source:'image-inferred',
  edgeSamples:{top:[[value,value,value]],bottom:[[value,value,value]],left:[[value,value,value]],right:[[value,value,value]]}});
const context:CopilotContext={projectId:'project',spaceRevision:'s1',designRevision:'d1',zoneId:'zone',tile:{id:'tile',widthMm:600,heightMm:300},layout:{angleDegrees:0,offsetMm:[0,0],jointMm:3},locks:{material:true}};
const candidate=(id='real-candidate',material=10):CopilotCandidate=>({id,version:{spaceRevision:'s1',designRevision:'d1'},parameters:{tileId:'tile',widthMm:600,heightMm:300,angleDegrees:0,offsetMm:[0,0]},metrics:{'material-count':material,'full-tile':1},evidenceIds:['engine-layout:component-1']});
it('P01/P11 neutral flat faces do not invent direction and actual edge evidence changes candidate selection',()=>{
  const input={faces:[{...face('flat'),dominantDirectionDeg:null,directionStrength:0}],assignments:[{tileId:'a',faceId:'flat',rotationDeg:0}],adjacency:[]};
  expect(evaluatePattern(input).metrics[0].value.state).toBe('not-applicable');
  const rows=[{id:'a',value:'a',hardConstraintsSatisfied:true,metrics:{'visual-integrity':.8,'edge-width':50,'pattern-edge-color-difference':.7}},
    {id:'b',value:'b',hardConstraintsSatisfied:true,metrics:{'visual-integrity':.8,'edge-width':50,'pattern-edge-color-difference':.1}}];
  expect(selectDesignCandidates({candidates:rows,strategy:'visual',patternActive:false}).frontier.map(c=>c.id)).toEqual(['a','b']);
  expect(selectDesignCandidates({candidates:rows,strategy:'visual',patternActive:true}).frontier.map(c=>c.id)).toEqual(['b']);
});
it('P02/P08 confirmed hard direction and rotations reject incompatible assignments, inference cannot become hard facts',()=>{
  const base={faces:[face('wood')],assignments:[{tileId:'a',faceId:'wood',rotationDeg:90}],adjacency:[],materialDirections:{wood:0}};
  expect(evaluatePattern({...base,rules:[{source:'manufacturer',confirmed:true,kind:'hard',allowedRotations:[0]}]}).feasible).toBe(false);
  expect(evaluatePattern({...base,rules:[{source:'image-inferred',confirmed:true,kind:'hard',allowedRotations:[0,90]}]}).violations).toContain('unconfirmed-hard-pattern-rule');
  expect(evaluatePattern({...base,referenceDirectionDeg:0}).metrics[0].value).toEqual({state:'measured',value:90});
});
it('P05/P10 actual matching colors do not certify numbered continuity',()=>{
  const base={faces:[face('a'),face('b')],assignments:[{tileId:'1',faceId:'a',rotationDeg:0},{tileId:'2',faceId:'b',rotationDeg:0}],adjacency:[{firstTileId:'1',secondTileId:'2',firstEdge:'right' as const,secondEdge:'left' as const}]};
  const result=evaluatePattern(base);
  expect(result.metrics.find(m=>m.id==='pattern-edge-color-difference')?.value).toEqual({state:'measured',value:0});
  expect(result.metrics.find(m=>m.id==='pattern-confirmed-relation-mismatch')?.value.state).toBe('missing');
  expect(evaluatePattern({...base,rules:[{source:'manufacturer',confirmed:true,kind:'hard',allowedNeighbors:[]}]}).feasible).toBe(false);
});
it('P12 three strategies compare real measured objectives, no fabricated three different answers',()=>{
  const rows=[{id:'a',value:1,hardConstraintsSatisfied:true,metrics:{'material-count':8,'material-waste':100,'visual-integrity':.7,'edge-width':20}},
    {id:'b',value:2,hardConstraintsSatisfied:true,metrics:{'material-count':10,'material-waste':200,'visual-integrity':.9,'edge-width':50}}];
  expect(selectDesignCandidates({candidates:rows,strategy:'material'}).frontier.map(c=>c.id)).toEqual(['a']);
  expect(selectDesignCandidates({candidates:rows,strategy:'visual'}).frontier.map(c=>c.id)).toEqual(['b']);
  expect(selectDesignCandidates({candidates:rows,strategy:'balanced'}).frontier.map(c=>c.id)).toEqual(['a','b']);
});
it('A01/A02/A03/A04/A05/A06/A07/A08/A10/A11 parse into explicit goals, locks and targeted clarification',()=>{
  expect(parseCopilotIntent('尽量节省材料',context).intent?.strategy).toBe('material');
  expect(parseCopilotIntent('更加规整对称',context).intent?.objectives).toContain('symmetry');
  expect(parseCopilotIntent('入口尽量整砖',context).question).toContain('选中');
  expect(parseCopilotIntent('这里整砖',{...context,selectedRef:{id:'entry',kind:'focus'}}).intent?.scopeId).toBe('entry');
  expect(parseCopilotIntent('砖缝对齐参考轴',context).question).toContain('参考轴线');
  expect(parseCopilotIntent('砖缝对齐参考轴',{...context,referenceAxes:[{id:'axis',angleDegrees:0}]}).intent?.constraints.some(c=>c.field==='alignment')).toBe(true);
  expect(parseCopilotIntent('木纹沿房间长边',context).question).toContain('长边方向');
  expect(parseCopilotIntent('木纹沿房间长边',{...context,roomLongAxisDegrees:90}).intent?.constraints.some(c=>c.field==='pattern-direction'&&c.value===90)).toBe(true);
  expect(parseCopilotIntent('提高花纹连续性',context).intent?.objectives).toContain('pattern-continuity');
  const parsed=parseCopilotIntent('保持规格不变，原砖不超过12块',context).intent!;
  expect(parsed.constraints).toContainEqual({field:'material-count',kind:'hard',value:12});
  expect(toDesignIntent(parsed,context).intent.constraints[0].metricId).toBe('material-original-count');
});
it('A09/A12/A13/A14 calls actual ports in multiple rounds, filters unsupported locks, applies only confirmed registered candidates',async()=>{
  let calls=0,applied='';
  const controller=createCopilotController({getContext:()=>context,search:async()=>{calls++;return [candidate('candidate-'+calls)];},apply:async c=>{applied=c.id;}});
  const result=await controller.run({text:'保持规格不变，原砖不超过12块',maxIterations:2});
  expect(result.mode).toBe('deterministic-simulator');expect(result.state).toBe('ready');expect(calls).toBe(2);
  expect(result.audit.filter(a=>a.tool==='design.optimize'&&a.state==='completed')).toHaveLength(2);
  expect((await controller.confirm({proposalId:result.proposalId!,candidateId:'forged',confirmed:true})).ok).toBe(false);
  expect((await controller.confirm({proposalId:result.proposalId!,candidateId:'candidate-1',confirmed:false})).ok).toBe(false);
  expect(applied).toBe('');
  expect((await controller.confirm({proposalId:result.proposalId!,candidateId:'candidate-1',confirmed:true})).ok).toBe(true);expect(applied).toBe('candidate-1');
  expect((await controller.confirm({proposalId:result.proposalId!,candidateId:'candidate-1',confirmed:true})).ok).toBe(false);
});
it('A13 rejects changed material dimensions, unknown hard metrics and stale project version',async()=>{
  const controller=createCopilotController({getContext:()=>context,search:async()=>[{...candidate(),parameters:{...candidate().parameters,widthMm:999}}],apply:async()=>{throw Error('not expected');}});
  expect((await controller.run({text:'保持规格不变'})).state).toBe('failed');
  const unknown=createCopilotController({getContext:()=>context,search:async()=>[{...candidate(),metrics:{'material-count':null}}],apply:async()=>{}});
  expect((await unknown.run({text:'原砖不超过12块'})).state).toBe('failed');
  let current=context;
  const stale=createCopilotController({getContext:()=>current,search:async()=>{current={...context,designRevision:'d2'};return [candidate()];},apply:async()=>{}});
  expect((await stale.run({text:'优化'})).state).toBe('cancelled');
});
it('A15 unavailable model/tool does not fabricate results; cancellation and time budgets stop waiting',async()=>{
  const failing=createCopilotController({getContext:()=>context,search:async()=>{throw Error('engine-offline');},apply:async()=>{}});
  expect((await failing.run({text:'优化'})).state).toBe('failed');
  const hanging=createCopilotController({getContext:()=>context,search:()=>new Promise(()=>{}),apply:async()=>{}});
  expect((await hanging.run({text:'优化',timeBudgetMs:5})).state).toBe('cancelled');
  expect((await hanging.run({text:'优化',signal:{aborted:true}})).state).toBe('cancelled');
});
it('registry validates actual registered tool permissions and output rather than arbitrary model calls',async()=>{
  const registry=createToolRegistry();registry.register({name:'read',permission:'read',validateInput:v=>v===1,validateOutput:v=>v===2,execute:async()=>2});
  await expect(registry.invoke('read',1,new Set(['read']))).resolves.toBe(2);
  await expect(registry.invoke('read',1,new Set())).rejects.toThrow('permission');
  await expect(registry.invoke('read',3,new Set(['read']))).rejects.toThrow('input');
});
