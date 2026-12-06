import type { DesignIntent, DesignScope } from '@tessora/contracts';
import { createToolRegistry } from './registry';
import { modelClarification, validateModelDecision } from './model-intent';

export interface CopilotContext {
  readonly projectId: string;
  readonly spaceRevision: string;
  readonly designRevision: string;
  readonly zoneId?: string;
  readonly selectedRef?: {readonly kind: string; readonly id: string};
  readonly focusRef?: string;
  readonly referenceAxes?: readonly {readonly id: string; readonly angleDegrees: number}[];
  readonly roomLongAxisDegrees?: number;
  readonly doorwayCount?: number;
  readonly tile: {readonly id: string; readonly widthMm: number; readonly heightMm: number};
  readonly layout: {readonly angleDegrees: number; readonly offsetMm: readonly [number,number]; readonly jointMm: number};
  readonly locks?: {readonly material?: boolean; readonly direction?: number; readonly layout?: boolean};
  readonly confirmedConstraints?: readonly CopilotConstraint[];
}
export interface CopilotConstraint {
  readonly field: 'direction' | 'material-count' | 'material-spec' | 'grid-position' | 'symmetry' | 'full-tile' | 'edge' | 'alignment' | 'pattern-direction' | 'pattern-continuity' | 'doorway-full-tile';
  readonly kind: 'hard' | 'preference';
  readonly value?: number | string;
  readonly refId?: string;
}
export interface CopilotIntent {
  readonly text: string;
  readonly strategy: 'material' | 'visual' | 'balanced';
  readonly scopeId: string;
  readonly constraints: readonly CopilotConstraint[];
  readonly objectives: readonly string[];
}
export interface CopilotCandidate {
  readonly id: string;
  readonly version: {readonly spaceRevision: string; readonly designRevision: string};
  readonly metrics: Readonly<Record<string, number | null>>;
  readonly parameters?: {readonly angleDegrees?: number; readonly tileId?: string; readonly widthMm?: number; readonly heightMm?: number; readonly offsetMm?: readonly [number,number]; readonly jointMm?:number};
  readonly evidenceIds: readonly string[];
}
export interface CopilotSignal {
  readonly aborted: boolean;
  addEventListener?(name: 'abort', listener: () => void, options?: {once?:boolean}): void;
  removeEventListener?(name: 'abort', listener: () => void): void;
}
export interface CopilotAudit {
  readonly tool: string;
  readonly iteration: number;
  readonly state: 'started' | 'completed' | 'rejected';
  readonly sourceVersion: string;
  readonly candidateIds?: readonly string[];
  readonly message?: string;
}
export interface CopilotRunResult {
  readonly mode: 'deterministic-simulator' | 'deepseek';
  readonly state: 'clarification' | 'ready' | 'failed' | 'cancelled';
  readonly intent?: CopilotIntent;
  readonly question?: string;
  readonly confirmDoorway?: boolean;
  readonly proposalId?: string;
  readonly candidates: readonly CopilotCandidate[];
  readonly audit: readonly CopilotAudit[];
}
export interface CopilotPorts {
  readonly getContext: () => CopilotContext;
  /** The search tool supplies the ranking for the requested design strategy. */
  readonly rankedSearch?: boolean;
  readonly interpret?: (text: string, lockedDirection: number | null, signal: CopilotSignal) => Promise<unknown>;
  readonly requirePreview?: boolean;
  readonly search: (intent: CopilotIntent, budget: {readonly iteration:number; readonly maxCandidates:number}, signal?: CopilotSignal) => Promise<readonly CopilotCandidate[]>;
  readonly apply: (candidate: CopilotCandidate, context: CopilotContext) => Promise<void>;
}
const clone = <T>(input:T):T => JSON.parse(JSON.stringify(input)) as T;
const key = (context:CopilotContext) => JSON.stringify(context);
const finite = (x:unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const angle = (x:number) => ((x%360)+360)%360;
function record(value:unknown): value is Record<string,unknown> { return !!value && typeof value==='object' && !Array.isArray(value); }
function validCandidates(value: unknown): value is readonly CopilotCandidate[] {
  if (!Array.isArray(value)) return false;
  const ids=new Set<string>();
  return value.every(c => {
    if(!record(c) || typeof c.id!=='string' || !c.id || ids.has(c.id) || !record(c.version)
      || typeof c.version.spaceRevision!=='string' || typeof c.version.designRevision!=='string'
      || !record(c.metrics) || !Object.values(c.metrics).every(v=>v===null||finite(v))
      || !Array.isArray(c.evidenceIds) || c.evidenceIds.length===0 || !c.evidenceIds.every(id=>typeof id==='string'&&id.length>0))return false;
    if(c.parameters!==undefined){
      if(!record(c.parameters))return false;
      const p=c.parameters;
      if(['angleDegrees','widthMm','heightMm','jointMm'].some(k=>p[k]!==undefined&&!finite(p[k])))return false;
      if(p.tileId!==undefined&&(typeof p.tileId!=='string'||!p.tileId))return false;
      if(p.offsetMm!==undefined&&(!Array.isArray(p.offsetMm)||p.offsetMm.length!==2||!p.offsetMm.every(finite)))return false;
    }
    ids.add(c.id); return true;
  });
}
export function parseCopilotIntent(text: string, context: CopilotContext): {intent?:CopilotIntent; question?:string} {
  if (!text.trim() || text.length>4000) return {question:'请简要说明要调整的房间、方向或设计目标。'};
  if (!context.zoneId) return {question:'请先选择一个已确认的铺贴区域。'};
  if (/取消锁定|解除锁定|放宽|修改墙|改变墙|删除项目|覆盖项目|调整户型/.test(text)) return {question:'这会改变已确认条件，请先在对应编辑功能中明确确认；协同优化不会直接修改这些事实。'};
  const local=/这里|这个区域|圈选|选中|入口|入户/.test(text);
  const ref=context.focusRef ?? context.selectedRef?.id;
  if (local && !ref) return {question:'请在画布选中或圈定你指的区域，再继续优化。'};
  const constraints:CopilotConstraint[]=[...(context.confirmedConstraints??[])];
  const objectives:string[]=[];
  let strategy:CopilotIntent['strategy']='balanced';
  if (/节省|省料|材料优先|少用砖/.test(text)) {strategy='material';objectives.push('material-count');}
  if (/规整|对称|平衡/.test(text)) {strategy='visual';objectives.push('symmetry');constraints.push({field:'symmetry',kind:'preference',refId:ref});}
  if (/整砖|完整/.test(text)) {objectives.push('full-tile');constraints.push({field:'full-tile',kind:/必须|一定|禁止/.test(text)?'hard':'preference',refId:ref,value:/必须|一定|禁止/.test(text)?1:undefined});}
  if (/边缘|窄砖/.test(text)) {objectives.push('edge');constraints.push({field:'edge',kind:'preference',refId:ref});}
  if (/对齐|砖缝/.test(text)) {
    const axes=context.referenceAxes??[];
    const axis=axes.find(a=>a.id===context.selectedRef?.id) ?? (axes.length===1?axes[0]:undefined);
    if(!axis)return {question:'请选中明确的参考轴线，不能从文字猜测砖缝对齐位置。'};
    objectives.push('alignment');constraints.push({field:'alignment',kind:/必须|一定/.test(text)?'hard':'preference',refId:axis.id,value:0});
  }
  if (/长边|纹理方向|花纹方向|木纹/.test(text)) {
    const direction=context.roomLongAxisDegrees;
    if(!finite(direction))return {question:'请确认房间长边方向或选择参考轴线，不能根据房间名称猜方向。'};
    objectives.push('pattern-direction');constraints.push({field:'pattern-direction',kind:/必须|一定|禁止/.test(text)?'hard':'preference',value:direction});
  }
  if (/连纹|花纹连续|纹理连续/.test(text)) {objectives.push('pattern-continuity');constraints.push({field:'pattern-continuity',kind:/必须|一定/.test(text)?'hard':'preference',value:0});}
  const cap=text.match(/(?:不超过|最多|上限)\s*(\d+)\s*(?:块|片|砖)/);
  if(cap) constraints.push({field:'material-count',kind:'hard',value:Number(cap[1])});
  if(/不增加太多|不要增加太多|适量|一些|一点/.test(text))return {question:'请给出可接受的原砖数量上限，或说明只作为节省材料的偏好。'};
  if(/规格不变|保持.*规格|锁定材料|不改.*规格/.test(text)||context.locks?.material)
    constraints.push({field:'material-spec',kind:'hard',value:context.tile.id});
  if(context.locks?.direction!==undefined)constraints.push({field:'direction',kind:'hard',value:context.locks.direction});
  if(context.locks?.layout)constraints.push({field:'grid-position',kind:'hard',value:JSON.stringify(context.layout.offsetMm)});
  const explicit=text.match(/(?:方向|沿|铺)\s*(0|90|180|270)\s*[°度]/);
  if(explicit)constraints.push({field:'direction',kind:/尽量|最好/.test(text)?'preference':'hard',value:Number(explicit[1])});
  if(!objectives.length && !cap && !explicit && !/优化|推荐|铺贴|铺砖|保持.*规格|规格不变|锁定材料|不改.*规格/.test(text))return {question:'目前使用确定性意图模拟，请描述节省材料、整砖、对齐、花纹方向或明确约束。'};
  const hardDirections=constraints.filter(c=>c.kind==='hard'&&c.field==='direction').map(c=>c.value);
  if(new Set(hardDirections.map(v=>finite(v)?angle(v):v)).size>1)return {question:'指定方向与已锁定方向冲突，请明确选择，系统不会自动放宽锁定。'};
  return {intent:{text,strategy,scopeId:local?ref!:context.zoneId,constraints,objectives:[...new Set(objectives)]}};
}

export function requestsDoorway(text: string): boolean {
  return /门口|门洞|门槛|门内|门前|门边|入口|入户|进门|每个门|所有门/.test(text);
}

const wholeTileWording = /整砖|(?:完整|整)(?:的|一块|块|张|片|的整块)*\s*(?:瓷砖|地砖|砖)|不(?:用|需(?:要)?)?(?:切割|裁切|切砖|切开)/;
function chosenDirectionLock(text: string, context: CopilotContext): number | undefined {
  if (context.locks?.direction !== undefined) return context.locks.direction;
  const keepsDirection = /(?:保持|锁定|沿用)(?:目前|现在|当前|原来|原有)?(?:的)?(?:铺贴)?(?:方向|角度)|(?:别|不要|不)(?:改|变|调整)(?:动|变|整)?(?:现在|当前|原来)?(?:的)?(?:铺贴)?(?:方向|角度)/.test(text);
  const removesLock = /(?:不用|不必|无需)(?:保持|锁定)(?:目前|当前)?(?:铺贴)?(?:方向|角度)/.test(text);
  return keepsDirection && !removesLock ? context.layout.angleDegrees : undefined;
}

function modelIntent(value: unknown, text: string, context: CopilotContext): { intent?: CopilotIntent; question?: string } {
  const decision = validateModelDecision(value);
  if (!decision) throw Error('模型返回的建议格式无效，请重试。');
  if (decision.status === 'clarification') return { question: modelClarification(decision.reason) };
  if (!context.zoneId) return { question: '请先选择铺贴区域。' };
  if (context.locks?.layout) return { question: '当前起铺点已锁定，请先在铺设设置中确认能否调整。' };
  const locks = context.confirmedConstraints ?? [];
  const direction = chosenDirectionLock(text, context);
  const proposed = decision.angleDegrees;
  if (direction !== undefined && proposed !== null && angle(direction) !== angle(proposed)) {
    return { question: '建议角度与已锁定方向冲突。请在计算条件中确认方向后再试。' };
  }
  const constraints: CopilotConstraint[] = [...locks, { field: 'material-spec', kind: 'hard', value: context.tile.id }];
  const selectedDirection = direction ?? proposed;
  if (selectedDirection !== null) constraints.push({ field: 'direction', kind: 'hard', value: angle(selectedDirection) });
  const doorway = requestsDoorway(text) ? context.doorwayCount : undefined;
  if (doorway) constraints.push({ field: 'doorway-full-tile', kind: 'preference', value: doorway });
  if (decision.maxStockCount !== null) constraints.push({ field: 'material-count', kind: 'hard', value: decision.maxStockCount });
  if (decision.minFullTileCoverage !== null && (!doorway || /覆盖率|百分之|[%％]/.test(text))) {
    constraints.push({ field: 'full-tile', kind: 'hard', value: decision.minFullTileCoverage });
  }
  if (decision.minEdgeWidthMm !== null) constraints.push({ field: 'edge', kind: 'hard', value: decision.minEdgeWidthMm });
  const directions = constraints.filter(c => c.field === 'direction' && c.kind === 'hard');
  if (new Set(directions.map(c => finite(c.value) ? angle(c.value) : c.value)).size > 1) {
    return { question: '指定方向与已确认的方向冲突。请确认应采用哪个方向。' };
  }
  const objectives = doorway ? ['doorway-full-tile', ...decision.goals.filter(goal => goal !== 'full-tile')] : decision.goals;
  return { intent: { text, strategy: decision.strategy, scopeId: context.zoneId, constraints, objectives } };
}
/** Bridge the copilot draft into the existing shared intent model; solver locks remain explicit references. */
export function toDesignIntent(draft:CopilotIntent,context:CopilotContext):{intent:DesignIntent;solverConstraints:readonly CopilotConstraint[]}{
  const maps:Record<CopilotConstraint['field'],{id:string;unit:string;direction:'min'|'max'}>={
    direction:{id:'layout-direction-deg',unit:'deg',direction:'min'},
    'material-count':{id:'material-original-count',unit:'count',direction:'min'},
    'material-spec':{id:'material-spec-locked',unit:'boolean',direction:'min'},
    'grid-position':{id:'layout-offset-locked',unit:'boolean',direction:'min'},
    symmetry:{id:'joint-mirror-deviation',unit:'mm',direction:'min'},
    'full-tile':{id:'focus-full-tile-coverage',unit:'ratio',direction:'max'},
    edge:{id:'min-cut-envelope-width',unit:'mm',direction:'max'},
    alignment:{id:'reference-joint-distance',unit:'mm',direction:'min'},
    'pattern-direction':{id:'pattern-direction-deviation',unit:'deg',direction:'min'},
    'pattern-continuity':{id:'pattern-confirmed-relation-mismatch',unit:'count',direction:'min'},
    'doorway-full-tile':{id:'doorway-full-tile',unit:'count',direction:'max'},
  };
  const scope:DesignScope={kind:draft.scopeId===context.zoneId?'zone':'local',id:draft.scopeId};
  return {intent:{id:'copilot:'+context.designRevision,scope,
    referenceIds:[...new Set(draft.constraints.flatMap(c=>c.refId?[c.refId]:[]))],
    objectives:draft.objectives.flatMap(field=>{const m=maps[field as CopilotConstraint['field']];return m?[{metricId:m.id,direction:m.direction}]:[];}),
    constraints:draft.constraints.flatMap(c=>{
      if(!finite(c.value)||['direction','pattern-direction'].includes(c.field))return [];
      const m=maps[c.field];
      return [{kind:c.kind,metricId:m.id,unit:m.unit,relation:m.direction==='max'?'at-least' as const:'at-most' as const,value:c.value}];
    })},solverConstraints:clone(draft.constraints)};
}
function satisfied(candidate:CopilotCandidate,intent:CopilotIntent,context:CopilotContext):boolean {
  if(candidate.version.spaceRevision!==context.spaceRevision || candidate.version.designRevision!==context.designRevision)return false;
  const doorway = intent.constraints.find(constraint => constraint.field === 'doorway-full-tile');
  const count = candidate.metrics['doorway-full-tile'];
  if (doorway && (!finite(count) || !Number.isInteger(count) || count < 0 || !finite(doorway.value) || count > doorway.value)) return false;
  const p=candidate.parameters;
  return intent.constraints.filter(c=>c.kind==='hard').every(c=>{
    if(c.field==='material-spec')return p?.tileId===context.tile.id && p.widthMm===context.tile.widthMm && p.heightMm===context.tile.heightMm;
    if(c.field==='direction')return finite(p?.angleDegrees)&&finite(c.value)&&angle(p.angleDegrees)===angle(c.value);
    if(c.field==='grid-position')return !!p?.offsetMm&&JSON.stringify(p.offsetMm)===c.value&&finite(p.angleDegrees)&&angle(p.angleDegrees)===angle(context.layout.angleDegrees)&&p.jointMm===context.layout.jointMm;
    const value=candidate.metrics[c.field];
    if(!finite(value)||!finite(c.value))return false;
    if (c.field === 'doorway-full-tile') return c.value === context.doorwayCount && value === c.value;
    if(c.field==='material-count'&&(!Number.isSafeInteger(value)||value<0))return false;
    return c.field==='full-tile'||c.field==='edge'?value>=c.value:value<=c.value;
  });
}
function validOptimizeInput(value:unknown):boolean {
  if(!record(value)||!record(value.intent)||!record(value.budget))return false;
  const intent=value.intent,budget=value.budget;
  const fields=new Set(['direction','material-count','material-spec','grid-position','symmetry','full-tile','edge','alignment','pattern-direction','pattern-continuity','doorway-full-tile']);
  return typeof intent.text==='string'&&intent.text.length<=4000&&typeof intent.scopeId==='string'&&intent.scopeId.length>0
    && ['material','visual','balanced'].includes(intent.strategy as string)
    && Array.isArray(intent.constraints)&&intent.constraints.every(c=>record(c)&&fields.has(c.field as string)
      &&(c.kind==='hard'||c.kind==='preference')&&(c.value===undefined||finite(c.value)||typeof c.value==='string')
      &&(c.refId===undefined||typeof c.refId==='string'))
    &&Array.isArray(intent.objectives)&&intent.objectives.every(o=>typeof o==='string'&&fields.has(o))
    &&Number.isSafeInteger(budget.iteration)&&Number(budget.iteration)>=1&&Number(budget.iteration)<=5
    &&Number.isSafeInteger(budget.maxCandidates)&&Number(budget.maxCandidates)>=1&&Number(budget.maxCandidates)<=128;
}
const hostTimers=()=>globalThis as unknown as {setTimeout:(callback:()=>void,delay:number)=>unknown;clearTimeout:(id:unknown)=>void};
async function bounded<T>(work:Promise<T>,ms:number,signal?:CopilotSignal):Promise<T>{
  if(signal?.aborted)throw Error('cancelled');
  let timer:unknown;
  let abort:()=>void=()=>{};
  const stop=new Promise<never>((_,reject)=>{
    timer=hostTimers().setTimeout(()=>reject(Error('time-budget')),Math.max(0,ms));
    abort=()=>reject(Error('cancelled'));
    signal?.addEventListener?.('abort',abort,{once:true});
  });
  try{return await Promise.race([work,stop]);}
  finally{hostTimers().clearTimeout(timer);signal?.removeEventListener?.('abort',abort);}
}
export function createCopilotController(ports:CopilotPorts) {
  const proposals=new Map<string,{context:CopilotContext;intent:CopilotIntent;candidates:readonly CopilotCandidate[];previewed?:string}>();
  let serial=0;
  let activeCancel:(()=>void)|undefined;
  const registry=createToolRegistry();
  registry.register({name:'design.optimize',permission:'calculate',validateInput:validOptimizeInput,validateOutput:validCandidates,
    execute:async input=>{const v=input as {intent:CopilotIntent;budget:{iteration:number;maxCandidates:number};signal?:CopilotSignal};return ports.search(v.intent,v.budget,v.signal);}});
  registry.register({name:'design.apply-confirmed',permission:'apply',validateInput:input=>record(input)&&validCandidates([input.candidate])&&record(input.context),validateOutput:output=>output===null,
    execute:async input=>{const v=input as {candidate:CopilotCandidate;context:CopilotContext};await ports.apply(v.candidate,v.context);return null;}});
  return {
    tools:registry.list,
    async run(input:{text:string;maxIterations?:number;maxCandidates?:number;timeBudgetMs?:number;signal?:CopilotSignal;confirmDoorway?:boolean;onStage?:(stage:'interpret'|'solve')=>void}):Promise<CopilotRunResult>{
      activeCancel?.();
      const job=++serial;
      const listeners=new Set<()=>void>();
      activeCancel=()=>listeners.forEach(listener=>listener());
      const signal:CopilotSignal={get aborted(){return input.signal?.aborted===true||job!==serial;},
        addEventListener:(_,listener)=>{listeners.add(listener);input.signal?.addEventListener?.('abort',listener,{once:true});},
        removeEventListener:(_,listener)=>{listeners.delete(listener);input.signal?.removeEventListener?.('abort',listener);}};
      proposals.clear();
      const audit:CopilotAudit[]=[];
      const mode = ports.interpret ? 'deepseek' : 'deterministic-simulator';
      const finish=(state:CopilotRunResult['state'],extra:Partial<CopilotRunResult>={}):CopilotRunResult=>({mode,state,candidates:[],audit,...extra});
      let context:CopilotContext;
      try{context=clone(ports.getContext());}
      catch{return finish('failed',{question:'无法读取当前项目上下文。'});}
      if(!context.projectId||!context.spaceRevision||!context.designRevision||!context.tile||!context.layout||!finite(context.tile.widthMm)||!finite(context.tile.heightMm))
        return finish('failed',{question:'项目上下文不完整。'});
      const version=key(context);
      const iterations=input.maxIterations??2, maxCandidates=input.maxCandidates??16, time=input.timeBudgetMs??10000;
      if(!Number.isInteger(iterations)||iterations<1||iterations>5||!Number.isInteger(maxCandidates)||maxCandidates<1||maxCandidates>128||!finite(time)||time<=0||time>60000)
        return finish('failed',{question:'计算预算无效。'});
      const deadline=Date.now()+time;
      if (signal.aborted) return finish('cancelled');
      if (!context.zoneId) return finish('clarification', { question: '请先选择铺贴区域。' });
      if (!input.text.trim() || input.text.length > (ports.interpret ? 1800 : 4000))
        return finish('clarification', { question: '请简要描述当前铺贴区的设计目标。' });
      audit.push({tool:'design.read-context',iteration:0,state:'completed',sourceVersion:version});
      let parsed: ReturnType<typeof parseCopilotIntent>;
      if (ports.interpret) {
        if (/\bsk-[a-zA-Z0-9_-]{16,}/i.test(input.text)) return finish('clarification', { question: '请移除输入中的密钥后再发送。' });
        if (requestsDoorway(input.text)) {
          if (/(?:不要|不用|禁止|不铺|不希望|不想).{0,12}(?:整砖|整块砖)|门槛本体|整(?:个|条|幅)门(?:洞|口|槛)/.test(input.text)) {
            return finish('clarification', { question: '目前支持核验各门洞房间侧的入口中心整砖。请重新描述这次要计算的范围。' });
          }
          if (!context.doorwayCount) {
            return finish('clarification', { question: '当前房间没有可定位的门洞。请先在空间建模中添加门洞。' });
          }
          if (!wholeTileWording.test(input.text) && !input.confirmDoorway) {
            return finish('clarification', { confirmDoorway: true, question: '需要让所有门洞的入口中心落在一块整砖上吗？确认后就会开始计算。' });
          }
        }
        audit.push({tool:'design.interpret-intent',iteration:0,state:'started',sourceVersion:version});
        try {
          input.onStage?.('interpret');
          const lockedDirection = chosenDirectionLock(input.text, context);
          const confirmedText = input.confirmDoorway ? input.text + '\n已确认按全部门洞内侧入口中心整砖计算。' : input.text;
          const value = await bounded(ports.interpret(confirmedText, lockedDirection === undefined ? null : angle(lockedDirection), signal), deadline-Date.now(), signal);
          if (signal.aborted || key(ports.getContext()) !== version) {
            return finish('cancelled', { question: '设计条件已变化，请重新发送。' });
          }
          parsed = modelIntent(value, input.text, context);
          audit.push({tool:'design.interpret-intent',iteration:0,state:'completed',sourceVersion:version});
        } catch (error) {
          const message = error instanceof Error ? error.message : '无法连接设计助手。';
          audit.push({tool:'design.interpret-intent',iteration:0,state:'rejected',sourceVersion:version,message});
          return signal.aborted ? finish('cancelled') : finish('failed', {question: message});
        }
      } else {
        parsed = parseCopilotIntent(input.text,context);
      }
      if(!parsed.intent)return finish('clarification',{question:parsed.question});
      const intent=parsed.intent;
      input.onStage?.('solve');
      const results=new Map<string,CopilotCandidate>();
      let previousIds='';
      try {
        for(let iteration=1;iteration<=iterations;iteration++){
          if(input.signal?.aborted||job!==serial)throw Error('cancelled');
          if(key(ports.getContext())!==version)throw Error('stale-version');
          if(Date.now()>=deadline)throw Error('time-budget');
          audit.push({tool:'design.optimize',iteration,state:'started',sourceVersion:version});
          const response=await bounded(registry.invoke('design.optimize',{intent:clone(intent),budget:{iteration,maxCandidates},signal},new Set(['calculate'])),deadline-Date.now(),signal);
          if(key(ports.getContext())!==version||job!==serial)throw Error('stale-version');
          const candidates=response as readonly CopilotCandidate[];
          if(candidates.length>maxCandidates)throw Error('candidate-budget');
          const usable=candidates.filter(c=>satisfied(c,intent,context));
          audit.push({tool:'design.optimize',iteration,state:'completed',sourceVersion:version,candidateIds:usable.map(c=>c.id),message:usable.length<candidates.length?'已排除过期或无法证明满足硬约束的候选。':undefined});
          usable.forEach(c=>results.set(c.id,clone(c)));
          const ids=JSON.stringify(usable.map(c=>c.id));
          if(ids===previousIds)break;
          previousIds=ids;
        }
        if(results.size===0)return finish('failed',{intent,question:'真实工具没有返回可证明满足约束的方案；请补充参考或调整明确条件。'});
        const proposalId='proposal-'+job;
        const candidates=[...results.values()];
        if (!ports.rankedSearch && intent.objectives.includes('doorway-full-tile')) {
          candidates.sort((left, right) => (right.metrics['doorway-full-tile'] ?? 0) - (left.metrics['doorway-full-tile'] ?? 0));
        }
        candidates.splice(maxCandidates);
        proposals.set(proposalId,{context,intent,candidates});
        return finish('ready',{intent,proposalId,candidates});
      }catch(error){
        const message=error instanceof Error?error.message:'tool-failed';
        audit.push({tool:'design.optimize',iteration:0,state:'rejected',sourceVersion:version,message});
        if (message === 'time-budget') return finish('cancelled', { intent, question: '本次求解超时，请重试或缩小铺贴范围。' });
        if (message === 'stale-version' || message === 'cancelled') return finish('cancelled', { intent, question: '本次计算已取消或条件已变化，请重新发送。' });
        return finish('failed',{intent,question:message});
      }
    },
    cancel(){serial++;activeCancel?.();proposals.clear();},
    preview(proposalId: string, candidateId: string): boolean {
      const proposal = proposals.get(proposalId);
      const candidate = proposal?.candidates.find(item => item.id === candidateId);
      if (!proposal || !candidate || key(ports.getContext()) !== key(proposal.context)
        || !satisfied(candidate, proposal.intent, proposal.context)) return false;
      proposal.previewed = candidateId;
      return true;
    },
    async confirm(input:{proposalId:string;candidateId:string;confirmed:boolean}):Promise<{ok:boolean;message:string}>{
      if(input.confirmed!==true)return {ok:false,message:'必须由用户明确确认应用。'};
      const proposal=proposals.get(input.proposalId);
      const candidate=proposal?.candidates.find(c=>c.id===input.candidateId);
      if(!proposal||!candidate)return {ok:false,message:'候选不存在或已失效。'};
      if(key(ports.getContext())!==key(proposal.context)||!satisfied(candidate,proposal.intent,proposal.context))return {ok:false,message:'设计版本或锁定条件已变化，请重新计算。'};
      if (ports.requirePreview && proposal.previewed !== candidate.id) return {ok:false,message:'请先在画布预览该候选，再确认应用。'};
      proposals.delete(input.proposalId); // Consume before command execution, never apply twice.
      try {await registry.invoke('design.apply-confirmed',{candidate:clone(candidate),context:clone(proposal.context)},new Set(['apply']));return {ok:true,message:'已通过应用命令接口应用，可使用撤销。'};}
      catch{return {ok:false,message:'应用命令失败，请检查当前项目。'};}
    },
  };
}
