import type { PatternLayoutView } from './pattern-model';
import { createStudioAdapter, studioPolicy } from '@tessora/geometry-adapter';
import { createStraightCoverageEngine } from '@tessora/geometry';
import { clipOverlappingRooms, createSpatialEngine, deriveRoomBoundary, pointInPolygon } from '@tessora/spatial';
import type { DoorwayFloorTarget } from '@tessora/spatial';
import { doorwaySeedOffsets, evaluateLayout, evaluateGridContinuity, metricIds, searchZone, surfaceArea } from '@tessora/design';
import type { EvaluationContext } from '@tessora/design';
import type {
  DesignSnapshot, EffectiveTilingDomain, EngineResult, EvaluationResult, FloorPlan, GeometryInput,
  LayoutParameters, LayoutResult, Polygon, Point, TileInstance, TileSpec, TilingZone,
} from '@tessora/contracts';

export interface StudioResult {
  readonly modeEvidence?: {readonly mode:TilingZone['mode'];readonly sharedGrid:boolean;readonly roomOffsets:readonly {readonly roomId:string;readonly offsetMm:Point}[];readonly thresholdOwners:readonly {readonly openingId:string;readonly roomId:string}[];readonly phaseDifferences:readonly EvaluationResult[]};
  readonly pattern?:PatternLayoutView;
  readonly tile: TileSpec;
  readonly id: string;
  readonly zoneId: string;
  readonly layout: LayoutParameters;
  readonly domain: EffectiveTilingDomain;
  readonly tiles: readonly TileInstance[];
  readonly areaMm2: number;
  readonly evaluations: readonly EvaluationResult[];
}

let adapterPromise: ReturnType<typeof createStudioAdapter> | undefined;

function requireResult<T>(result: EngineResult<T>): T {
  if (!result.ok) throw new Error(result.issues.map(issue => issue.message).join(' / '));
  return result.value;
}

function present(
  result: LayoutResult,
  evaluations: readonly EvaluationResult[],
  id = result.id,
): StudioResult {
  return {
    tile: result.input.tile,
    id,
    zoneId: result.input.domain.zoneId,
    layout: result.input.layout,
    domain: result.input.domain,
    tiles: result.tiles,
    areaMm2: result.installedAreaMm2,
    evaluations,
  };
}

async function studioAdapter() {
  return await (adapterPromise ??= createStudioAdapter(async url => {
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.arrayBuffer();
  }).catch(error => {
    adapterPromise = undefined;
    throw error;
  }));
}

export async function findTilingRoomIds(plan: FloorPlan, boundary: Polygon): Promise<string[]> {
  const adapter = await studioAdapter();
  return plan.rooms.filter(room => surfaceArea(requireResult(adapter.boolean({
    policyId: studioPolicy, operation: 'intersection', subject: [room.boundary, ...plan.connections.filter(conn => conn.rooms.includes(room.id)).map(conn => conn.threshold)], clip: [boundary],
  }))) > 0.1).map(room => room.id);
}

export async function resolvePlanRoomConflicts(
  plan: FloorPlan,
  revision: string,
  makeId: () => string,
  priorityRoomId?: string,
) {
  const adapter = await studioAdapter();
  return requireResult(clipOverlappingRooms(plan, adapter, studioPolicy, { revision, makeId, priorityRoomId }));
}

