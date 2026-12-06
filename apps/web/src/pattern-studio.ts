import { createStudioAdapter,studioPolicy } from '@tessora/geometry-adapter';
import { createMaterialCalculator,patternDirectionInMaterial } from '@tessora/geometry';
import type { GeometryAdapter } from '@tessora/geometry-adapter';
import { evaluatePattern,selectDesignCandidates } from '@tessora/design';
import type { PatternAdjacency,PatternRule } from '@tessora/design';
import type { FloorPlan,LayoutParameters,Polygon,TileSpec,TilingZone,PatternEdge } from '@tessora/contracts';
import { hasDoorwayFullTiles, runZoneStudio } from './studio-engine';
import type { StudioResult } from './studio-engine';
import { materialPatternContext,selectedSurfaces,surfaceRevision } from './tile-surfaces';
import type { SurfaceMetadata } from './tile-surfaces';
import type { PatternSearchInput } from './pattern-model';

let adapterPromise:ReturnType<typeof createStudioAdapter>|undefined;
function bounds(shape:Polygon){const xs=shape.outer.map(p=>p[0]),ys=shape.outer.map(p=>p[1]);return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)] as const;}
/** Neighbor evidence uses installed faces at actual opposing tile boundaries, not just grid labels. */
export function actualPatternAdjacency(layout:StudioResult):readonly PatternAdjacency[]{
 if(Math.abs(layout.layout.angleDegrees%90)>1e-8)return []; // Oblique seams require image samples along actual transformed edges.
 const boxes=layout.tiles.filter(tile=>tile.components.length===1&&!tile.components[0].shape.holes.length&&tile.components[0].shape.outer.length===tile.nominal.outer.length&&tile.nominal.outer.every(p=>tile.components[0].shape.outer.some(q=>Math.hypot(p[0]-q[0],p[1]-q[1])<.001))).map(tile=>({tile,box:bounds(tile.nominal),pieces:tile.components.map(piece=>bounds(piece.shape))}));
 const links:PatternAdjacency[]=[];const gap=layout.layout.jointMm,eps=.001;
 for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){
  const a=boxes[i],b=boxes[j];
  const relate=(first:typeof a,second:typeof b,horizontal:boolean)=>{
   const [l1,b1,r1,t1]=first.box,[l2,b2,r2,t2]=second.box;
   if(horizontal?Math.abs(l2-r1-gap)>eps:Math.abs(b2-t1-gap)>eps)return;
   // Partial seams in staggered rows cannot use full-edge image samples as continuity evidence.
   if(horizontal ? Math.abs(b1-b2)>eps||Math.abs(t1-t2)>eps : Math.abs(l1-l2)>eps||Math.abs(r1-r2)>eps)return;
   const touches=first.pieces.some(x=>second.pieces.some(y=>horizontal
    ? Math.abs(x[2]-r1)<=eps&&Math.abs(y[0]-l2)<=eps&&Math.min(x[3],y[3])-Math.max(x[1],y[1])>eps
    : Math.abs(x[3]-t1)<=eps&&Math.abs(y[1]-b2)<=eps&&Math.min(x[2],y[2])-Math.max(x[0],y[0])>eps));
   if(touches)links.push({firstTileId:first.tile.id,secondTileId:second.tile.id,firstEdge:(horizontal?'right':'top') as PatternEdge,secondEdge:(horizontal?'left':'bottom') as PatternEdge});
   void l1;void b1;void r2;void t2;
  };
  relate(a,b,true);relate(b,a,true);relate(a,b,false);relate(b,a,false);
 }
 return links;
}
export async function rankPatternLayouts(layouts:readonly StudioResult[],options:PatternSearchInput,adapter:GeometryAdapter):Promise<{current:StudioResult;candidates:readonly StudioResult[]}>{
 if(!layouts.length)throw Error('没有真实铺贴候选。');
 if(!Number.isFinite(options.kerfMm)||options.kerfMm<0)throw Error('材料切缝无效。');
 const variants:{id:string;value:StudioResult;hardConstraintsSatisfied:boolean;metrics:Record<string,number|null>}[]=[];
 for(const layout of layouts.slice(0,options.maxLayouts??12)){
  const faces=selectedSurfaces(options.faces,layout.tile,layout.zoneId).filter(face=>face.features);
  const oversized = layout.tiles.length > 600;
  const materialRequired = options.strategy !== 'visual' || options.limits?.maxStockCount !== undefined;
  if(oversized && (faces.length || materialRequired)) {
   throw Error('当前区域超过 600 个砖位。材料或砖面联合优化请缩小区域；无已确认砖面时可选美观优先比较排布。');
  }
  const adjacency=faces.length?actualPatternAdjacency(layout):[];
  for(let phase=0;phase<Math.max(1,Math.min(faces.length,4));phase++){
   const assignment=faces.length?layout.tiles.map((tile,index)=>({tileInstanceId:tile.id,faceId:faces[(index+phase)%faces.length]?.id??''})):[];
   const rules:PatternRule[]=faces.filter(face=>face.confirmed?.rotationRestricted===true).map(face=>({source:'user-confirmed',confirmed:true,kind:'hard',faceId:face.id,allowedRotations:face.confirmed!.allowedRotations}));
   const features=faces.map(face=>face.features!);
   const evaluation=faces.length?evaluatePattern({faces:features,assignments:assignment.map(item=>({tileId:item.tileInstanceId,faceId:item.faceId,rotationDeg:layout.layout.angleDegrees})),adjacency,rules,
    referenceDirectionDeg:options.referenceDirectionDeg,materialDirections:Object.fromEntries(faces.map(face=>[face.id,face.confirmed?.primaryDirectionDegrees??patternDirectionInMaterial(face.features!,layout.tile)]))}):{feasible:true,violations:[],metrics:[]};
   if(!evaluation.feasible)continue;
   const values:Record<string,number|null>={};
   for(const metric of layout.evaluations)values[metric.metricId]=metric.value.state==='measured'?metric.value.value:null;
   values['visual-integrity']=values['focus-full-tile-coverage']??null;values['edge-width']=values['min-cut-envelope-width']??null;
   for(const metric of evaluation.metrics)values[metric.id]=metric.value.state==='measured'?metric.value.value:null;
   const project:SurfaceMetadata={faces,enabled:true};
   let material;
   if(!oversized){
    try{material=createMaterialCalculator(adapter,studioPolicy).calculate({tile:layout.tile,tiles:layout.tiles,kerfMm:options.kerfMm,allowRotation:options.allowMaterialRotation,pattern:materialPatternContext(project,layout.tile,layout.tiles,assignment,layout.zoneId)});}
    catch{if(materialRequired)continue;}
    if(material){values['material-count']=material.stockCount;values['material-waste']=material.kerfAreaMm2;values['material-offcut-area']=material.remainingAreaMm2;}
   }
   const { maxStockCount, minFullTileCoverage, minEdgeWidthMm } = options.limits ?? {};
   const matches = (value: number | null, threshold: number | undefined, minimum: boolean) =>
    threshold === undefined || (Number.isFinite(value) && value !== null && (minimum ? value >= threshold : value <= threshold));
   if (!matches(values['material-count'], maxStockCount, false)
    || !matches(values['visual-integrity'], minFullTileCoverage, true)
    || !matches(values['edge-width'], minEdgeWidthMm, true)) continue;
   const revision=surfaceRevision(project);const id=JSON.stringify([layout.id,revision,phase,options.strategy,options.referenceDirectionDeg]);
   const value:StudioResult={...layout,id,pattern:{materialOptions:{kerfMm:options.kerfMm,allowRotation:options.allowMaterialRotation},surfaceRevision:revision,strategy:options.strategy,assignments:assignment,metrics:evaluation.metrics,values,material,unavailableObjectives:[]}};
   variants.push({id,value,hardConstraintsSatisfied:true,metrics:values});
  }
 }
 const compared=selectDesignCandidates({candidates:variants,strategy:options.strategy,
  patternActive:selectedSurfaces(options.faces,layouts[0].tile,layouts[0].zoneId).length>0});
 if(!compared.frontier.length)throw Error('在本次搜索范围内没有找到满足已确认条件的候选。请检查砖面方向、材料条件及数值限制。');
 const choices = [...compared.frontier];
 if (options.includeAlternatives) {
  const byLayout = new Map<string, typeof choices[number]>();
  for (const candidate of [...choices, ...variants]) {
   const key = JSON.stringify(candidate.value.layout);
   if (!byLayout.has(key)) byLayout.set(key, candidate);
  }
  choices.splice(0, choices.length, ...byLayout.values());
 }
 const candidates=choices.slice(0,8).map(candidate=>({...candidate.value,pattern:{...candidate.value.pattern!,unavailableObjectives:compared.unavailableObjectives}}));
 return {current:candidates[0],candidates};
}
export async function recommendStudio(plan:FloorPlan,zone:TilingZone,tile:TileSpec,layout:LayoutParameters,focus:Polygon|undefined,options:PatternSearchInput){
 const allowed=options.allowedDirections??[layout.angleDegrees,0,90,180,270];
 const directions=[...new Set(allowed.map(value=>((value%360)+360)%360))];
 if(!directions.length||directions.some(value=>!Number.isFinite(value)))throw Error('请填写有限的铺贴角度。');
 const layouts:StudioResult[]=[];
 for(const angleDegrees of directions){
  const computed=await runZoneStudio(plan,zone,tile,{...layout,angleDegrees},true,focus,options.doorways,options.includeAlternatives);
  const unique=[...new Map([computed.current,...computed.candidates].map(candidate=>[JSON.stringify(candidate.layout),candidate])).values()];
  const required = options.doorways?.length ?? 0;
  const eligible = required ? unique.filter(candidate => hasDoorwayFullTiles(candidate, required)) : unique;
  layouts.push(...eligible.slice(0,Math.max(1,Math.floor((options.maxLayouts??12)/directions.length))));
 }
 if (options.doorways?.length && !layouts.length) throw Error('本次搜索没有找到同时满足所有门洞整砖要求的方案。请检查铺设范围、瓷砖规格和锁定方向。');
 const adapter=await(adapterPromise??=createStudioAdapter(async url=>{const response=await fetch(url);if(!response.ok)throw Error('材料几何内核加载失败。');return response.arrayBuffer();}).catch(error=>{adapterPromise=undefined;throw error;}));
 return rankPatternLayouts(layouts,options,adapter);
}
