import type { MetricValue } from '@tessora/contracts';

export type PatternEdge='top'|'right'|'bottom'|'left';
export interface PatternFaceInput {
  readonly faceId:string;
  readonly analysisVersion:string;
  readonly dominantDirectionDeg:number|null;
  readonly directionStrength:number;
  readonly confidence:number;
  readonly source:'image-inferred';
  readonly edgeSamples:Readonly<Record<PatternEdge,readonly (readonly [number,number,number])[]>>;
}
export interface PatternAssignment {
  readonly tileId:string;
  readonly faceId:string;
  readonly rotationDeg:number;
}
export interface PatternAdjacency {
  readonly firstTileId:string;
  readonly secondTileId:string;
  readonly firstEdge:PatternEdge;
  readonly secondEdge:PatternEdge;
}
export interface PatternRule {
  readonly source:'user-confirmed'|'manufacturer'|'image-inferred';
  readonly confirmed:boolean;
  readonly kind:'hard'|'preference';
  readonly faceId?:string;
  readonly allowedRotations?:readonly number[];
  readonly requiredDirectionDeg?:number;
  readonly directionToleranceDeg?:number;
  readonly allowedNeighbors?:readonly {readonly firstFaceId:string;readonly secondFaceId:string;readonly firstEdge:PatternEdge;readonly secondEdge:PatternEdge}[];
}
export interface PatternMetric {readonly id:string;readonly unit:string;readonly value:MetricValue;readonly evidence:readonly string[]}
export interface PatternEvaluation {readonly feasible:boolean;readonly violations:readonly string[];readonly metrics:readonly PatternMetric[]}
const turn=(v:number)=>((v%360)+360)%360;
const deviation=(a:number,b:number)=>{const d=Math.abs((a-b)%180);return Math.min(d,180-d);};
function rotatedSamples(face:PatternFaceInput,rotation:number,edge:PatternEdge){
  const order:PatternEdge[]=['top','right','bottom','left'];
  const i=order.indexOf(edge),r=turn(rotation);
  const maps:Record<number,readonly [PatternEdge,boolean][]>= {
    0:[['top',false],['right',false],['bottom',false],['left',false]],
    90:[['right',false],['bottom',true],['left',false],['top',true]],
    180:[['bottom',true],['left',true],['top',true],['right',true]],
    270:[['left',true],['top',false],['right',true],['bottom',false]],
  };
  const [source,reverse]=maps[r][i];
  return reverse?[...face.edgeSamples[source]].reverse():face.edgeSamples[source];
}
/** Color-edge difference is an image descriptor, never proof of manufacturer continuity. */
export function evaluatePattern(input:{readonly faces:readonly PatternFaceInput[];readonly assignments:readonly PatternAssignment[];readonly adjacency:readonly PatternAdjacency[];readonly rules?:readonly PatternRule[];readonly referenceDirectionDeg?:number;readonly materialDirections?:Readonly<Record<string,number|null>>}):PatternEvaluation {
  const violations:string[]=[],faces=new Map(input.faces.map(f=>[f.faceId,f])), assignments=new Map(input.assignments.map(a=>[a.tileId,a]));
  const missing=(reason:string):MetricValue=>({state:'missing',reason});
  const measured=(value:number):MetricValue=>({state:'measured',value});
  if(faces.size!==input.faces.length||assignments.size!==input.assignments.length)violations.push('duplicate-face-or-assignment');
  for(const face of input.faces){
    if(!face.faceId||!face.analysisVersion||!Number.isFinite(face.directionStrength)||face.directionStrength<0||face.directionStrength>1
      ||!Number.isFinite(face.confidence)||face.confidence<0||face.confidence>1
      ||(face.dominantDirectionDeg!==null&&!Number.isFinite(face.dominantDirectionDeg))
      ||!Object.values(face.edgeSamples).every(samples=>samples.length>0&&samples.every(rgb=>rgb.length===3&&rgb.every(v=>Number.isFinite(v)&&v>=0&&v<=255))))violations.push('invalid-image-features');
  }
  for(const assignment of input.assignments)if(!faces.has(assignment.faceId)||!Number.isFinite(assignment.rotationDeg)||assignment.rotationDeg%90!==0)violations.push('invalid-face-or-rotation');
  for(const rule of input.rules??[]){
    if(rule.kind==='hard'&&(!rule.confirmed||rule.source==='image-inferred')){violations.push('unconfirmed-hard-pattern-rule');continue;}
    if(rule.kind!=='hard')continue;
    for(const assignment of input.assignments.filter(a=>!rule.faceId||a.faceId===rule.faceId)){
      if(rule.allowedRotations&&!rule.allowedRotations.some(r=>Number.isFinite(r)&&turn(r)===turn(assignment.rotationDeg)))violations.push('forbidden-pattern-rotation:'+assignment.tileId);
      if(rule.requiredDirectionDeg!==undefined){
        const direction=input.materialDirections?.[assignment.faceId];
        if(direction===null||direction===undefined||!Number.isFinite(rule.requiredDirectionDeg)||!Number.isFinite(rule.directionToleranceDeg)||rule.directionToleranceDeg!<0
          ||deviation(direction+assignment.rotationDeg,rule.requiredDirectionDeg)>rule.directionToleranceDeg!)violations.push('unproven-hard-direction:'+assignment.tileId);
      }
    }
  }
  if(violations.length)return {feasible:false,violations,metrics:[{id:'pattern-validity',unit:'count',value:{state:'invalid',reason:violations.join(',')},evidence:[]}]};
  const evidence=input.assignments.map(a=>a.tileId+':'+a.faceId+':'+faces.get(a.faceId)!.analysisVersion);
  const angles=input.assignments.flatMap(a=>{const face=faces.get(a.faceId)!,direction=input.materialDirections?.[a.faceId];return direction===null||direction===undefined||face.directionStrength===0?[]:[direction+a.rotationDeg];});
  let direction:MetricValue;
  if(angles.length===0)direction={state:'not-applicable',reason:'No directional image evidence; uniform textures remain neutral.'};
  else if(input.referenceDirectionDeg!==undefined && Number.isFinite(input.referenceDirectionDeg))direction=measured(angles.reduce((n,a)=>n+deviation(a,input.referenceDirectionDeg!),0)/angles.length);
  else if(angles.length>1){let sum=0,n=0;for(let i=0;i<angles.length;i++)for(let j=i+1;j<angles.length;j++){sum+=deviation(angles[i],angles[j]);n++;}direction=measured(sum/n);}
  else direction=missing('A confirmed reference direction or a second assigned directional face is required.');
  let edgeSum=0,edges=0,repeats=0,relationCount=0,relationMiss=0;
  for(const link of input.adjacency){
    const a=assignments.get(link.firstTileId),b=assignments.get(link.secondTileId);
    if(!a||!b)return {feasible:false,violations:['unknown-neighbor'],metrics:[]};
    const x=rotatedSamples(faces.get(a.faceId)!,a.rotationDeg,link.firstEdge),y=rotatedSamples(faces.get(b.faceId)!,b.rotationDeg,link.secondEdge);
    if(x.length===y.length){edgeSum+=x.reduce((sum,rgb,i)=>sum+rgb.reduce((s,v,c)=>s+Math.abs(v-y[i][c]),0),0)/(x.length*3*255);edges++;}
    if(a.faceId===b.faceId)repeats++;
    for(const rule of input.rules??[]){
      if(!rule.confirmed||rule.source==='image-inferred'||!rule.allowedNeighbors)continue;
      relationCount++;
      const match=rule.allowedNeighbors.some(n=>n.firstFaceId===a.faceId&&n.secondFaceId===b.faceId&&n.firstEdge===link.firstEdge&&n.secondEdge===link.secondEdge);
      if(!match){relationMiss++;if(rule.kind==='hard')violations.push('forbidden-numbered-neighbor:'+a.tileId+':'+b.tileId);}
    }
  }
  return {feasible:violations.length===0,violations,metrics:[
    {id:'pattern-direction-deviation',unit:'deg',value:direction,evidence},
    {id:'pattern-edge-color-difference',unit:'ratio',value:edges?measured(edgeSum/edges):missing('Comparable real neighbor edge samples are required.'),evidence},
    {id:'pattern-adjacent-repeat-ratio',unit:'ratio',value:input.adjacency.length?measured(repeats/input.adjacency.length):missing('Actual tile adjacency is required.'),evidence},
    {id:'pattern-confirmed-relation-mismatch',unit:'count',value:relationCount?measured(relationMiss):missing('No confirmed manufacturer/user continuity relation; image inference cannot certify continuity.'),evidence},
  ]};
}