export async function runZoneStudio(
  plan: FloorPlan,
  zone: TilingZone,
  tile: TileSpec,
  layout: LayoutParameters,
  optimize: boolean,
  focus?: Polygon,
  doorways: readonly DoorwayFloorTarget[] = [],
  includeAlternatives = false,
): Promise<{ current: StudioResult; candidates: readonly StudioResult[] }> {
  if(zone.tileId!==tile.id)throw Error('铺贴区域与瓷砖规格不一致，不同规格请使用独立区域。');
  if (!Number.isFinite(layout.angleDegrees)) throw new Error('铺贴角度须为有限数值。');
  layout = { ...layout, angleDegrees: ((layout.angleDegrees % 360) + 360) % 360 };
  const adapter = await studioAdapter();
  const geometry = createStraightCoverageEngine(adapter, 4000);
  const snapshot: DesignSnapshot = {
    id: JSON.stringify([plan.id, plan.revision, zone.id, tile, layout]),
    projectId: 'alpha-test-studio', planId: plan.id, spaceRevision: plan.revision,
    designRevision: JSON.stringify(doorways.length ? [zone, tile, layout, focus, doorways] : [zone, tile, layout, focus]), zones: [zone], intents: [],
  };
  const domain = requireResult(await createSpatialEngine(adapter).buildDomain({
    plan, zone, policyId: studioPolicy, designRevision: snapshot.designRevision,
  }));
  const input = { domain, tile, layout };
  const roomDomains: {roomId:string;surface:readonly Polygon[];base:Point}[]=[];
  const thresholdOwners: {openingId:string;roomId:string}[]=[];
  const boolean=(operation:'intersection'|'difference'|'union',subject:readonly Polygon[],clip:readonly Polygon[])=>requireResult(adapter.boolean({policyId:studioPolicy,operation,subject,clip}));
  if(zone.mode==='independent'){
    for(const roomId of zone.roomIds){
      const room=plan.rooms.find(r=>r.id===roomId)!;
      const boundary=deriveRoomBoundary(room,plan.walls);if(!boundary.ok)throw Error(boundary.issues.map(i=>i.message).join(' / '));
      const surface=boolean('intersection',domain.surface,[boundary.value]);
      const x=Math.min(...boundary.value.outer.map(p=>p[0])),y=Math.min(...boundary.value.outer.map(p=>p[1]));
      roomDomains.push({roomId,surface,base:[x,y]});
    }
    const occupied=roomDomains.flatMap(r=>r.surface);
    if(occupied.length){const union=boolean('union',occupied,[]);if(surfaceArea(occupied)-surfaceArea(union)>.1)throw Error('房间净面互相重叠，无法明确独立铺贴归属，请先修正空间边界。');}
    let unassigned=boolean('difference',domain.surface,occupied);
    for(const connection of plan.connections){
      const owner=zone.roomIds.find(id=>connection.rooms.includes(id));if(!owner)continue;
      const extra=boolean('intersection',unassigned,[connection.threshold]);
      if(surfaceArea(extra)<=.1)continue;
      const room=roomDomains.find(r=>r.roomId===owner)!;
      room.surface=boolean('union',room.surface,extra);
      unassigned=boolean('difference',unassigned,extra);thresholdOwners.push({openingId:connection.openingId,roomId:owner});
    }
    if(surfaceArea(unassigned)>.1)throw Error('独立铺贴存在无法归属房间的地面，请检查门槛与边界。');
  }
  const layoutForRoom=(req:GeometryInput,roomId:string,base:Point):LayoutParameters=>{
    const local=zone.roomOffsetsMm?.[roomId]??[0,0];
    return {...req.layout,offsetMm:[base[0]+req.layout.offsetMm[0]+local[0],base[1]+req.layout.offsetMm[1]+local[1]]};
  };
  const calculate = async (req: GeometryInput): Promise<EngineResult<LayoutResult>> => {
    if(zone.mode!=='independent'){
      const coverage=await geometry.calculateCoverage(req);if(!coverage.ok)return coverage;
      return {ok:true,value:{...coverage.value,joints:[]}};
    }
    const tiles:TileInstance[]=[];let installedAreaMm2=0;let engineVersion='';const identities:string[]=[];
    for(const room of roomDomains){
      if(surfaceArea(room.surface)<=.1)continue;
      const result=await geometry.calculateCoverage({...req,domain:{...req.domain,surface:room.surface},layout:layoutForRoom(req,room.roomId,room.base)});
      if(!result.ok)return result;if(tiles.length+result.value.tiles.length>4000)return {ok:false,kind:'unsupported',issues:[{code:'coverage-limit',path:'zone',message:'独立铺贴合计超过4000砖位，请缩小区域或调整规格。'}]};installedAreaMm2+=result.value.installedAreaMm2;engineVersion=result.value.engineVersion;identities.push(result.value.id);
      tiles.push(...result.value.tiles.map(t=>({...t,id:JSON.stringify([room.roomId,t.id]),components:t.components.map(c=>({...c,id:JSON.stringify([room.roomId,c.id])}))})));
    }
    return {ok:true,value:{id:JSON.stringify(['independent',zone,identities]),input:req,engineVersion,tiles,installedAreaMm2,joints:[]}};
  };
  const decorate=(result:LayoutResult,evaluations:readonly EvaluationResult[],id=result.id):StudioResult=>{
    const roomOffsets=zone.roomIds.map(roomId=>({roomId,offsetMm:zone.mode==='independent'?layoutForRoom(result.input,roomId,roomDomains.find(r=>r.roomId===roomId)!.base).offsetMm:result.input.layout.offsetMm}));
    const phaseDifferences:EvaluationResult[]=[];
    for(let i=1;i<roomOffsets.length;i++){
      const subset=(index:number):LayoutResult=>({...result,id:result.id+':room:'+roomOffsets[index].roomId,input:{...result.input,layout:{...result.input.layout,offsetMm:roomOffsets[index].offsetMm}},tiles:result.tiles.filter(t=>zone.mode!=='independent'||t.id.startsWith(JSON.stringify([roomOffsets[index].roomId]).slice(0,-1)))});
      const left=subset(0),right=subset(i),measurement=evaluateGridContinuity(left,right);
      phaseDifferences.push({...measurement,layoutId:result.id,evidence:measurement.value.state==='measured'?[left,right].flatMap(r=>r.tiles[0]?[{layoutId:result.id,kind:'tile' as const,objectId:r.tiles[0].id}]:[]):[]});
    }
    return {...present(result,[...evaluations,...phaseDifferences],id),modeEvidence:{mode:zone.mode,sharedGrid:zone.mode!=='independent',roomOffsets,thresholdOwners,phaseDifferences}};
  };
  const evaluation: EvaluationContext = {
    scope: { kind: 'zone', id: zone.id },
    areaToleranceMm2: 0.1,
    edgeMode: 'envelope',
    doorways: { targets: doorways, contains: pointInPolygon },
    focus: {
      surface: focus ? [focus] : domain.surface,
      intersectionArea: (subject, clip) => surfaceArea(requireResult(adapter.boolean({
        operation: 'intersection', policyId: studioPolicy, subject, clip,
      }))),
    },
  };
  if (!optimize) {
    const result = requireResult(await calculate(input));
    return { current: decorate(result, evaluateLayout(snapshot, result, evaluation)), candidates: [] };
  }
  const entrySeeds = doorways.flatMap(doorway => {
    const entryRoom = roomDomains.find(room => room.roomId === doorway.roomId);
    const roomOffset = entryRoom ? zone.roomOffsetsMm?.[entryRoom.roomId] ?? [0, 0] : [0, 0];
    return doorwaySeedOffsets(doorway.faceCenter, doorway.inward, tile, layout.angleDegrees).map((point): Point => [
      point[0] - (entryRoom?.base[0] ?? 0) - roomOffset[0],
      point[1] - (entryRoom?.base[1] ?? 0) - roomOffset[1],
    ]);
  });
  const search = requireResult(await searchZone({
    snapshot, geometry: input, evaluation, maxCandidates: 16 + Math.min(entrySeeds.length, 24), samplesPerAxis: 4,
    seedOffsets: entrySeeds.slice(0, 24),
    objectives: [
      { metricId: metricIds.focus, direction: 'max' },
      { metricId: metricIds.envelope, direction: 'max' },
      ...(doorways.length ? [{ metricId: metricIds.doorway, direction: 'max' as const }] : []),
    ],
    objectiveSetId: focus ? 'studio-focus-edge-pareto-v1' : 'studio-integrity-edge-pareto-v1',
  }, calculate));
  const [initial] = search.evaluated;
  if (!initial) throw new Error('当前参数下没有可评估的布局。');
  // A layout with no cutting has no cut-width metric. Preserve that state rather than
  // inventing an infinite/zero width or discarding the fully intact layout.
  const noCutCandidates = search.evaluated.filter(candidate => {
    const integrity = candidate.evaluations.find(metric => metric.metricId === metricIds.focus)?.value;
    const edge = candidate.evaluations.find(metric => metric.metricId === metricIds.envelope)?.value;
    return integrity?.state === 'measured' && integrity.value === 1
      && edge?.state === 'not-applicable' && edge.reason === 'No cut component to measure.';
  });
  const alternatives = includeAlternatives ? search.evaluated.filter(candidate =>
    !doorways.length || candidate.evaluations.some(metric => metric.metricId === metricIds.doorway)) : [];
  const visible = [...new Map([...noCutCandidates, ...search.frontier, ...alternatives].map(candidate => [candidate.id, candidate])).values()];
  if (doorways.length) visible.sort((left, right) => doorwayScore(right) - doorwayScore(left));
  const recommended = visible[0] ?? initial;
  return {
    current: decorate(recommended.layouts[0], recommended.evaluations, recommended.id),
    candidates: visible.map(candidate => decorate(candidate.layouts[0], candidate.evaluations, candidate.id)),
  };
}

export function doorwayScore(result: Pick<StudioResult, 'evaluations'>): number {
  const value = result.evaluations.find(metric => metric.metricId === metricIds.doorway)?.value;
  return value?.state === 'measured' ? value.value : 0;
}

export async function runStudio(
  plan: FloorPlan, roomId: string, tile: TileSpec, layout: LayoutParameters, optimize: boolean, focus?: Polygon,
): Promise<{ current: StudioResult; candidates: readonly StudioResult[] }> {
  const zone: TilingZone = { id: 'studio-zone', roomIds: [roomId], tileId: tile.id, mode: 'independent' };
  return runZoneStudio(plan, zone, tile, layout, optimize, focus);
}
