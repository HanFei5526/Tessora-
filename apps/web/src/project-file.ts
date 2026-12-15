import {validMaterialConditions} from './material-conditions';
import {validAppliedPattern} from './pattern-state';
import { validSurfaceProject, validAssistantHistory } from './tile-surfaces';
import type { AssistantHistoryEntry } from './tile-surfaces';
import { validateTileSpec, validateLayoutParameters, validateTilingZone, validatePolygon } from '@tessora/contracts';
import { createSpatialEngine, deriveRoomBoundary, validateNetPolygon } from '@tessora/spatial';
import type { Draft } from './workspace';
import type { UnderlayConfig } from './plan-preview';

export interface ProjectFile {
  readonly version: 3 | 4;
  readonly mechanismVersion?:1;
  readonly assistantHistory?: readonly AssistantHistoryEntry[];
  readonly fixtureId: string;
  readonly draft: Draft;
  readonly underlay?: UnderlayConfig;
  readonly calibrateDistanceMm: number;
}
const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const finitePoint = (value: unknown) => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
const validator = createSpatialEngine({boolean() { throw Error('Validation cannot calculate'); }, offset() { throw Error('Validation cannot calculate'); }});
function requireValid(ok: boolean, message: string): asserts ok { if (!ok) throw Error(message); }
import {validScene,type SceneData} from './lens'
export function parseProjectFile(input: unknown): ProjectFile {
  requireValid(object(input) && (input.version === 2 || input.version === 3 || input.version === 4), '不支持的项目文件版本。');
  requireValid(object(input.draft), '项目缺少设计数据。');
  requireValid(input.mechanismVersion===undefined||input.mechanismVersion===1,'不支持的铺贴机制版本。');
  const d = input.draft;
  requireValid(d.scene===undefined||validScene(d.scene as SceneData),'三维场景数据无效。')
  requireValid(d.details===undefined||object(d.details)&&Object.values(d.details).every(v=>object(v)&&Object.entries(v).every(([key,n])=>['flip','reverse','casement'].includes(key)?typeof n==='boolean':typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<20000&&(key==='base'||n>0))),'标高数据无效。')
  requireValid(d.surfaces === undefined || validSurfaceProject(d.surfaces), '砖面资源或用户确认数据无效。');
  requireValid(input.assistantHistory === undefined || validAssistantHistory(input.assistantHistory), '协同调用记录无效。');
  const plan = validator.validatePlan(d.plan);
  requireValid(plan.ok, '户型数据无效，请检查墙体、门洞和空间引用。');
  requireValid(validateTileSpec(d.tile).ok && validateLayoutParameters(d.layout).ok, '瓷砖或铺贴参数无效。');
  requireValid(d.zones === undefined || Array.isArray(d.zones), '铺贴区域列表无效。');
  const rooms = new Set(plan.value.rooms.map(room => room.id));
  const openings = new Set(plan.value.openings.map(opening => opening.id));
  const zones = d.zones ?? [];
  const ids = new Set<string>();
  requireValid(d.zoneDesigns === undefined || object(d.zoneDesigns), '区域设计数据无效。');
  for (const raw of zones) {
    const parsed = validateTilingZone(raw);
    requireValid(parsed.ok, '铺贴区域无效。');
    const z = parsed.value;
    requireValid(!ids.has(z.id) && new Set(z.roomIds).size === z.roomIds.length && z.roomIds.every(id => rooms.has(id))
      && (z.connectionIds ?? []).every(id => openings.has(id)), '铺贴区域引用失效或重复。');
    ids.add(z.id);
    requireValid(!z.boundary || validateNetPolygon(z.boundary, 'zone.boundary').length === 0, '铺贴边界无效。');
    const design = object(d.zoneDesigns) ? d.zoneDesigns[z.id] : undefined;
    if (design !== undefined) {
      requireValid(object(design) && validateTileSpec(design.tile).ok && validateLayoutParameters(design.layout).ok, '区域瓷砖参数无效。');
      requireValid((design.tile as {id:string}).id === z.tileId, '区域瓷砖引用不一致。');
      requireValid(design.materialConditions===undefined||validMaterialConditions(design.materialConditions),'材料条件无效。');
      requireValid(design.appliedPattern === undefined || validAppliedPattern(design.appliedPattern),'已应用的砖面方案无效。');
      requireValid(design.focus === undefined || (validatePolygon(design.focus).ok && validateNetPolygon(design.focus as never, 'focus').length === 0), '重点区域无效。');
    }
  }
  requireValid(d.activeZoneId === undefined || d.activeZoneId === '' || ids.has(String(d.activeZoneId)), '当前区域引用失效。');
  if(d.pendingDesigns!==undefined){
    requireValid(object(d.pendingDesigns)&&Object.keys(d.pendingDesigns).length<=256,'待算参数无效。');
    for(const [id,pending] of Object.entries(d.pendingDesigns))requireValid(ids.has(id)&&object(pending)&&validateTileSpec(pending.tile).ok&&validateLayoutParameters(pending.layout).ok&&(pending.materialConditions===undefined||validMaterialConditions(pending.materialConditions)),'待算参数引用或数值无效。');
  }
  if(d.appliedPlans!==undefined){
    requireValid(object(d.appliedPlans)&&Object.keys(d.appliedPlans).length<=256,'有效方案快照无效。');
    for(const [id,snapshot] of Object.entries(d.appliedPlans)){
      requireValid(ids.has(id)&&object(snapshot)&&typeof snapshot.sourceKey==='string'&&snapshot.sourceKey.length>0&&object(snapshot.zone)&&snapshot.zone.id===id&&object(snapshot.design),'有效方案来源无效。');
      requireValid(snapshot.origin === undefined || snapshot.origin === 'manual' || snapshot.origin === 'optimization' || snapshot.origin === 'assistant', '方案来源标记无效。');
      // Reuse all authoritative project validators on frozen inputs; never import computed counts.
      parseProjectFile({version:4,mechanismVersion:1,fixtureId:'snapshot',draft:{plan:snapshot.plan,tile:snapshot.design.tile,layout:snapshot.design.layout,zones:[snapshot.zone],zoneDesigns:{[id]:snapshot.design},activeZoneId:id,surfaces:snapshot.surfaces},calibrateDistanceMm:4000});
    }
  }
  const underlay = input.underlay;
  if (underlay !== undefined) {
    requireValid(object(underlay) && typeof underlay.url === 'string' && /^data:image\/(png|jpeg|webp|gif|bmp);base64,/i.test(underlay.url)
      && finitePoint(underlay.origin) && Number.isFinite(underlay.widthMm) && Number(underlay.widthMm) > 0
      && Number.isFinite(underlay.heightMm) && Number(underlay.heightMm) > 0 && Number.isFinite(underlay.opacity)
      && Number(underlay.opacity) >= 0 && Number(underlay.opacity) <= 1 && typeof underlay.visible === 'boolean', '底图资源或校准数据无效。');
  }
  const distance = input.calibrateDistanceMm ?? 4000;
  requireValid(Number.isFinite(distance) && Number(distance) > 0, '校准长度无效。');
  const migratedZones=input.mechanismVersion===undefined?zones.map(zone=>{
    if(zone.mode!=='independent'||zone.roomOffsetsMm)return zone;
    const roomOffsetsMm=Object.fromEntries(zone.roomIds.map((id:string)=>{const room=plan.value.rooms.find(r=>r.id===id)!;const boundary=deriveRoomBoundary(room,plan.value.walls);requireValid(boundary.ok,'旧项目房间净边界无效，无法迁移起铺位置。');return [id,[0-Math.min(...boundary.value.outer.map(p=>p[0])),0-Math.min(...boundary.value.outer.map(p=>p[1]))]];}));
    return {...zone,roomOffsetsMm};
  }):zones;
  return {assistantHistory:input.assistantHistory,mechanismVersion:1,version:input.version === 4 ? 4 : 3,fixtureId:typeof input.fixtureId === 'string' ? input.fixtureId : '',draft:{...d,zones:migratedZones} as unknown as Draft,
    ...(underlay ? {underlay:underlay as unknown as UnderlayConfig} : {}),calibrateDistanceMm:Number(distance)};
}

const legacyKey = 'tessora-alpha-studio-project-v2';
function database(): Promise<IDBDatabase> {
  return new Promise((resolve,reject) => {
    const request = indexedDB.open('tessora-projects',2);
    request.onupgradeneeded = () => { const db = request.result; if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects'); if (!db.objectStoreNames.contains('library')) db.createObjectStore('library', { keyPath: 'id' }); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(Error('项目存储被其他窗口占用。'));
  });
}
export async function saveProject(project: ProjectFile): Promise<void> {
  const valid = parseProjectFile(project);
  const db = await database();
  try { await new Promise<void>((resolve,reject) => {
    const tx = db.transaction('projects','readwrite');
    tx.objectStore('projects').put(valid,'current');
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error ?? Error('保存失败'));
  }); } finally { db.close(); }
}
export async function loadProject(): Promise<ProjectFile | undefined> {
  const db = await database();
  try {
    const value = await new Promise<unknown>((resolve,reject) => {
      const request = db.transaction('projects','readonly').objectStore('projects').get('current');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (value !== undefined) return parseProjectFile(value);
    const old = localStorage.getItem(legacyKey);
    return old ? parseProjectFile(JSON.parse(old)) : undefined;
  } finally { db.close(); }
}