export type DesignStrategy='material'|'visual'|'balanced';
export interface ComparableDesignCandidate<T> {readonly id:string;readonly value:T;readonly hardConstraintsSatisfied:boolean;readonly metrics:Readonly<Record<string,number|null>>}
const objectives:Record<DesignStrategy,readonly {id:string;direction:'min'|'max'}[]>={
  material:[{id:'material-count',direction:'min'},{id:'material-waste',direction:'min'}],
  visual:[{id:'visual-integrity',direction:'max'},{id:'edge-width',direction:'max'},{id:'pattern-direction-deviation',direction:'min'},{id:'pattern-edge-color-difference',direction:'min'}],
  balanced:[{id:'material-count',direction:'min'},{id:'material-waste',direction:'min'},{id:'visual-integrity',direction:'max'},{id:'edge-width',direction:'max'},{id:'pattern-direction-deviation',direction:'min'},{id:'pattern-edge-color-difference',direction:'min'}],
};
/** Compare actual candidate measurements, no weighted score and no fabricated distinct strategies. */
export function selectDesignCandidates<T>(input:{readonly candidates:readonly ComparableDesignCandidate<T>[];readonly strategy:DesignStrategy;readonly patternActive?:boolean}){
  let candidates=input.candidates.filter(c=>c.hardConstraintsSatisfied);
  if(input.strategy!=='visual')candidates=candidates.filter(c=>Number.isFinite(c.metrics['material-count'])&&typeof c.metrics['material-count']==='number'&&typeof c.metrics['material-waste']==='number'&&Number.isFinite(c.metrics['material-waste']));
  const requested=objectives[input.strategy].filter(o=>input.patternActive||!o.id.startsWith('pattern-'));
  const active=requested.filter(o=>candidates.length>0&&candidates.every(c=>typeof c.metrics[o.id]==='number'&&Number.isFinite(c.metrics[o.id])));
  const inactive=requested.filter(o=>!active.includes(o)).map(o=>o.id);
  const score=(c:ComparableDesignCandidate<T>,o:typeof active[number])=>(c.metrics[o.id] as number)*(o.direction==='max'?-1:1);
  const frontier=candidates.filter(a=>!candidates.some(b=>active.length>0&&active.every(o=>score(b,o)<=score(a,o))&&active.some(o=>score(b,o)<score(a,o))));
  return {frontier,activeObjectives:active.map(o=>o.id),unavailableObjectives:inactive};
}
