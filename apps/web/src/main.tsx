import { rememberProposal, trackEdit } from './floorplan-feedback';
import {exportDrawing} from './export-drawing'
import {lazy,Suspense} from 'react'
import {useLayoutEditor} from './layout-editor'
import {recommend} from './composition'
import {overview,type SceneData} from './lens'
import {inside} from './building'
const noDetails={}
const Studio3D=lazy(()=>import('./studio3d'))
import { ScrollFrame } from './scroll-frame';
import { useProductNavigation } from './product-navigation';
import { createPortal } from 'react-dom';
import { ProductPages } from './product-pages';
import { DesignCopilotPanel } from './design-copilot-panel';
import {materialConditionsFor} from './material-conditions';
import type {MaterialConditions} from './material-conditions';
import {assertUnownedDomain,makeAppliedPlan,appliedPlanIsCurrent,retainedResults} from './effective-plans';
import {patternSourceKey,restoreAppliedPattern} from './pattern-state';
import { OptimizationPanel } from './optimization-panel';
import { sameSurfaceSpec, surfaceRevision } from './tile-surfaces';
import { materialInputKey } from '@tessora/geometry';
import type { MaterialEstimate } from '@tessora/geometry';
import { materialInputFor } from './material-calculation';
import { SurfacePanel } from './surface-panel';
import type { AssistantHistoryEntry, TileSurface } from './tile-surfaces';
import { projectRepository } from './project-repository';
import type { ProjectRecord } from './project-repository';
import { loadProject, parseProjectFile } from './project-file';
import type { ProjectFile } from './project-file';
import { gridWallAlignment } from './grid-alignment';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { validateLayoutParameters, validatePolygon, validateTileSpec } from '@tessora/contracts';
import type { FloorPlan, Point, TileSpec, TilingZone } from '@tessora/contracts';
import { fixtures } from '@tessora/fixtures';
import {
  recognizeWallRooms, removeWall, removeOpening, addWallSegment, detectPlanConflicts, placeOpening, rectangle,
} from '@tessora/spatial';
import { HybridRoomForm } from './hybrid-room-form';
import { defaultColumnSizeMm, PlanPreview } from './plan-preview';
import type { CanvasToolMode, DoorDragTarget, ShapeSelection, UnderlayConfig } from './plan-preview';
import { pointAtLength } from './snap';
import type { SnapOptions } from './snap';
import { runZoneStudio, findTilingRoomIds } from './studio-client';
import { resolvePlanRoomConflicts, type StudioResult } from './studio-engine';
import { FloorPlanPanel } from './floorplan-panel';
import { dragSharedWall, generatedDraft } from './floorplan-edit';
import { openFixture, workspaceReducer } from './workspace';
import type { Draft, PlanOrigin, ZoneDesign } from './workspace';
import { ZonePanel } from './zone-panel';
import { StudioIcon } from './studio-icon';
import { MaterialEstimatePanel } from './material-estimate-panel';
import { ProjectMaterialSummary } from './project-material-summary';
import './styles.css';
import './studio-shell.css';
import { stages, type Stage } from './studio-navigation';

type StudioMode = 'spatial' | 'tiling';
type DrawKind = 'wall' | 'net-rect' | 'net-poly' | 'exclusion' | 'column' | 'zone-rect' | 'zone-poly' | 'calibrate';
type DrawingState = { kind: DrawKind; points: readonly Point[] };


const areaFormatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const projectFileSizeLimit = 30 * 1024 * 1024;

function newLocalId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function nextTilingRoomName(zones: readonly TilingZone[]): string {
  const used = new Set(zones.map(zone => zone.name));
  let index = 1;
  while (used.has(`房间${index}`)) index++;
  return `房间${index}`;
}

function withValidZoneRooms(zone:TilingZone,validIds:ReadonlySet<string>):TilingZone {
  const roomIds=zone.roomIds.filter(id=>validIds.has(id));
  return {...zone,roomIds,...(zone.roomOffsetsMm?{roomOffsetsMm:Object.fromEntries(Object.entries(zone.roomOffsetsMm).filter(([id])=>roomIds.includes(id)))}:{})};
}

function ensureZonesForPlan(
  plan: FloorPlan,
  zones: readonly TilingZone[],
  zoneDesigns: Readonly<Record<string, ZoneDesign>>,
  defaultTile: TileSpec,
  defaultLayout: Draft['layout'],
  activeZoneId?: string,
): { zones: readonly TilingZone[]; zoneDesigns: Readonly<Record<string, ZoneDesign>>; activeZoneId: string } {
  const validRoomIds = new Set(plan.rooms.map(r => r.id));
  const nextZones = zones
    .map(z => withValidZoneRooms(z,validRoomIds))
    .filter(z => z.roomIds.length > 0);
  const nextDesigns: Record<string, ZoneDesign> = { ...zoneDesigns };

  for (const zone of nextZones) {
    if (!nextDesigns[zone.id]) nextDesigns[zone.id] = { tile: defaultTile, layout: defaultLayout };
  }
  const resolvedActive = nextZones.some(z => z.id === activeZoneId) ? activeZoneId! : (nextZones[0]?.id ?? '');
  return { zones: nextZones, zoneDesigns: nextDesigns, activeZoneId: resolvedActive };
}

function DesignSidebarTabs({ assistant, onChange, launchClass = false, onClose }: { assistant: boolean; onChange: (value: boolean) => void; launchClass?: boolean; onClose?: () => void }) {
  return <div className="design-sidebar-tabs" role="tablist" aria-label="设计侧栏">
    <button type="button" role="tab" aria-selected={!assistant} onClick={() => onChange(false)}>设计设置</button>
    <button type="button" role="tab" className={launchClass ? 'ai-launch' : undefined} aria-selected={assistant} onClick={() => onChange(true)}>
      <StudioIcon name="sparkle" /><span>设计助手</span>
    </button>
    {onClose && <button type="button" className="tab-close" aria-label="关闭面板" title="关闭" onClick={onClose}>×</button>}
  </div>;
}

function Workbench() {
  const [workspace, dispatch] = useReducer(workspaceReducer, undefined, () => {
    const defaults = openFixture(fixtures[0]);
    return {
      ...defaults,
      snapshotId: 'custom',
      draft: {
        ...defaults.draft,
        plan: { ...defaults.draft.plan, id: 'custom-plan', revision: 'empty', rooms: [], walls: [], openings: [], windows: [], elements: [], connections: [] },
        zones: [],
        activeZoneId: '',
        zoneDesigns: {},
      },
    };
  });

  const [interaction, setInteraction] = useState<{message: string; initial?: string; title?: string; resolve: (value: string | undefined) => void}>();
  const interactionRef = useRef<HTMLDialogElement>(null);
  const interactionInput = useRef<HTMLInputElement>(null);
  function requestInteraction(message: string, initial?: string, title?: string): Promise<string | undefined> {
    return new Promise(resolve => setInteraction({message, initial, title, resolve}));
  }
  function finishInteraction(value?: string) {
    interaction?.resolve(value);
    interactionRef.current?.close();
    setInteraction(undefined);
  }
  useEffect(() => {
    if (interaction && !interactionRef.current?.open) interactionRef.current?.showModal();
  }, [interaction]);
  const [productPage, setProductPage] = useProductNavigation();
  const [aiOpen, setAiOpen] = useState(false);
  const [measure,setMeasure]=useState(false)
  const [panelVisible,showPanel]=useState(false);
  const [inScene,enterScene]=useState(false)
  const [showTre,openTre]=useState(false)
  const [studioMode, setStudioMode] = useState<StudioMode>('spatial');
  const [propertiesOpen, setPropertiesOpen] = useState(true);
  const narrowThreshold = 50;
  const [showAssist, setShowAssist] = useState(false);
  const [assistantHistory,setAssistantHistory] = useState<readonly AssistantHistoryEntry[]>([]);
  const [fixtureId, setFixtureId] = useState('');
  const [toolMode, setToolMode] = useState<CanvasToolMode>('wall');
  const [drawing, setDrawing] = useState<DrawingState | undefined>({ kind: 'wall', points: [] });
  const [redrawZoneId, setRedrawZoneId] = useState<string | null>(null);
  const [defaultWallThickness, setDefaultWallThickness] = useState(200);
  const [windowWidth, setWindowWidth] = useState(1500);
  const [defaultDoorWidth, setDefaultDoorWidth] = useState(900);
  const [snapOptions, setSnapOptions] = useState<SnapOptions>({ endpoint: true, edge: true, ortho: true, perpendicular: true });
  const [hoverPoint, setHoverPoint] = useState<Point | undefined>(undefined);
  const [lengthInput, setLengthInput] = useState('');
  const [selection, setSelection] = useState<ShapeSelection | null>(null);
  const [marqueeMode, setMarqueeMode] = useState(false);
  const shiftSelection = useRef(false);
  const [multiSelection, setMultiSelection] = useState<ShapeSelection[]>([]);
  const [vertex, setVertex] = useState(0);
  const [fitTrigger, setFitTrigger] = useState(0);
  const [zoomStep, setZoomStep] = useState<{ id: number; factor: number }>({ id: 0, factor: 1 });
  const [underlay, setUnderlay] = useState<UnderlayConfig | undefined>(undefined);
  const [calibrateDistanceMm, setCalibrateDistanceMm] = useState(4000);
  const tilingFormRef = useRef<HTMLFormElement>(null);

  const [materialTextures,setMaterialTextures] = useState<Readonly<Record<string,{layoutId:string;surfaceKey:string;estimate:MaterialEstimate}>>>({});
  const [zoneResults, setZoneResults] = useState<Readonly<Record<string, StudioResult>>>({});
  const [, setCandidates] = useState<readonly StudioResult[]>([]);
  const [candidatePreview, setCandidatePreview] = useState<{ result: StudioResult; origin: PlanOrigin }>();
  const previewResult = candidatePreview?.result;
  const setPreviewResult = useCallback((result?: StudioResult) => {
    setCandidatePreview(result ? { result, origin: 'optimization' } : undefined);
  }, []);
  const previewAssistant = useCallback((result?: StudioResult) => {
    setCandidatePreview(result ? { result, origin: 'assistant' } : undefined);
  }, []);
  const [gridPreviewResult, setGridPreviewResult] = useState<StudioResult | undefined>(undefined);
  const [failedZones,setFailedZones]=useState<Readonly<Record<string,string>>>({});
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const statusIsError = /失败|错误|无法|冲突|覆盖重叠|超出|请检查|未识别|需要重新计算|旧版本|暂不可用|已取消|上限|尚未|拒绝/.test(status);
  useEffect(() => {
    if (!status || statusIsError) return;
    const timer = setTimeout(() => setStatus(''), 2800);
    return () => clearTimeout(timer);
  }, [status, statusIsError]);

  const activeProject = useRef<ProjectRecord | undefined>(undefined);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [projectFormOpen, setProjectFormOpen] = useState(false);
  const [projectName, setProjectName] = useState('');
  const [creatingProject, setCreatingProject] = useState(false);
  const [projectFormError, setProjectFormError] = useState('');
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [projectMenuPosition, setProjectMenuPosition] = useState({top: 0, left: 0});
  const projectMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!projectMenuOpen) return;
    const dismiss = (event: globalThis.PointerEvent) => { if (!projectMenuRef.current?.contains(event.target as Node) && !(event.target as Element).closest('.project-context-menu')) setProjectMenuOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setProjectMenuOpen(false); };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape); };
  }, [projectMenuOpen]);
  const [projectManagerOpen, setProjectManagerOpen] = useState(false);
  async function persistProject(file: ProjectFile) {
    const now = new Date().toISOString();
    const current = activeProject.current;
    const record = current ?? {id: newLocalId(), name: '未命名项目', createdAt: now, updatedAt: now, revision: 0, file};
    const saved = await projectRepository.write({...record, file}, current?.revision);
    if (activeProject.current?.id === current?.id) activeProject.current = saved;
    setProjects(await projectRepository.list());
  }
  const [storageReady, setStorageReady] = useState(false);
  const requestedStage = useRef<Stage>('spatial');
  function launchStage(stage: Stage) {
    setProjectFormOpen(false);
    if (stage === 'spatial' || stage === 'tiling') openStudioStage(stage);
    else {
      setProductPage('studio');
      openTre(stage === 'render');
      enterScene(true);
    }
  }
  const [pendingStage,queueStage] = useState<Stage>();
  useEffect(()=>{
    if (!pendingStage || !storageReady) return;
    queueStage(undefined);
    startStage(pendingStage);
  },[pendingStage,storageReady]);
  function startStage(stage: Stage) {
    if (!activeProject.current) {
      const recent = projects.filter(p=>!p.deletedAt).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))[0];
      if (!recent) {
        showProjectForm();
        requestedStage.current = stage;
        return;
      }
      void manageProject('open', recent).then(()=>{
        if (activeProject.current?.id === recent.id) queueStage(stage);
      });
      return;
    }
    launchStage(stage);
  }
  function showProjectForm() {
    requestedStage.current = 'spatial';
    openTre(false);enterScene(false);
    setProductPage('studio');
    setProjectName('');
    setProjectFormError('');
    setProjectFormOpen(true);
  }
  async function createProject() {
    const name = projectName.trim();
    if (!name) { setProjectFormError('请输入项目名称'); return; }
    if (creatingProject) return;
    setCreatingProject(true);
    try {
      await storageQueue.current;
      if (activeProject.current || workspace.revision > 0 || underlay) await persistProject(projectFile());
      const now = new Date().toISOString();
      const empty: ProjectFile = {
        version: 3, mechanismVersion:1,fixtureId: '', calibrateDistanceMm: 4000,
        draft: {
          ...openFixture(fixtures[0]).draft,
          plan: {...draft.plan, id: newLocalId(), revision: newLocalId(),
            rooms: [], walls: [], openings: [], windows: [], elements: [], connections: []},
          zones: [], activeZoneId: '', zoneDesigns: {},
        },
      };
      const created = await projectRepository.write({
        id: newLocalId(), name, createdAt: now, updatedAt: now, revision: 0, file: empty,
      });
      activeProject.current = created;
      applyProject(empty);
      savedContent.current = JSON.stringify(empty);
      setProjects(await projectRepository.list());
      const stage = requestedStage.current;
      setStudioMode(stage === 'tiling' ? 'tiling' : 'spatial');
      switchCanvasTool(stage === 'spatial' ? 'wall' : 'select');
      openTre(stage === 'render');
      enterScene(stage === 'color' || stage === 'render');
      setProjectFormOpen(false);
      setSaveNotice('已保存');
      setStatus('项目已创建，请在此项目内绘制户型和房间。');
    } catch { setProjectFormError('创建失败，请检查本地存储后重试。'); }
    finally { setCreatingProject(false); }
  }
  async function manageProject(action: 'open' | 'rename' | 'copy' | 'delete' | 'restore' | 'purge', record: ProjectRecord) {
    try {
      if (action === 'purge') {
        if (await requestInteraction('永久删除此项目及其内嵌资源？此操作无法撤销。') === undefined) return;
        await projectRepository.purge(record.id);
      } else if (action === 'open') {
        if (activeProject.current?.id === record.id) {
          setProjectFormOpen(false);
          setProjectManagerOpen(false);
          setProductPage('studio');
          return;
        }
        await storageQueue.current;
        if (activeProject.current) await persistProject(projectFile());
        activeProject.current = record;
        applyProject(record.file);
        savedContent.current = JSON.stringify(record.file);
        setProjectManagerOpen(false);
        setProductPage('studio');
      } else {
        const name = action === 'rename' ? (await requestInteraction('项目名称', record.name))?.trim() : record.name;
        if (!name) return;
        const next = {...record, name};
        if (action === 'copy') { next.id = newLocalId(); next.revision = 0; next.name += ' 副本'; next.createdAt = new Date().toISOString(); }
        if (action === 'delete') next.deletedAt = new Date().toISOString();
        if (action === 'restore') delete next.deletedAt;
        const saved = await projectRepository.write(next, action === 'copy' ? undefined : record.revision);
        if (activeProject.current?.id === record.id && action !== 'copy') { activeProject.current = action === 'delete' ? undefined : saved; }
      }
      setProjects(await projectRepository.list());
    } catch (error) { setStatus(error instanceof Error ? error.message : '项目操作失败'); }
  }
  const [saveNotice, setSaveNotice] = useState('正在读取本地项目…');
  const savedContent = useRef('');
  const storageQueue = useRef(Promise.resolve());
  const pendingAutosave = useRef('');
  const writingProject = useRef<{ id: string; content: string } | null>(null);
  const currentDraft = useRef(workspace.draft);
  currentDraft.current = workspace.draft;
  function projectFile(): ProjectFile {
    return {version:4,mechanismVersion:1,fixtureId,draft,underlay,calibrateDistanceMm,assistantHistory};
  }
  function applyProject(value: ProjectFile) {
    furniture.reset();openTre(false);enterScene(false)
    cancelPending();
    setMultiSelection([]);
    setZoneResults({});
    const recognized = recognizeWallRooms(value.draft.plan, newLocalId(), newLocalId);
    const geometryKey=(p:FloorPlan)=>JSON.stringify([p.walls,p.rooms,p.openings,p.windows,p.elements]);
    const plan = geometryKey(recognized)===geometryKey(value.draft.plan)?value.draft.plan:recognized;
    const validRooms = new Set(plan.rooms.map(room => room.id));
    const restoredZones = (value.draft.zones ?? []).map(zone => withValidZoneRooms(zone,validRooms)).filter(zone => zone.roomIds.length);
    const restoredDesigns = Object.fromEntries(Object.entries(value.draft.zoneDesigns ?? {}).filter(([id]) => restoredZones.some(zone => zone.id === id)));
    const restoredDraft:Draft={...value.draft, plan, zones: restoredZones, zoneDesigns: restoredDesigns,
      activeZoneId: restoredZones.some(zone => zone.id === value.draft.activeZoneId) ? value.draft.activeZoneId : restoredZones[0]?.id ?? ''};
    dispatch({type: 'open-project', draft: restoredDraft});
    if(Object.keys(restoredDraft.appliedPlans??{}).length)void restoreAppliedZones(restoredDraft);
    setFixtureId(value.fixtureId);
    setUnderlay(value.underlay);
    setAssistantHistory(value.assistantHistory??[]);
    setCalibrateDistanceMm(value.calibrateDistanceMm);
    setSelection(null);
    switchCanvasTool('select');
    setFitTrigger(value => value+1);
  }
  useEffect(() => {
    let alive = true;
    const initial = currentDraft.current;
    void projectRepository.list().then(setProjects).catch(() => {});
    void projectRepository.list().then(async records => {
      const current = records.filter(record => !record.deletedAt).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      if (current) { activeProject.current = current; return current.file; }
      return loadProject();
    }).then(value => {
      if (!alive) return;
      if (value && currentDraft.current === initial) {
        applyProject(value);
        savedContent.current = JSON.stringify(value);
        setSaveNotice('已恢复上次项目，铺贴结果可重新计算。');
      } else setSaveNotice('编辑后自动保存到此浏览器');
    }).catch(() => { if (alive) setSaveNotice('本地项目读取失败，原记录未覆盖。可导出当前项目备份。'); })
      .finally(() => { if (alive) setStorageReady(true); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (!storageReady || !activeProject.current || activeProject.current.deletedAt) return;
    const projectId = activeProject.current.id;
    const value = projectFile();
    const content = JSON.stringify(value);
    pendingAutosave.current = content;
    const writingDifferentVersion = writingProject.current?.id === projectId && writingProject.current.content !== content;
    if (content === savedContent.current && !writingDifferentVersion) {
      setSaveNotice(notice => /等待自动保存|正在自动保存/.test(notice) ? '已自动保存' : notice);
      return;
    }
    if (workspace.revision === 0 && !underlay) return;
    setSaveNotice('有更改，等待自动保存…');
    const timer = setTimeout(() => {
      setSaveNotice('正在自动保存…');
      storageQueue.current = storageQueue.current.catch(() => {}).then(async () => {
        if (activeProject.current?.id !== projectId || pendingAutosave.current !== content) return;
        writingProject.current = { id: projectId, content };
        try {
          await persistProject(value);
          if (activeProject.current?.id === projectId) {
            savedContent.current = content;
            if (pendingAutosave.current === content) setSaveNotice('已自动保存');
          }
        } finally {
          writingProject.current = null;
        }
      }).catch(() => {
        if (activeProject.current?.id === projectId && pendingAutosave.current === content) setSaveNotice('自动保存失败，旧记录保留；请导出项目备份。');
      });
    }, 600);
    return () => clearTimeout(timer);
  }, [storageReady, workspace.draft, underlay, fixtureId, calibrateDistanceMm,assistantHistory]);

  useEffect(() => {
    const content = JSON.stringify(projectFile());
    const warnUnsaved = (event: BeforeUnloadEvent) => {
      if (storageReady && (workspace.revision > 0 || underlay) && content !== savedContent.current) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload',warnUnsaved);
    return () => window.removeEventListener('beforeunload',warnUnsaved);
  }, [storageReady,workspace.draft,fixtureId,underlay,calibrateDistanceMm,assistantHistory]);

  const serial = useRef(0);
  const gridDrag = useRef<{ frame?: number; offset: Point; original?: StudioResult }>(undefined);
  const openingDragBase = useRef<Draft | undefined>(undefined);
  const [vertexDragDraft, setVertexDragDraft] = useState<Draft | undefined>(undefined);
  const importInputRef = useRef<HTMLInputElement>(null);
  const underlayInputRef = useRef<HTMLInputElement>(null);

  const { draft } = workspace;
  const scene=useMemo<SceneData|undefined>(()=>draft.scene??(draft.plan.rooms[0]?{id:newLocalId(),variantId:newLocalId(),items:[],views:[],lens:overview(draft.plan.rooms[0])}:undefined),[draft.scene,draft.plan])
  const changeScene=(value:SceneData)=>dispatch({type:'edit',draft:{...draft,scene:value}})
  const furniture=useLayoutEditor(draft.plan,draft.details??noDetails,scene,changeScene)
  const recommendations=useMemo(()=>recommend(draft.plan,scene?.items??[],draft.details??noDetails),[draft.plan,draft.details,scene?.items])
  const editingFurniture=studioMode==='spatial'&&furniture.open&&!!scene
  function toggleFurniture(){
    if(editingFurniture){furniture.reset();return}
    switchCanvasTool('select');setSelection(null);setMultiSelection([]);setPropertiesOpen(true);furniture.setOpen(true)
  }
  const displayDraft = vertexDragDraft ?? draft;
  const zones = displayDraft.zones ?? [];
  const activeZoneId = draft.activeZoneId ?? zones[0]?.id ?? '';
  const activeZone = zones.find(z => z.id === activeZoneId) ?? zones[0];
  const zoneDesigns = draft.zoneDesigns ?? {};
  const activeDesign: ZoneDesign = (activeZone && zoneDesigns[activeZone.id]) ?? { tile: draft.tile, layout: draft.layout };
  const formDesign = (activeZone&&draft.pendingDesigns?.[activeZone.id])??activeDesign;
  const formKey = activeZoneId + ':' + JSON.stringify([formDesign.tile, formDesign.layout, activeDesign.focus]);
  const [formEdits, setFormEdits] = useState({key: '', dirty: false, pattern: 'straight', width: 0, height: 0, angle: 0});
  const formChanged = formEdits.key === formKey && formEdits.dirty;
  const selectedPattern = formEdits.key === formKey ? formEdits.pattern : formDesign.layout.pattern;
  const shownTileWidth = formEdits.key === formKey ? formEdits.width : formDesign.tile.widthMm;
  const shownTileHeight = formEdits.key === formKey ? formEdits.height : formDesign.tile.heightMm;
  const shownAngle = formEdits.key === formKey ? formEdits.angle : (((formDesign.layout.angleDegrees % 360) + 360) % 360);
  const parametersPending = formChanged || Boolean(activeZone && draft.pendingDesigns?.[activeZone.id]);
  function trackParameterEdits(form: HTMLFormElement) {
    const values = new FormData(form);
    const pattern = String(values.get('pattern'));
    const width = Number(values.get('width'));
    const height = Number(values.get('height'));
    const angle = Number(values.get('direction'));
    const pairs: [string, number][] = [
      ['width', formDesign.tile.widthMm], ['height', formDesign.tile.heightMm],
      ['joint', formDesign.layout.jointMm],
      ['direction', ((formDesign.layout.angleDegrees % 360) + 360) % 360],
    ];
    if (pattern === 'staggered') pairs.push(['staggerPercent', (formDesign.layout.staggerRatio ?? .5) * 100]);
    const dirty = pattern !== formDesign.layout.pattern ||
      pairs.some(([field, original]) => values.get(field) === '' || Number(values.get(field)) !== original);
    setFormEdits({key: formKey, dirty, pattern, width, height, angle});
  }
  function applyTilePreset(w: number, h: number) {
    const form = tilingFormRef.current;
    if (!form) return;
    const wInput = form.elements.namedItem('width') as HTMLInputElement | null;
    const hInput = form.elements.namedItem('height') as HTMLInputElement | null;
    if (!wInput || !hInput) return;
    wInput.value = String(w);
    hInput.value = String(h);
    trackParameterEdits(form);
  }
  function applyAnglePreset(deg: number) {
    const form = tilingFormRef.current;
    if (!form) return;
    const dInput = form.elements.namedItem('direction') as HTMLInputElement | null;
    if (!dInput) return;
    dInput.value = String(deg);
    trackParameterEdits(form);
  }

  const activeSnapshot = activeZone?draft.appliedPlans?.[activeZone.id]:undefined;
  const lastValidReference = !!activeSnapshot&&!appliedPlanIsCurrent(activeSnapshot,draft);
  const activeResult = previewResult ?? (activeZone ? zoneResults[activeZone.id] : undefined);
  const viewingCandidate = Boolean(previewResult);

  const selectedRoom = selection?.kind === 'room'
    ? draft.plan.rooms.find(item => item.id === selection.id)
    : draft.plan.rooms.find(item => activeZone?.roomIds.includes(item.id)) ?? draft.plan.rooms[0];
  const selectedWall = selection?.kind === 'wall' ? draft.plan.walls.find(w => w.id === selection.id) : undefined;
  const selectedOpening = selection?.kind === 'opening' ? [...draft.plan.openings, ...draft.plan.windows ?? []].find(o => o.id === selection.id) : undefined;
  const selectedConnection = selectedOpening ? draft.plan.connections.find(c => c.openingId === selectedOpening.id) : undefined;
  const selectedColumn = selection?.kind === 'element'
    ? draft.plan.elements.find(element => element.id === selection.id && element.kind === 'column') : undefined;

  const targetShape = selection?.kind === 'room'
    ? draft.plan.rooms.find(item => item.id === selection.id)?.boundary
    : selection?.kind === 'element'
      ? draft.plan.elements.find(item => item.id === selection.id)?.footprint
      : selection?.kind === 'zone'
        ? zones.find(item => item.id === selection.id)?.boundary
        : undefined;
  const selectedVertex = targetShape?.outer[vertex];
  const conflicts = detectPlanConflicts(draft.plan);

  function cancelPending() {
    ++serial.current;
    if (gridDrag.current?.frame !== undefined) cancelAnimationFrame(gridDrag.current.frame);
    gridDrag.current = undefined;
    setBusy(false);
    setCandidates([]);
    setPreviewResult(undefined);
    setGridPreviewResult(undefined);
  }

  function commitDraft(next: Draft, recomputeZoneId?: string) {
    if (!activeProject.current) return;
    cancelPending();
    const validIds=new Set(next.zones?.map(z=>z.id));
    next={...next,appliedPlans:Object.fromEntries(Object.entries(next.appliedPlans??{}).filter(([id])=>validIds.has(id))),pendingDesigns:Object.fromEntries(Object.entries(next.pendingDesigns??{}).filter(([id])=>validIds.has(id)))};
    trackEdit(draft.plan,next.plan);
    setZoneResults(previous=>retainedResults(previous,next));
    dispatch({ type: 'edit', draft: next });
    setStatus('');
    if (recomputeZoneId) {
      const zone = next.zones?.find(z => z.id === recomputeZoneId);
      const design = next.zoneDesigns?.[recomputeZoneId] ?? { tile: next.tile, layout: next.layout };
      if (zone) void computeZone(next, zone, design, false);
    }
  }

  function applyPlanChange(nextPlan: FloorPlan, focusRoomId?: string) {
    const synced = ensureZonesForPlan(
      nextPlan, zones, zoneDesigns, activeDesign.tile, activeDesign.layout, activeZoneId,
    );
    const nextDesign = synced.zoneDesigns[synced.activeZoneId] ?? activeDesign;
    const nextDraft: Draft = {
      ...draft,
      plan: nextPlan,
      zones: synced.zones,
      zoneDesigns: synced.zoneDesigns,
      activeZoneId: synced.activeZoneId,
      tile: nextDesign.tile,
      layout: nextDesign.layout,
    };
    commitDraft(nextDraft);
    if (focusRoomId) setSelection({ kind: 'room', id: focusRoomId });
  }

  function switchCanvasTool(mode: CanvasToolMode) {
    furniture.reset()
    setMeasure(false)
    setMarqueeMode(false);
    setToolMode(mode);
    setLengthInput('');
    if (mode === 'wall' || mode === 'net-rect' || mode === 'net-poly' || mode === 'exclusion' || mode === 'column' || mode === 'zone-rect' || mode === 'zone-poly' || mode === 'calibrate') {
      setDrawing({ kind: mode, points: [] });
    } else {
      setDrawing(undefined);
    }
    if (mode !== 'zone-rect' && mode !== 'zone-poly') setRedrawZoneId(null);
  }

  function switchStudioMode(mode: StudioMode) {
    furniture.reset();setStudioMode(mode);
    if (mode === 'tiling') setPropertiesOpen(true);
    if (mode === 'tiling') {
      if(activeZone && activeZone.roomIds.every(id=>draft.plan.rooms.some(room=>room.id===id))){
        switchCanvasTool('select');
        if(!busy&&!zoneResults[activeZone.id])void computeZone(draft,activeZone,activeDesign,false);
        return;
      }
      const plan = recognizeWallRooms(draft.plan, newLocalId(), newLocalId);
      if (plan.rooms.length) {
        const zone: TilingZone = {id: newLocalId(), name: '全部房间', roomIds: plan.rooms.map(room => room.id), tileId: activeDesign.tile.id, mode: 'independent'};
        commitDraft({...draft, plan, zones: [...zones, zone], activeZoneId: zone.id, zoneDesigns: {...zoneDesigns, [zone.id]: activeDesign}});
        setMultiSelection(plan.rooms.map(room => ({kind: 'room', id: room.id})));
        setSelection(null);
        switchCanvasTool('select');
        setStatus('已识别并选中全部围合房间，可单选房间进行设计。');
      } else {
        switchCanvasTool('select');
        setStatus('尚未识别到围合房间，请检查墙体连接。');
      }
    } else {
      switchCanvasTool(draft.plan.rooms.length === 0 ? 'wall' : 'select');
    }
  }

  async function finishDrawing(tool: DrawingState) {
    const { kind, points } = tool;
    if (kind === 'wall') {
      setDrawing({ kind: 'wall', points: [] });
      setLengthInput('');
      return;
    }
    if (kind === 'calibrate') {
      if (points.length === 2 && underlay) {
        const measured = Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]);
        if (measured > 1 && calibrateDistanceMm > 0) {
          const factor = calibrateDistanceMm / measured;
          setUnderlay({
            ...underlay,
            widthMm: Math.round(underlay.widthMm * factor),
            heightMm: Math.round(underlay.heightMm * factor),
          });
          setStatus(`底图已按实测 ${calibrateDistanceMm} mm 完成比例校准。`);
        }
      }
      switchCanvasTool('select');
      return;
    }

    const [a, b] = points;
    const isRect = kind === 'net-rect' || kind === 'zone-rect';
    const outer: readonly Point[] = isRect && a && b
      ? [a, [b[0], a[1]], b, [a[0], b[1]]] : points;
    const checked = validatePolygon({ outer, holes: [] });
    if (!checked.ok) {
      setStatus('请绘制至少三个不重复的顶点，矩形须有非零宽高。');
      if (isRect) setDrawing({ kind, points: [] });
      return;
    }

    const nextPlanBase = { ...draft.plan, revision: newLocalId() };
    if (kind === 'exclusion') {
      const element = { id: newLocalId(), footprint: checked.value, role: 'confirmed-exclusion' as const };
      const nextPlan = { ...nextPlanBase, elements: [...nextPlanBase.elements, element] };
      applyPlanChange(nextPlan);
      setSelection({ kind: 'element', id: element.id });
    } else if (kind === 'net-rect' || kind === 'net-poly') {
      const id = newLocalId();
      const nextRoom = { id, name: `净房间 ${draft.plan.rooms.length + 1}`, boundary: checked.value };
      let nextPlan: FloorPlan = { ...nextPlanBase, rooms: [...nextPlanBase.rooms, nextRoom] };
      let clippedMsg = '已创建净边界房间。';
      if (detectPlanConflicts(nextPlan).some(item => item.code === 'room-overlap')) {
        try {
          const resolved = await resolvePlanRoomConflicts(nextPlan, newLocalId(), newLocalId, id);
          nextPlan = resolved.plan;
          if (resolved.clippedRoomIds.length || resolved.removedRoomIds.length) {
            clippedMsg = '已创建净边界房间，并通过布尔裁切自动消除重叠区域。';
          }
        } catch {
          clippedMsg = '已创建净边界房间（存在重叠，可点击「布尔裁切消除重叠」处理）。';
        }
      }
      applyPlanChange(nextPlan, id);
      setStatus(clippedMsg);
    } else if (kind === 'zone-rect' || kind === 'zone-poly') {
      const request = ++serial.current;
      setBusy(true);
      let matchedRooms: string[];
      try { matchedRooms = await findTilingRoomIds(draft.plan, checked.value); }
      catch (error) { if (request === serial.current) setStatus('无法确认范围：' + (error instanceof Error ? error.message : '请重试')); return; }
      finally { if (request === serial.current) setBusy(false); }
      if (request !== serial.current) return;
      if (matchedRooms.length === 0) {
        setStatus('所绘制的铺设区域未覆盖任何房间，请先绘制房间或在房间范围内划定区域。');
        setDrawing({ kind, points: [] });
        return;
      }
      const targetZoneId = redrawZoneId ?? newLocalId();
      const existing = zones.find(z => z.id === targetZoneId);
      const zoneMode: TilingZone['mode'] = existing?.mode
        ?? (matchedRooms.length > 1 ? 'coordinated' : 'independent');
      const nextZone: TilingZone = existing
        ? { ...withValidZoneRooms({...existing,roomIds:matchedRooms},new Set(matchedRooms)), boundary: kind === 'zone-rect' ? undefined : checked.value }
        : {
          id: targetZoneId,
          name: nextTilingRoomName(zones),
          roomIds: matchedRooms,
          ...(kind === 'zone-poly' ? {boundary: checked.value} : {}),
          tileId: activeDesign.tile.id,
          mode: zoneMode,
        };
      const nextZones = existing ? zones.map(z => z.id === targetZoneId ? nextZone : z) : [...zones, nextZone];
      const nextDesigns = { ...zoneDesigns, [targetZoneId]: zoneDesigns[targetZoneId] ?? activeDesign };
      const nextDraft: Draft = {
        ...draft,
        zones: nextZones,
        activeZoneId: targetZoneId,
        zoneDesigns: nextDesigns,
        tile: nextDesigns[targetZoneId].tile,
        layout: nextDesigns[targetZoneId].layout,
      };
      setRedrawZoneId(null);
      setZoneResults(previous => { const next = { ...previous }; delete next[targetZoneId]; return next; });
      commitDraft(nextDraft);
      setStatus('铺贴范围已选好，请设置瓷砖后点击「开始铺设」。');
      setMultiSelection(matchedRooms.map(id => ({kind: 'room', id})));
      setSelection({ kind: 'zone', id: targetZoneId });
      setPropertiesOpen(true);
    }

    setVertex(0);
    setLengthInput('');
    switchCanvasTool('select');
  }

  function appendPoint(pt: Point) {
    if (!drawing) return;
    if (drawing.kind === 'column') {
      const size = defaultColumnSizeMm;
      const element = {
        id: newLocalId(), kind: 'column' as const, role: 'reference' as const,
        footprint: rectangle([Math.round(pt[0]) - size / 2, Math.round(pt[1]) - size / 2], size, size),
      };
      applyPlanChange({ ...draft.plan, revision: newLocalId(), elements: [...draft.plan.elements, element] });
      setSelection({ kind: 'element', id: element.id });
      setStatus('已放置柱子，可继续点击放置；Esc 退出。');
      return;
    }
    if (drawing.kind === 'wall') {
      const prev = drawing.points.at(-1);
      if (prev) {
        // Close loop if clicking back on the starting point of the current chain.
        const first = drawing.points[0];
        const closing = drawing.points.length >= 3 && Math.hypot(pt[0] - first[0], pt[1] - first[1]) <= 20;
        const targetPt = closing ? first : pt;
        const res = addWallSegment(draft.plan, { start: prev, end: targetPt, thickness: defaultWallThickness }, newLocalId(), newLocalId);
        if (!res.ok) {
          setStatus(res.issues.map(i => i.message).join(' '));
          return;
        }
        applyPlanChange(res.value);
        if (closing) {
          setDrawing({ kind: 'wall', points: [] });
          setStatus('墙体已闭合，已自动生成并派生室内净边界。');
        } else {
          setDrawing({ kind: 'wall', points: [...drawing.points, targetPt] });
          setStatus('已添加墙段。继续点击下一点，点击起点闭合，或点击「完成墙段」。');
        }
        setLengthInput('');
        return;
      }
      setDrawing({ kind: 'wall', points: [pt] });
      return;
    }

    if (drawing.kind === 'zone-poly' && drawing.points.length >= 3
      && Math.hypot(pt[0] - drawing.points[0][0], pt[1] - drawing.points[0][1]) < 1) {
      void finishDrawing(drawing);
      return;
    }
    const next = { ...drawing, points: [...drawing.points, pt] };
    setDrawing(next);
    setLengthInput('');
    if ((next.kind === 'net-rect' || next.kind === 'zone-rect' || next.kind === 'calibrate') && next.points.length === 2) {
      finishDrawing(next);
    }
  }

  async function deleteSelectedObjects(objects?: ShapeSelection[]) {
    const selected = objects ?? (multiSelection.length ? multiSelection : selection ? [selection] : []);
    if (!selected.length) return;
    if (selected.some(item => item.kind === 'wall') && (await requestInteraction('删除墙体将同时移除其门窗并重新判断房间闭合状态，是否继续？')) === undefined) return;
    let plan = draft.plan;
    const revision = newLocalId();
    for (const item of selected) {
      if (item.kind === 'wall' && plan.walls.some(wall => wall.id === item.id)) {
        const result = removeWall(plan, item.id, revision, newLocalId);
        if (!result.ok) { setStatus('删除失败，模型未更改。'); return; }
        plan = result.value;
      }
      if (item.kind === 'opening') plan = removeOpening(plan, item.id, revision);
    }
    const removed = (kind: ShapeSelection['kind'], id: string) => selected.some(item => item.kind === kind && item.id === id);
    plan = {...plan, revision, rooms: plan.rooms.filter(room => !removed('room', room.id)),
      elements: plan.elements.filter(element => !removed('element', element.id))};
    const roomIds = new Set(plan.rooms.map(room => room.id));
    const openingIds = new Set(plan.openings.map(opening => opening.id));
    plan = {...plan, connections: plan.connections.filter(connection => openingIds.has(connection.openingId))};
    const zones = (draft.zones ?? []).filter(zone => !removed('zone', zone.id))
      .map(zone => ({...withValidZoneRooms(zone,roomIds),
        connectionIds: zone.connectionIds?.filter(id => openingIds.has(id))}))
      .filter(zone => zone.roomIds.length > 0);
    const zoneDesigns = Object.fromEntries(Object.entries(draft.zoneDesigns ?? {}).filter(([id]) => zones.some(zone => zone.id === id)));
    commitDraft({...draft, plan, zones, zoneDesigns, activeZoneId: zones.some(zone => zone.id === draft.activeZoneId) ? draft.activeZoneId : zones[0]?.id ?? ''});
    setMultiSelection([]);
    setSelection(null);
    setStatus(plan.walls.length && !plan.rooms.length ? '建筑草图已保留，空间尚未闭合。铺贴结果需要重新计算。' : '已删除所选对象，铺贴与材料结果需要重新计算。');
  }

  function submitNumericLength(event?: FormEvent) {
    event?.preventDefault();
    if (!drawing || drawing.points.length === 0) return;
    const len = Number(lengthInput);
    if (!Number.isFinite(len) || len <= 0) return;
    const anchor = drawing.points[drawing.points.length - 1];
    const dir = hoverPoint ?? [anchor[0] + 1000, anchor[1]];
    const nextPt = pointAtLength(anchor, dir, len);
    if (nextPt) appendPoint(nextPt);
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if(document.querySelector('.studio[inert]'))return;
      if (productPage !== 'studio' || document.querySelector('.product-pages')) return;
      if (!interactionRef.current?.open && event.key === 'Escape' && (toolMode === 'opening' || toolMode === 'window' || toolMode === 'column')) {
        event.preventDefault();
        switchCanvasTool('select');
        setSelection(null);
        setMultiSelection([]);
        return;
      }
      if (event.key === 'Escape' && drawing) {
        setDrawing({ kind: drawing.kind, points: [] });
        setLengthInput('');
        return;
      }
      if (!activeProject.current || interactionRef.current?.open) return;
      const target = event.target as HTMLElement | null;
      shiftSelection.current = event.shiftKey;
      if (target?.closest('input, textarea, select, [contenteditable], [role="dialog"]')) return;
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && event.key.toLowerCase() === 's') { event.preventDefault(); void projectAction('save'); return; }
      if (modifier && (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y')) {
        event.preventDefault(); history(event.shiftKey || event.key.toLowerCase() === 'y' ? 'redo' : 'undo'); return;
      }
      if(editingFurniture){
        if(event.key==='Escape'){if(furniture.pending)furniture.place('');else furniture.reset()}
        if(event.key==='Delete'||event.key==='Backspace'){event.preventDefault();if(furniture.ids.length)furniture.remove()}
        return
      }
      if (event.key === 'Escape') { setMultiSelection([]); setSelection(null); }
      if (toolMode === 'select' && modifier && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        setMultiSelection(studioMode === 'tiling' ? (draft.zones ?? []).map(zone => ({kind: 'zone', id: zone.id})) : [
          ...draft.plan.walls.map(wall => ({kind: 'wall' as const, id: wall.id})),
          ...[...draft.plan.openings, ...draft.plan.windows ?? []].map(opening => ({kind: 'opening' as const, id: opening.id})),
          ...draft.plan.rooms.map(room => ({kind: 'room' as const, id: room.id})),
          ...draft.plan.elements.map(element => ({kind: 'element' as const, id: element.id})),
        ]); return;
      }
      if (toolMode === 'select' && (event.key === 'Delete' || event.key === 'Backspace')) {
        event.preventDefault(); deleteSelectedObjects(); return;
      }
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (drawing && drawing.points.length > 0) {
        if (/^[0-9.]$/.test(event.key)) {
          setLengthInput(prev => prev + event.key);
        } else if (event.key === 'Backspace') {
          setLengthInput(prev => prev.slice(0, -1));
        } else if (event.key === 'Enter' && lengthInput) {
          event.preventDefault();
          const len = Number(lengthInput);
          const anchor = drawing.points[drawing.points.length - 1];
          const dir = hoverPoint ?? [anchor[0] + 1000, anchor[1]];
          const nextPt = pointAtLength(anchor, dir, len);
          if (nextPt) appendPoint(nextPt);
        }
      }
      if (!modifier && !event.altKey && (!drawing || drawing.points.length === 0)) {
        const key = event.key.toLowerCase();
        if (key === 'v') { event.preventDefault(); switchCanvasTool('select'); return; }
        if (key === 'h') { event.preventDefault(); switchCanvasTool('pan'); return; }
        if (key === 'f') { event.preventDefault(); setFitTrigger(v => v + 1); return; }
        if (studioMode === 'spatial') {
          if (key === 'w') { event.preventDefault(); switchCanvasTool('wall'); return; }
          if (key === 'd') { event.preventDefault(); switchCanvasTool('opening'); return; }
          if (key === 'c') { event.preventDefault(); switchCanvasTool('column'); return; }
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  function moveOpening(openingId: string, target: DoorDragTarget | null, phase: 'move' | 'end' | 'cancel') {
    const base = openingDragBase.current ?? draft;
    if (phase !== 'move') {
      openingDragBase.current = undefined;
      setVertexDragDraft(undefined);
    }
    if (phase === 'cancel' || base !== draft) return;
    if (phase === 'move') openingDragBase.current = base;
    const pane = base.plan.windows?.find(w => w.id === openingId);
    const opening = pane ?? base.plan.openings.find(item => item.id === openingId);
    if (!opening) return;
    const width = opening.spanMm[1] - opening.spanMm[0];
    if (!target || target.wallLengthMm < width) {
      setVertexDragDraft(undefined);
      setStatus(target ? '该墙段放不下当前宽度的门洞。' : '将门洞拖到一段墙上。');
      return;
    }
    const offset = Math.max(0, Math.min(target.wallLengthMm - width, target.offsetMm));
    const next = placeOpening(base.plan, { id: opening.id, wallId: target.wallId, offsetMm: offset, widthMm: width, window: pane }, newLocalId());
    if (!next.ok) {
      setVertexDragDraft(undefined);
      setStatus(next.issues.map(issue => issue.message).join(' '));
    } else if (phase === 'move') {
      setStatus('');
      setVertexDragDraft({ ...base, plan: next.value });
    } else {
      const moved = [...next.value.openings, ...next.value.windows ?? []].find(item => item.id === openingId);
      if (moved && (moved.wallId !== opening.wallId || moved.spanMm[0] !== opening.spanMm[0])) applyPlanChange(next.value);
    }
  }

  function handlePlaceOpeningOnCanvas(wallId: string, alongMm: number) {
    const wall = draft.plan.walls.find(w => w.id === wallId);
    if (!wall) return;
    const wallLen = Math.hypot(wall.axis[1][0] - wall.axis[0][0], wall.axis[1][1] - wall.axis[0][1]);
    const pane = toolMode === 'window';
    const width = Math.min(pane ? windowWidth : defaultDoorWidth, wallLen);
    const offset = Math.max(0, Math.min(wallLen - width, Math.round(alongMm - width / 2)));
    const openingId = newLocalId();
    const res = placeOpening(draft.plan, { id: openingId, wallId, offsetMm: offset, widthMm: width,
      window: pane ? { sillMm: 800, heightMm: 1500 } : undefined }, newLocalId());
    if (!res.ok) {
      setStatus(res.issues.map(i => i.message).join(' '));
      return;
    }
    applyPlanChange(res.value);
    setSelection({ kind: 'opening', id: openingId });
    setStatus(pane ? '已放置窗户，可继续点击墙体放窗，Esc 退出。' : '已放置门洞，可继续点击墙体放置；Esc 退出。');
  }

  function applyShapeVertex(baseDraft: Draft, index: number, point: Point, revision: string): Draft | null {
    if (!selection || !targetShape) return null;
    const nextOuter = targetShape.outer.map((item, i) => i === index ? point : item);
    const checked = validatePolygon({ ...targetShape, outer: nextOuter });
    if (!checked.ok) return null;
    if (selection.kind === 'room') {
      const targetRoom = baseDraft.plan.rooms.find(r => r.id === selection.id);
      if (!targetRoom || targetRoom.wallBoundary) return null;
      return {
        ...baseDraft,
        plan: {
          ...baseDraft.plan,
          revision,
          rooms: baseDraft.plan.rooms.map(r => r.id === selection.id ? { ...r, boundary: checked.value } : r),
        },
      };
    }
    if (selection.kind === 'element') {
      return {
        ...baseDraft,
        plan: {
          ...baseDraft.plan,
          revision,
          elements: baseDraft.plan.elements.map(e => e.id === selection.id ? { ...e, footprint: checked.value } : e),
        },
      };
    }
    if (selection.kind === 'zone') {
      const nextZones = (baseDraft.zones ?? []).map(z => z.id === selection.id ? { ...z, boundary: checked.value } : z);
      return { ...baseDraft, zones: nextZones };
    }
    return null;
  }

  function handleVertexDrag(index: number, point: Point, phase: 'move' | 'end' | 'cancel') {
    if (phase === 'cancel') {
      setVertexDragDraft(undefined);
      return;
    }
    const base = vertexDragDraft ?? draft;
    const updated = applyShapeVertex(base, index, point, newLocalId());
    if (!updated) return;
    if (phase === 'move') {
      setVertexDragDraft(updated);
      return;
    }
    setVertexDragDraft(undefined);
    commitDraft(updated, selection?.kind === 'zone' ? selection.id : activeZoneId);
  }

  function updateVertexForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const pt: Point = [Number(data.get('x')), Number(data.get('y'))];
    const updated = applyShapeVertex(draft, vertex, pt, newLocalId());
    if (!updated) {
      setStatus('该坐标无效、与其他顶点重合或当前对象为墙体派生。');
      return;
    }
    commitDraft(updated, selection?.kind === 'zone' ? selection.id : activeZoneId);
  }

  async function computeZone(targetDraft: Draft, zone: TilingZone, design: ZoneDesign, optimize: boolean, origin?: PlanOrigin) {
    const id = ++serial.current;
    setBusy(true);setPreviewResult(undefined);
    setStatus(optimize ? `正在计算「${zone.name??zone.id}」，完成前保留最后有效方案。` : '正在恢复有效铺贴方案…');
    const applying = optimize || origin !== undefined;
    const saved=!applying?targetDraft.appliedPlans?.[zone.id]:undefined;
    const sourcePlan=saved?.plan??targetDraft.plan,sourceZone=saved?.zone??zone,sourceDesign=saved?.design??design;
    try {
      const computed=await runZoneStudio(sourcePlan,sourceZone,sourceDesign.tile,sourceDesign.layout,optimize,sourceDesign.focus);
      if(id!==serial.current)return false;
      const current=optimize?computed.current:restoreAppliedPattern(computed.current,sourcePlan,sourceZone,sourceDesign,saved?saved.surfaces:targetDraft.surfaces);
      if(!saved)await assertUnownedDomain(current,targetDraft);
      if(id!==serial.current)return false;
      const nextDesign={...design,layout:current.layout};
      const effectiveDraft={...targetDraft,tile:nextDesign.tile,layout:nextDesign.layout,zoneDesigns:{...targetDraft.zoneDesigns,[zone.id]:nextDesign}};
      const snapshot=saved??makeAppliedPlan(effectiveDraft,zone,nextDesign,origin ?? (optimize?'manual':undefined));
      if(applying){
        const pending={...targetDraft.pendingDesigns};delete pending[zone.id];
        dispatch({type:'edit',draft:{...effectiveDraft,pendingDesigns:pending,appliedPlans:{...targetDraft.appliedPlans,[zone.id]:snapshot}}});
      } else if(!saved)dispatch({type:'record-applied',zoneId:zone.id,snapshot});
      setZoneResults(prev=>({...prev,[zone.id]:current}));setCandidates(computed.candidates);
      setFailedZones(prev=>{const next={...prev};delete next[zone.id];return next;});
      setStatus(saved&&!appliedPlanIsCurrent(saved,targetDraft)?'已恢复最后有效方案；空间或区域已修改，当前图面仅作旧版本参考。':'已更新有效铺贴方案。');
      return true;
    } catch(error){if(id===serial.current){const message=error instanceof Error?error.message:'请检查参数后重试。';setFailedZones(prev=>({...prev,[zone.id]:message}));setStatus('重算未成功，最后有效方案及材料数量保留。 '+message);}return false;}
    finally{if(id===serial.current)setBusy(false);}
  }

  async function applyGeneratedSurface(face: TileSurface) {
    if (!activeZone || busy || !sameSurfaceSpec(face, activeDesign.tile)) return false;
    const faces = draft.surfaces?.faces ?? [];
    if (faces.length >= 16) {
      setStatus('当前项目已保存 16 张砖面，请在设计设置移除不再使用的砖面。');
      return false;
    }
    const selected: TileSurface = { ...face, preferred: true, zoneId: activeZone.id,
      confirmed: { source: 'user-confirmed', kind: 'geometric', allowedRotations: [0, 90, 180, 270] } };
    const nextFaces = faces.map(item => item.preferred && item.zoneId === activeZone.id && sameSurfaceSpec(item, activeDesign.tile)
      ? { ...item, preferred: false } : item);
    return await computeZone({ ...draft, surfaces: { faces: [...nextFaces, selected], enabled: true } },
      activeZone, { ...activeDesign, appliedPattern: undefined }, false, 'assistant');
  }

  function calculateForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeZone) return;
    const data = new FormData(event.currentTarget);
    const read = (key: string) => Number(data.get(key));
    const tile = validateTileSpec({ ...activeDesign.tile, widthMm: read('width'), heightMm: read('height') });
    const layout = validateLayoutParameters({
      ...activeDesign.layout, jointMm: read('joint'), angleDegrees: read('direction'),
      pattern: data.get('pattern') === 'staggered' ? 'staggered' : 'straight',
      staggerRatio: data.get('pattern') === 'staggered' ? read('staggerPercent') / 100 : formDesign.layout.staggerRatio,
    });
    if (!tile.ok || !layout.ok) { setStatus('请检查瓷砖长宽和砖缝。'); return; }

    const focusShape = activeDesign.focus;
    const nextDesign: ZoneDesign = { tile: tile.value, layout: layout.value, focus: focusShape,materialConditions:materialConditionsFor(activeDesign) };
    const nextDraft: Draft = {
      ...draft,
      tile: tile.value,
      layout: layout.value,
      zoneDesigns: { ...zoneDesigns, [activeZone.id]: nextDesign },
    };
    cancelPending();
    dispatch({type:'stage-design',zoneId:activeZone.id,design:nextDesign});
    void computeZone({...nextDraft,pendingDesigns:{...draft.pendingDesigns,[activeZone.id]:nextDesign}}, activeZone, nextDesign, true);
  }

  function moveGrid(delta: Point, phase: 'move' | 'end' | 'cancel') {
    if (studioMode !== 'tiling' || !activeZone || viewingCandidate || busy || formChanged) return;
    const zone = activeZone;
    const design = activeDesign;
    const active = gridDrag.current;
    if (active?.frame !== undefined) cancelAnimationFrame(active.frame);
    const id = ++serial.current;
    if (phase === 'cancel') {
      setGridPreviewResult(undefined);
      gridDrag.current = undefined;
      return;
    }
    const drag = gridDrag.current ??= { offset: design.layout.offsetMm, original: zoneResults[zone.id] };
    const alignments = gridWallAlignment(drag.original?.tiles ?? [],
      draft.plan.rooms.filter(room => zone.roomIds.includes(room.id)), delta, 8);
    const alignment = alignments.find(hit => hit.distance > 0.1) ?? alignments[0];
    const correction = alignment?.correction ?? [0, 0];
    const offsetMm: Point = [drag.offset[0] + delta[0] + correction[0], drag.offset[1] + delta[1] + correction[1]];
    const nextLayout = { ...design.layout, offsetMm };
    const nextDesign: ZoneDesign = { ...design, layout: nextLayout };
    const nextDraft: Draft = {
      ...draft,
      layout: nextLayout,
      zoneDesigns: { ...zoneDesigns, [zone.id]: nextDesign },
    };
    setCandidates([]);
    async function preview() {
      try {
        const { current } = await runZoneStudio(nextDraft.plan, zone, design.tile, nextLayout, false, design.focus);
        if (id !== serial.current) return;
        if (phase === 'move') {
          setGridPreviewResult(current);
        } else {
          await assertUnownedDomain(current, nextDraft);
          if (id !== serial.current) return;
          setGridPreviewResult(undefined);
          setZoneResults(prev => ({ ...prev, [zone.id]: current }));
          dispatch({ type: 'edit', draft: {...nextDraft,appliedPlans:{...nextDraft.appliedPlans,[zone.id]:makeAppliedPlan(nextDraft,zone,nextDesign,'manual')}} });
        }
        setStatus(alignment ? '砖边已对齐墙内线。' : '');
      } catch (error) {
        if (id !== serial.current) return;
        setGridPreviewResult(undefined);
        setStatus(error instanceof Error ? error.message : '无法更新铺贴位置。');
      }
    }
    if (phase === 'move') drag.frame = requestAnimationFrame(() => { void preview(); });
    else {
      gridDrag.current = undefined;
      void preview();
    }
  }

  function selectRoomsForTiling(roomIds: string[], changeScope = false) {
    if (!roomIds.length) return;
    setMultiSelection(roomIds.map(id => ({kind: 'room', id})));
    setSelection({kind: 'room', id: roomIds[0]});
    setPropertiesOpen(true);
    if (!changeScope) {
      const related = zones.filter(zone => zone.roomIds.includes(roomIds[0]));
      const owner = related.find(zone => {
        const saved = draft.appliedPlans?.[zone.id];
        return saved && appliedPlanIsCurrent(saved, draft);
      });
      const zone = owner ?? related.find(zone => zone.id === activeZone?.id) ?? related[0];
      if (zone) { selectZone(zone.id); return; }
    }
    const zone: TilingZone = {
      id: (changeScope && activeZone?.id) || newLocalId(),
      name: changeScope ? activeZone?.name ?? '所选房间' : draft.plan.rooms.find(room => room.id === roomIds[0])?.name ?? '房间',
      roomIds, tileId: activeDesign.tile.id, mode: changeScope ? activeZone?.mode ?? 'independent' : 'independent',
      roomOffsetsMm: changeScope ? activeZone?.roomOffsetsMm : undefined,
    };
    const nextZones = zones.some(item => item.id === zone.id) ? zones.map(item => item.id === zone.id ? zone : item) : [...zones, zone];
    commitDraft({...draft, zones: nextZones, activeZoneId: zone.id,
      zoneDesigns: {...zoneDesigns, [zone.id]: {...activeDesign, appliedPattern: undefined}}});
  }

  function selectZone(zoneId: string) {
    if (zoneId === activeZoneId) return;
    cancelPending();
    const design = zoneDesigns[zoneId] ?? activeDesign;
    const nextDraft: Draft = { ...draft, activeZoneId: zoneId, tile: design.tile, layout: design.layout };
    dispatch({ type: 'activate-zone', zoneId });
    setPreviewResult(undefined);
    setCandidates([]);
    const selected=zones.find(z=>z.id===zoneId);
    if(selected&&!zoneResults[zoneId]&&draft.appliedPlans?.[zoneId])void restoreAppliedZones(nextDraft);
  }

  function createNewZone() {
    setRedrawZoneId(null);
    switchCanvasTool('zone-poly');
    setPropertiesOpen(false);
    setStatus('逐点圈出房间的铺贴边界，点击「确认房间边界」完成。');
  }

  function updateZone(updated: TilingZone) {
    const nextZones = zones.map(z => z.id === updated.id ? updated : z);
    const nextDraft: Draft = { ...draft, zones: nextZones };
    commitDraft(nextDraft);
  }

  function setMaterialConditions(conditions:MaterialConditions) {
    if(!activeZone)return;
    cancelPending();
    const design={...activeDesign,materialConditions:conditions,...(activeDesign.appliedPattern?{appliedPattern:{...activeDesign.appliedPattern,value:{...activeDesign.appliedPattern.value,materialOptions:conditions}}}:{})};
    const previous=draft.appliedPlans?.[activeZone.id];
    const snapshot=previous?{...previous,design:{...previous.design,materialConditions:conditions,...(previous.design.appliedPattern?{appliedPattern:{...previous.design.appliedPattern,value:{...previous.design.appliedPattern.value,materialOptions:conditions}}}:{})}}:undefined;
    dispatch({type:'edit',draft:{...draft,zoneDesigns:{...zoneDesigns,[activeZone.id]:design},...(snapshot?{appliedPlans:{...draft.appliedPlans,[activeZone.id]:snapshot}}:{})}});
    setStatus('材料核算与优化条件已统一更新。');
  }

  function deleteZone(zoneId: string) {
    const nextZones = zones.filter(z => z.id !== zoneId);
    const nextActive = nextZones[0]?.id ?? '';
    const nextDesign = (nextActive && zoneDesigns[nextActive]) || activeDesign;
    setZoneResults(prev => {
      const copy = { ...prev };
      delete copy[zoneId];
      return copy;
    });
    commitDraft({
      ...draft,
      zones: nextZones,
      activeZoneId: nextActive,
      tile: nextDesign.tile,
      layout: nextDesign.layout,
    });
  }

  async function applyCandidate(candidate: StudioResult, origin: PlanOrigin = 'optimization') {
    if(!activeZone||busy)return false;
    const id=++serial.current;setBusy(true);
    try {
      if(candidate.zoneId!==activeZone.id||candidate.domain.planId!==draft.plan.id||candidate.domain.spaceRevision!==draft.plan.revision)throw Error('候选来源版本已变化，请重新生成。');
      await assertUnownedDomain(candidate,draft);if(id!==serial.current)return false;
      const baseDesign:ZoneDesign={...activeDesign,tile:candidate.tile,layout:candidate.layout,appliedPattern:undefined,...(candidate.pattern?.materialOptions?{materialConditions:candidate.pattern.materialOptions}:{} )};
      const nextDesign:ZoneDesign={...baseDesign,...(candidate.pattern?{appliedPattern:{sourceKey:patternSourceKey(draft.plan,activeZone,baseDesign,draft.surfaces),value:{...candidate.pattern,material:undefined}}}:{})};
      const pending={...draft.pendingDesigns};delete pending[activeZone.id];
      const nextDraft:Draft={...draft,tile:nextDesign.tile,layout:nextDesign.layout,pendingDesigns:pending,zoneDesigns:{...zoneDesigns,[activeZone.id]:nextDesign}};
      dispatch({type:'edit',draft:{...nextDraft,appliedPlans:{...draft.appliedPlans,[activeZone.id]:makeAppliedPlan(nextDraft,activeZone,nextDesign,origin)}}});
      setZoneResults(prev=>({...prev,[activeZone.id]:candidate}));setPreviewResult(undefined);setFailedZones(prev=>{const next={...prev};delete next[activeZone.id];return next;});setStatus('候选方案已应用。');
      return true;
    }catch(e){if(id===serial.current)setStatus(e instanceof Error?e.message:'应用失败，原方案保留。');return false;}finally{if(id===serial.current)setBusy(false);}
  }

  async function projectAction(action: 'save' | 'restore') {
    try {
      if (action === 'save') {
        const value = projectFile();
        storageQueue.current = storageQueue.current.catch(() => {}).then(() => persistProject(value));
        await storageQueue.current;
        savedContent.current = JSON.stringify(value);
        setSaveNotice('已保存');
        setStatus('已保存户型、全部铺贴区域、底图及校准。');
      } else {
        await storageQueue.current.catch(() => {});
        const value = activeProject.current?.file ?? await loadProject();
        if (!value) throw Error('未找到项目');
        applyProject(value);
        setStatus('已恢复完整项目，点击开始铺设重新计算。');
      }
    } catch { setStatus(action === 'save' ? '保存失败，旧记录保留；请导出项目备份。' : '项目无法恢复，当前设计未更改。'); }
  }

  function exportProjectJson() {
    const payload = JSON.stringify({ ...projectFile(), exportedAt: new Date().toISOString() });
    const blob = new Blob([payload], { type: 'application/json' });
    if (blob.size > projectFileSizeLimit) {
      setStatus('项目超过 30 MB 工程文件上限。请在副本中压缩底图或减少砖面资源后再导出。');
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${draft.plan.id || 'tessora-project'}.tessora.json`;
    link.click();
    URL.revokeObjectURL(url);
    setStatus('已导出 .tessora.json 工程文件。');
  }

  async function importProjectJson(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const originalId = activeProject.current?.id;
    try {
      if (file.size > projectFileSizeLimit) throw Error('项目文件超过当前30 MB导入上限。');
      const parsed = parseProjectFile(JSON.parse(await file.text()));
      const pendingOriginal = { ...projectFile(), draft: currentDraft.current };
      const name = file.name.replace(/(?:\.tessora)?\.json$/i, '').trim().slice(0, 120) || '导入项目';
      const importTask = storageQueue.current.catch(() => {}).then(async () => {
        if (activeProject.current?.id !== originalId) throw Error('当前项目已切换，请重新选择导入文件。');
        if (originalId && JSON.stringify(pendingOriginal) !== savedContent.current) {
          await persistProject(pendingOriginal);
        }
        const now = new Date().toISOString();
        const imported = await projectRepository.write({
          id: newLocalId(), name, file: parsed, createdAt: now, updatedAt: now, revision: 0,
        });
        const records = await projectRepository.list();
        setProjects(records);
        if (activeProject.current?.id !== originalId) return;
        activeProject.current = imported;
        savedContent.current = JSON.stringify(imported.file);
        applyProject(imported.file);
        setProductPage('studio');
        setSaveNotice('已保存到项目库');
        setStatus(`已导入项目文件「${file.name}」，并保存为独立项目。`);
      });
      storageQueue.current = importTask.catch(() => {});
      await importTask;
    } catch (error) {
      setStatus('导入失败：' + (error instanceof Error ? error.message : '文件格式无效。'));
    }
  }

  function handleUnderlayFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) { setStatus('底图超过当前20 MB上限，请先压缩。'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result ?? '');
      const img = new Image();
      img.onload = () => {
        const aspect = img.naturalHeight / Math.max(1, img.naturalWidth);
        const widthMm = 10000;
        setUnderlay({
          url,
          origin: [0, 0],
          widthMm,
          heightMm: Math.round(widthMm * aspect),
          opacity: 0.42,
          visible: true,
        });
        setFitTrigger(v => v + 1);
        setStatus('已载入参考底图（仅作视觉描摹参考，不代表真实尺寸，建议使用「两点校准」）。');
      };
      img.src = url;
    };
    reader.readAsDataURL(file);
  }

  async function restoreAppliedZones(restored:Draft) {
    const id = ++serial.current;
    setBusy(true);
    const failures:string[]=[];
    for (const zone of restored.zones ?? []) {
      const source=restored.appliedPlans?.[zone.id];
      if(!source)continue;
      try {
        const {current}=await runZoneStudio(source.plan,source.zone,source.design.tile,source.design.layout,false,source.design.focus);
        if(id!==serial.current)return;
        setZoneResults(previous=>({...previous,[zone.id]:restoreAppliedPattern(current,source.plan,source.zone,source.design,source.surfaces)}));
      } catch (error) {
        if(id!==serial.current)return;
        failures.push(`${zone.name??zone.id}：${error instanceof Error?error.message:'请检查范围。'}`);
      }
    }
    if(id===serial.current){setBusy(false);if(failures.length)setStatus('部分区域恢复失败，请重新计算：'+failures.join('；'));}
  }

  function history(type: 'undo' | 'redo') {
    const restored = type === 'undo' ? workspace.past.at(-1) : workspace.future[0];
    if (!restored) return;
    const sameLayout=restored.plan===draft.plan&&restored.appliedPlans===draft.appliedPlans
    cancelPending();
    if(!sameLayout)setZoneResults({});
    dispatch({ type });
    setMultiSelection([]);
    setSelection(null);
    setStatus('');
    if(!sameLayout)void restoreAppliedZones(restored);
  }

  const fixtureName = fixtures.find(item => item.id === fixtureId)?.name ?? '本地项目';
  const currentZoneResults = useMemo(() => Object.fromEntries(Object.entries(zoneResults).filter(([zoneId]) => {
    const saved = draft.appliedPlans?.[zoneId];
    return !saved || appliedPlanIsCurrent(saved, draft);
  })), [draft, zoneResults]);
  const canvasPreview = previewResult ?? gridPreviewResult;
  const visibleZoneResults = canvasPreview?.zoneId === activeZoneId
    ? { ...currentZoneResults, [activeZoneId]: canvasPreview }
    : currentZoneResults;
  const baselineResult = activeSnapshot && !lastValidReference ? currentZoneResults[activeZoneId] : undefined;
  const baselineCache = activeZone ? materialTextures[activeZone.id] : undefined;
  const baselineStock = useMemo(() => baselineResult && activeSnapshot && baselineCache?.layoutId === baselineResult.id
    && baselineCache.estimate.inputKey === materialInputKey(materialInputFor(baselineResult, activeSnapshot.surfaces, materialConditionsFor(activeSnapshot.design)))
      ? baselineCache.estimate.stockCount : undefined, [activeSnapshot, baselineCache, baselineResult]);
  const zoneTiles = Object.entries(visibleZoneResults).map(([zoneId, shown]) => {
    const cached=materialTextures[zoneId];
    const shownSurfaces=zoneId===activeZoneId&&previewResult?draft.surfaces:(draft.appliedPlans?.[zoneId]?draft.appliedPlans[zoneId].surfaces??null:draft.surfaces);
    const doorTiles = previewResult === shown ? shown.evaluations.find(metric => metric.metricId === 'doorway-full-tile')
      ?.evidence.filter(ref => ref.kind === 'tile').map(ref => ref.objectId) : undefined;
    const narrowComponents = previewResult === shown ? shown.evaluations.find(metric => metric.metricId === 'min-cut-envelope-width')
      ?.evidence.filter(ref => ref.kind === 'component').map(ref => ref.objectId) : undefined;
    return {zoneId,tile:shown.tile,tiles:shown.tiles,surfaces:shownSurfaces,assignments:shown.pattern?.assignments,doorwayFullTileIds:doorTiles,narrowComponents,
      materialEstimate:cached?.layoutId===shown.id&&cached.surfaceKey===surfaceRevision(shownSurfaces??undefined)?cached.estimate:undefined};
  });


  function openStudioStage(mode: StudioMode) {
    openTre(false);enterScene(false);
    if (productPage !== 'studio') setProductPage('studio');
    if (!activeProject.current) {
      showProjectForm();
      return;
    }
    if (studioMode !== mode) switchStudioMode(mode);
  }

  async function nameModeledRoom(roomId: string, previous: string) {
    const id = activeProject.current?.id;
    const label = await requestInteraction('房间名称', previous, '重命名房间');
    const latest = currentDraft.current;
    if (activeProject.current?.id !== id || label === undefined ||
      !latest.plan.rooms.some(room => room.id === roomId) || label.trim() === previous) return;
    commitDraft({
      ...latest,
      plan: { ...latest.plan, revision: newLocalId(), rooms: latest.plan.rooms.map(room =>
        room.id === roomId ? { ...room, name: label.trim() || undefined } : room) },
    });
  }

  const infoRooms = selectedRoom ? [selectedRoom] : draft.plan.rooms;
  const roomSummary = infoRooms.reduce((total, room) => {
    const area = (ring: readonly Point[]) => Math.abs(ring.reduce((sum, a, i) => {
      const b = ring[(i + 1) % ring.length]; return sum + a[0] * b[1] - b[0] * a[1];
    }, 0)) / 2;
    const perimeter = (ring: readonly Point[]) => ring.reduce((sum, a, i) => {
      const b = ring[(i + 1) % ring.length]; return sum + Math.hypot(a[0] - b[0], a[1] - b[1]);
    }, 0);
    return { area: total.area + area(room.boundary.outer) - room.boundary.holes.reduce((sum, hole) => sum + area(hole), 0),
      perimeter: total.perimeter + perimeter(room.boundary.outer) + room.boundary.holes.reduce((sum, hole) => sum + perimeter(hole), 0) };
  }, { area: 0, perimeter: 0 });

  return (
    <div className={'v14-app floating-app ' + (aiOpen && studioMode==='tiling' ? ' assistant-open ' : '') + studioMode + (!activeProject.current ? ' no-project' : '')}>
      <dialog ref={interactionRef} className="interaction-dialog" aria-labelledby="interaction-title"
        onCancel={event => { event.preventDefault(); finishInteraction(); }}>
        {interaction && <form onSubmit={event => { event.preventDefault(); finishInteraction(interaction.initial === undefined ? 'confirmed' : interactionInput.current?.value.trim()); }}>
          <h2 id="interaction-title">{interaction.title ?? (interaction.initial === undefined ? '确认操作' : '重命名项目')}</h2>
          {interaction.initial === undefined ? <p>{interaction.message}</p> :
            <label>{interaction.message}<input ref={interactionInput} autoFocus defaultValue={interaction.initial} required maxLength={120} /></label>}
          <div className="interaction-dialog-actions">
            <button type="button" autoFocus={interaction.initial === undefined} onClick={() => finishInteraction()}>取消</button>
            <button type="submit" className="primary">确认</button>
          </div>
        </form>}
      </dialog>
      <input ref={importInputRef} type="file" accept=".json,.tessora.json" hidden onChange={importProjectJson} />
      <nav className={`product-header ${productPage === 'studio' ? 'workflow-header' : ''}`} aria-label="产品导航">
        <button className="product-brand" title="返回工作台" onClick={()=>setProductPage('home')}><strong>Tessora<span>.</span></strong><small>序格</small></button>
        <div className="product-breadcrumb">{productPage==='studio' ? <>
          <button onClick={()=>{void projectRepository.list().then(setProjects);setProductPage('projects');}}>我的项目</button>
          <span>/</span>
          <span className="breadcrumb-project">{activeProject.current?.name || '新建设计'}</span>
          {activeProject.current && <span className={'save-pill' + (/失败|未保存/.test(saveNotice) ? ' is-warn' : '')} title={saveNotice}>{saveNotice.includes('正在自动保存') || saveNotice.includes('等待') ? '保存中…' : /失败/.test(saveNotice) ? '保存异常' : '已保存'}</span>}
        </> : null}</div>
        {((productPage === 'studio' && activeProject.current)) && (
          <div className="mode-switch workflow-tabs" role="tablist" aria-label="设计阶段">
            {stages.map(({id,name}) => {
              const selected = id === (inScene ? showTre ? 'render' : 'color' : studioMode);
              return <button key={id} type="button" role="tab" aria-selected={selected}
                aria-pressed={selected} onClick={()=>launchStage(id)}>{name}</button>;
            })}
          </div>
        )}
        {productPage==='studio' && activeProject.current && <div className="header-history" aria-label="历史操作">
          {!inScene&&studioMode==='spatial'&&scene&&<button onClick={toggleFurniture} aria-pressed={editingFurniture}>家具布局</button>}
          {!inScene&&studioMode==='spatial'&&<button aria-pressed={measure} onClick={()=>{switchCanvasTool('select');setMeasure(!measure)}}>{measure?'点两处 · 结束测量':'测量'}</button>}

          <button className="header-undo" title="撤销 (Ctrl+Z)" aria-label="撤销" disabled={!workspace.past.length} onClick={() => history('undo')}><StudioIcon name="undo" /></button>
          <button className="header-redo" title="重做 (Ctrl+Y)" aria-label="重做" disabled={!workspace.future.length} onClick={() => history('redo')}><StudioIcon name="redo" /></button>
        </div>}
        {productPage==='studio' && <button className="product-home-link" title="返回工作台" onClick={()=>setProductPage('home')}>工作台</button>}
        {productPage !== 'studio' && activeProject.current && (
          <button className="primary-pill" onClick={() => setProductPage('studio')}>继续设计</button>
        )}
      </nav>
      {productPage!=='studio' && <ProductPages key={productPage} activeName={activeProject.current?.name} onStage={queueStage} page={productPage} projects={projects} onNavigate={setProductPage} onCreate={showProjectForm}
        onManage={(action,project)=>void manageProject(action,project)} onImport={()=>importInputRef.current?.click()} />}
      <div className="workbench-shell" data-panel={panelVisible} hidden={productPage!=='studio'}>

      {inScene&&!draft.plan.rooms.length&&<section className="empty-preview">
        <h2>{showTre?'渲染出图':'色彩搭配'} · 暂无房间</h2><p>请先绘制一个闭合房间。</p>
        <button className="primary" onClick={()=>openStudioStage('spatial')}>去绘制房间</button>
      </section>}
      {inScene&&draft.plan.rooms.length>0&&<button type="button" className="panel-switch" aria-expanded={panelVisible}
        onClick={()=>showPanel(!panelVisible)}>{panelVisible?'收起面板':'工具与属性'}</button>}
      {inScene&&scene&&draft.plan.rooms.length>0&&<Suspense fallback={<p>加载白模…</p>}><Studio3D tre={showTre&&activeProject.current?{project:{id:activeProject.current.id,name:activeProject.current.name},back:()=>openTre(false),save:()=>void projectAction('save')}:undefined} history={history} scene={scene} recommendations={recommendations} initialRoom={(editingFurniture&&furniture.item?draft.plan.rooms.find(r=>inside([furniture.item.x,furniture.item.y],r.boundary)):selectedRoom)?.id} draft={draft} layers={Object.entries(currentZoneResults).map(([zoneId,result])=>({zoneId,tile:result.tile,materialEstimate:materialTextures[zoneId]?.layoutId===result.id&&materialTextures[zoneId]?.surfaceKey===surfaceRevision(draft.appliedPlans?.[zoneId]?.surfaces)?materialTextures[zoneId].estimate:undefined,tiles:result.tiles,surfaces:draft.appliedPlans?.[zoneId]?.surfaces,assignments:result.pattern?.assignments}))} change={changeScene}/></Suspense>}
      <main inert={inScene} className="studio">
        {activeProject.current && <div className="left-stack">
          <section className="left-panel-card">
            <div className="panel-head">
              <h2>空间</h2>
              <div className="panel-head-actions">
                <button title="新建项目" aria-label="新建项目" onClick={showProjectForm}><StudioIcon name="plus" /></button>
                <div className="project-row-menu" ref={projectMenuRef}>
                  <button className="project-menu-trigger" aria-label="项目操作" aria-expanded={projectMenuOpen} aria-haspopup="menu" onClick={event => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    setProjectMenuPosition({top: Math.min(rect.bottom + 8, window.innerHeight - 120), left: Math.max(12, Math.min(rect.right - 190, window.innerWidth - 202))});
                    setProjectMenuOpen(value => !value);
                  }}><span className="menu-dots" aria-hidden="true"><i/><i/><i/></span></button>
                  {projectMenuOpen && createPortal(<div className="project-context-menu" role="menu" aria-label="当前项目操作"
                    style={{top:projectMenuPosition.top,left:projectMenuPosition.left,maxHeight:window.innerHeight-projectMenuPosition.top-16}}
                    onClick={event => { if ((event.target as HTMLElement).closest('button')) setProjectMenuOpen(false); }}>
                    <button role="menuitem" onClick={() => { void projectRepository.list().then(setProjects); setProductPage('projects'); }}>项目库</button>
                    <button role="menuitem" onClick={() => { if (activeProject.current) void manageProject('rename', activeProject.current); }}>重命名</button>
                    <button role="menuitem" onClick={() => { if (activeProject.current) void manageProject('copy', activeProject.current); }}>复制</button>
                    <button role="menuitem" onClick={() => void projectAction('save')}>保存</button>
                    {studioMode==='spatial'&&draft.plan.rooms.length>0&&<button role="menuitem" onClick={()=>{if(!exportDrawing())setStatus('请先检查墙体与门窗，或等待几何引擎就绪。')}}>平面图 SVG · 1∶50</button>}
                    <button role="menuitem" onClick={exportProjectJson}>导出</button>
                    <button role="menuitem" onClick={() => importInputRef.current?.click()}>导入</button>
                    <button role="menuitem" className="project-delete-action" onClick={() => { if (activeProject.current) void manageProject('delete', activeProject.current); }}>删除项目</button>
                  </div>, document.body)}
                </div>
              </div>
            </div>
            {projectManagerOpen && <section className="section" role="dialog" aria-label="项目库">
              <button onClick={() => setProjectManagerOpen(false)}>关闭项目库</button>
              <p className="muted">项目保存在当前浏览器和网站来源中。清除网站数据会丢失项目，请定期导出备份。</p>
              {projects.map(project => <article key={project.id} className="section">
                <strong>{project.name}</strong><p>{new Date(project.updatedAt).toLocaleString()} {project.deletedAt ? '回收站' : ''}</p>
                {project.deletedAt ? <><button onClick={() => void manageProject('restore', project)}>恢复</button><button onClick={() => void manageProject('purge', project)}>永久删除</button></>
                : <>{(['open', 'rename', 'copy', 'delete'] as const).map((action, index) => <button key={action} onClick={() => void manageProject(action, project)}>{['打开', '重命名', '复制', '删除'][index]}</button>)}</>}
              </article>)}
            </section>}

            {studioMode==='spatial' && !projectFormOpen && <FloorPlanPanel workspace={workspace} apply={proposal=>{
              const applied=generatedDraft(draft,proposal,newLocalId());
              rememberProposal(applied.plan,proposal);
              commitDraft(applied);
              switchCanvasTool('select');
              const focus = {kind:'room' as const, id:proposal.plan.rooms[0].id};
              setSelection(focus);
              setMultiSelection([focus]);
              setVertexDragDraft(undefined);
              setFitTrigger(v=>v+1);
              setStatus('已应用户型，可拖动共墙调整房间。');
            }}/>}
            {/失败|未保存/.test(saveNotice) && <p className="warn-text" role="status">{saveNotice}</p>}
            {draft.plan.rooms.length > 0 && <details className="project-tree" open>
              <summary>{draft.plan.rooms.length} 个房间</summary>

              {studioMode === 'tiling' && draft.plan.rooms.length > 0 && (
                <div className="left-zone-actions">
                  {draft.plan.rooms.length > 1 && <button type="button" onClick={() => selectRoomsForTiling(draft.plan.rooms.map(room => room.id), true)}>选择全部房间</button>}
                  <button type="button" onClick={createNewZone}>＋ 圈定新房间</button>
                </div>
              )}
              <nav className="space-list" aria-label="当前项目的房间">

                {draft.plan.rooms.map((room, index) => <div className="project-room-row" key={room.id}><button
                  aria-pressed={multiSelection.some(item => item.kind === 'room' && item.id === room.id)}
                  onClick={() => {
                    if (studioMode === 'tiling') selectRoomsForTiling([room.id]);
                    else { setSelection({ kind: 'room', id: room.id }); setMultiSelection([{kind:'room', id:room.id}]); setVertex(0); }
                  }}>{room.name || '围合空间 ' + (index + 1)}</button>
                  <details className="room-overflow"><summary aria-label={(room.name || '房间') + '操作'}><span className="menu-dots" aria-hidden="true"><i/><i/><i/></span></summary>
                    <div className="room-overflow-menu">
                      {studioMode === 'spatial' && <button type="button" onClick={event => {
                        event.currentTarget.closest('details')?.removeAttribute('open');
                        void nameModeledRoom(room.id, room.name ?? '');
                      }}>重命名房间</button>}
                      <button type="button" className="room-delete-action" onClick={() => void deleteSelectedObjects([{kind: 'room', id: room.id}])}>删除房间</button>
                    </div>
                  </details>
                </div>)}
              </nav>
            </details>}
            {draft.plan.rooms.length > 0 && <div className="left-panel-footer">
              <p className="space-facts-inline">
                <span>面积 <strong>{areaFormatter.format(roomSummary.area / 1e6)} m²</strong></span>
                <span>周长 <strong>{areaFormatter.format(roomSummary.perimeter / 1000)} m</strong></span>
              </p>
            </div>}
          </section>
        </div>}
        <section className="canvas-area" aria-label="空间画布"
          onPointerDownCapture={event => { if (!activeProject.current && !(event.target as HTMLElement).closest('.project-create-center')) { event.preventDefault(); event.stopPropagation(); } }}
          onClickCapture={event => { if (!activeProject.current && !(event.target as HTMLElement).closest('.project-create-center')) { event.preventDefault(); event.stopPropagation(); } }}>
          {(!activeProject.current || projectFormOpen) && <div className="project-create-center">
            {!projectFormOpen && <div className="welcome-card">
              <h2>开始你的空间设计</h2>
              <p className="muted">创建项目即可绘制户型、配置瓷砖规格与铺贴算法。</p>
              <div className="welcome-actions">
                <button className="primary" disabled={!storageReady} onClick={showProjectForm}>创建项目</button>
                <button type="button" disabled={!storageReady} onClick={() => importInputRef.current?.click()}>导入项目</button>
              </div>
            </div>}
            {projectFormOpen && <form className="project-create-form" onSubmit={event => { event.preventDefault(); void createProject(); }}>
              <h2>新建设计项目</h2>
              <label>项目名称<input autoFocus value={projectName} maxLength={120} placeholder="例如：我的住宅" onChange={event => setProjectName(event.target.value)} disabled={creatingProject} /></label>

              <div className="project-create-actions">
                <button type="submit" className="primary" disabled={!storageReady || creatingProject}>{creatingProject ? '正在创建…' : '创建项目'}</button>
                {!activeProject.current && <button type="button" disabled={creatingProject} onClick={() => importInputRef.current?.click()}>导入文件</button>}
                {activeProject.current && <button type="button" disabled={creatingProject} onClick={() => setProjectFormOpen(false)}>取消</button>}
              </div>
              {projectFormError && <p className="warn-text" role="alert">{projectFormError}</p>}
            </form>}
          </div>}
          {activeProject.current && !projectFormOpen && studioMode === 'spatial' && draft.plan.rooms.length === 0 && draft.plan.walls.length === 0 && (!drawing || drawing.points.length === 0) && (
            <div className="canvas-empty-hint">
              <strong>点击画布画墙</strong>
              <span>或输入房间尺寸</span>
            </div>
          )}
          <div className="tool-rail" role="group" aria-label="画布工具">
              {studioMode === 'spatial' ? (
                <>
                  <button aria-pressed={toolMode === 'select'} onClick={() => switchCanvasTool('select')} aria-label="选取" title="选取 (V)"><StudioIcon name="select" /></button>
                  <button aria-pressed={toolMode === 'pan'} onClick={() => switchCanvasTool('pan')} aria-label="平移" title="平移 (H)"><StudioIcon name="pan" /></button>
                  <button aria-pressed={marqueeMode} onClick={() => { switchCanvasTool('select'); setMarqueeMode(true); }} aria-label="框选" title="框选"><StudioIcon name="marquee" /></button>
                  <span className="tool-divider" aria-hidden="true" />
                  <button aria-pressed={toolMode === 'wall'} onClick={() => switchCanvasTool('wall')} aria-label="画墙体" title="画墙体 (W)"><StudioIcon name="wall" /></button>
                  <button aria-pressed={toolMode === 'opening'} onClick={() => switchCanvasTool('opening')} aria-label="放门洞" title="放门洞 (D)"><StudioIcon name="door" /></button>
                  <button aria-pressed={toolMode === 'window'} onClick={() => switchCanvasTool('window')} aria-label="放窗户" title="放窗户"><StudioIcon name="window" /></button>
                  <button aria-pressed={toolMode === 'column'} onClick={() => switchCanvasTool('column')} aria-label="放柱子" title="放柱子 (C)"><StudioIcon name="column" /></button>
                  <button aria-pressed={toolMode === 'exclusion'} onClick={() => switchCanvasTool('exclusion')} aria-label="排除区" title="排除区"><StudioIcon name="exclude" /></button>
                </>
              ) : (
                <>
                  <button aria-pressed={toolMode === 'select'} onClick={() => switchCanvasTool('select')} aria-label="选房间" title="选房间 (V)"><StudioIcon name="select" /></button>
                  <button aria-pressed={toolMode === 'pan'} onClick={() => switchCanvasTool('pan')} aria-label="平移" title="平移 (H)"><StudioIcon name="pan" /></button>
                  <button aria-pressed={marqueeMode} onClick={() => { switchCanvasTool('select'); setMarqueeMode(true); }} aria-label="框选" title="框选"><StudioIcon name="marquee" /></button>
                  <span className="tool-divider" aria-hidden="true" />
                  <button aria-pressed={toolMode === 'zone-rect'} onClick={() => { setRedrawZoneId(null); switchCanvasTool('zone-rect'); }} aria-label="画铺贴矩形" title="画铺贴矩形"><StudioIcon name="rectangle" /></button>
                  <button aria-pressed={toolMode === 'zone-poly'} onClick={() => { setRedrawZoneId(null); switchCanvasTool('zone-poly'); }} aria-label="画铺贴多边形" title="画铺贴多边形"><StudioIcon name="polygon" /></button>
                </>
              )}
              <span className="tool-divider" aria-hidden="true" />
              <button disabled={!selection && !multiSelection.length} onClick={() => void deleteSelectedObjects()} aria-label="删除所选" title="删除所选 (Del)"><StudioIcon name="trash" /></button>
              <button onClick={() => setFitTrigger(v => v + 1)} aria-label="适配视图" title="适配视图 (F)"><StudioIcon name="fit" /></button>
          </div>
          <div className="canvas-tools" role="group" aria-label="绘制工具">
            <div className="canvas-tool-row">
              {drawing && drawing.kind === 'wall' && drawing.points.length >= 2 && (
                <button className="primary tool-text-btn" onClick={() => finishDrawing(drawing)}>结束当前墙链</button>
              )}
              {drawing && (drawing.kind === 'net-poly' || drawing.kind === 'exclusion' || drawing.kind === 'zone-poly') && (
                <button className="primary tool-text-btn" disabled={busy || drawing.points.length < 3} onClick={() => finishDrawing(drawing)}>{drawing.kind === 'zone-poly' ? '确认房间边界' : '完成绘制'}</button>
              )}
              {drawing && drawing.points.length > 0 && (
                <button className="tool-text-btn" onClick={() => { setDrawing({ kind: drawing.kind, points: [] }); setLengthInput(''); }}>清空草稿</button>
              )}
              {drawing && drawing.points.length > 0 && drawing.kind !== 'calibrate' && (
                <form className="length-entry" onSubmit={submitNumericLength}>
                  <input
                    className="mini-num"
                    aria-label="输入边长（毫米）"
                    placeholder="边长 mm"
                    value={lengthInput}
                    onChange={e => setLengthInput(e.target.value)}
                  />
                  <button type="submit">落点</button>
                </form>
              )}
            </div>
            <button className="assist-toggle" aria-expanded={showAssist} aria-controls="drawing-assist-options"
              onClick={() => setShowAssist(value => !value)} title="绘图辅助">
              <StudioIcon name="settings" /><span>辅助</span>
            </button>
            <div className="canvas-subbar" id="drawing-assist-options" hidden={!showAssist}>
              <datalist id="wall-thickness-options">
                {[100, 120, 150, 180, 200, 240, 300].map(value => <option key={value} value={value}>{value} 毫米</option>)}
              </datalist>
              <label className="chip"><input type="checkbox" checked={snapOptions.endpoint} onChange={e => setSnapOptions(s => ({ ...s, endpoint: e.target.checked }))} />端点捕捉</label>
              <label className="chip"><input type="checkbox" checked={snapOptions.edge} onChange={e => setSnapOptions(s => ({ ...s, edge: e.target.checked }))} />边线捕捉</label>
              <label className="chip"><input aria-label="自动识别垂直" type="checkbox" checked={snapOptions.perpendicular ?? true} onChange={e => setSnapOptions(s => ({ ...s, perpendicular: e.target.checked }))} />垂直识别</label>
              <label className="chip"><input type="checkbox" checked={snapOptions.ortho} onChange={e => setSnapOptions(s => ({ ...s, ortho: e.target.checked }))} />对齐辅助</label>
              {studioMode === 'spatial' && toolMode === 'wall' && (
                <label className="chip wall-thickness-choice">墙厚 <input aria-label="绘制墙厚（毫米）" list="wall-thickness-options" className="mini-num" type="number" min="1" step="any" value={defaultWallThickness} onChange={e => {
                  const value = Number(e.target.value);
                  if (Number.isFinite(value) && value > 0) setDefaultWallThickness(value);
                }} /> 毫米</label>
              )}
              {studioMode === 'spatial' && toolMode === 'window' && (
                <label className="chip">窗宽 <input className="mini-num" type="number" min="1" value={windowWidth} onChange={e => setWindowWidth(Number(e.target.value) || 1500)} /> mm</label>
              )}
              {studioMode === 'spatial' && toolMode === 'opening' && (
                <label className="chip">门洞宽 <input className="mini-num" type="number" min="100" value={defaultDoorWidth} onChange={e => setDefaultDoorWidth(Number(e.target.value) || 900)} /> mm</label>
              )}
            </div>

          </div>
          {studioMode === 'tiling' && viewingCandidate && previewResult && (
            <div className="canvas-preview-bar" role="region" aria-label="候选预览操作">
              <span>正在预览{candidatePreview?.origin === 'assistant' ? ' AI 推荐方案' : '优化候选方案'}</span>
              <button type="button" onClick={() => setPreviewResult(undefined)}>退出预览</button>
              <button type="button" className="primary" disabled={busy} onClick={() => void applyCandidate(previewResult, candidatePreview?.origin ?? 'optimization')}>确认应用</button>
            </div>
          )}
          <PlanPreview editor={editingFurniture?furniture:undefined} furniture={furniture.items} measure={measure&&studioMode==='spatial'&&toolMode==='select'} paper={studioMode==="spatial"?draft.details??noDetails:undefined}
            surfaces={draft.surfaces}
            plan={displayDraft.plan}
            name={fixtureName}
            selected={selection}
            selections={multiSelection}
            marqueeMode={marqueeMode}
            onBoxSelect={(items, additive) => {
              const allowed = items.filter(item => studioMode === 'spatial' ? item.kind !== 'zone' : item.kind === 'zone');
              setMultiSelection(previous => additive ? [...previous, ...allowed.filter(item => !previous.some(existing => existing.kind === item.kind && existing.id === item.id))] : allowed);
              setSelection(allowed[0] ?? null);
            }}
            activeZoneId={activeZoneId}
            zones={zones}
            zoneTiles={zoneTiles}
            narrowThresholdMm={narrowThreshold}
            toolMode={activeProject.current ? toolMode : 'select'}
            drawing={activeProject.current ? drawing?.points : undefined}
            snapOptions={snapOptions}
            underlay={underlay}
            fitTrigger={fitTrigger}
            zoomStep={zoomStep}
            onHoverPoint={setHoverPoint}
            onAdd={appendPoint}
            onPlaceOpening={handlePlaceOpeningOnCanvas}
            onWallDrag={studioMode==='spatial' ? (id,delta,phase)=>{
              const plan=phase==='cancel'?undefined:dragSharedWall(draft.plan,id,delta,newLocalId());
              setVertexDragDraft(phase==='move' && plan?{...draft,plan}:undefined);
              if (phase==='end') {
                if (plan) applyPlanChange(plan);
                else setStatus('无法移动，请检查墙体方向和门窗净距。');
              }
            }:undefined}
            onOpeningDrag={studioMode === 'spatial' ? moveOpening : undefined}
            onSelect={next => {
              setMultiSelection(previous => {
                if (!next) return [];
                if (!shiftSelection.current) return [next];
                const list = previous.length ? previous : selection ? [selection] : [];
                return list.some(item => item.kind === next.kind && item.id === next.id)
                  ? list.filter(item => item.kind !== next.kind || item.id !== next.id) : [...list, next];
              });
              setSelection(next);
              setPropertiesOpen(true);
              setVertex(0);
              if (next?.kind === 'zone') selectZone(next.id);
              else if (next?.kind === 'room' && studioMode === 'tiling') {
                selectRoomsForTiling([next.id]);
              }
            }}
            onVertex={setVertex}
            onVertexDrag={handleVertexDrag}
            onGridDrag={moveGrid}
          />

          <div className="canvas-footer">
            <div className="canvas-footer-left">
              {studioMode === 'tiling' && activeZone && <output className="canvas-plan-source" aria-live="polite">
                {candidatePreview ? (candidatePreview.origin === 'assistant' ? 'AI 方案 · 预览中' : '优化方案 · 预览中')
                  : gridPreviewResult ? '起铺点 · 调整中'
                  : !activeResult || lastValidReference ? '待计算铺贴'
                  : activeSnapshot?.origin === 'assistant' ? 'AI 方案 · 已应用'
                  : activeSnapshot?.origin === 'optimization' ? '优化方案 · 已应用'
                  : activeSnapshot?.origin === 'manual' ? '手动方案 · 已应用' : '已应用方案'}
              </output>}
              <span className="canvas-hint-text">
                {toolMode === 'wall' && '依次点击墙角闭合房间，也可直接输入数字 + 回车定长'}
                {toolMode === 'window' && '点击墙体放置窗户，Esc 退出'}
                {toolMode === 'opening' && '点击墙体放置门洞，Esc 退出'}
                {toolMode === 'column' && '点击画布放置柱子，Esc 退出'}
                {(toolMode === 'net-rect' || toolMode === 'zone-rect') && (toolMode === 'zone-rect' ? '对角拉出铺贴矩形区域，靠近墙边可吸附' : '对角拉出轮廓，再核对尺寸')}
                {(toolMode === 'net-poly' || toolMode === 'zone-poly' || toolMode === 'exclusion') && (toolMode === 'zone-poly' ? '逐点勾画铺贴范围，完成后点击「确认房间边界」' : '逐点绘制轮廓，完成后点击「完成绘制」')}
                {toolMode === 'calibrate' && '点击底图两点以校准真实比例尺'}
                {toolMode === 'pan' && '拖动画布平移，滚轮缩放'}
                {editingFurniture && '拖动家具 · Shift 多选 · Alt 暂停吸附'}
                {!editingFurniture && toolMode === 'select' && (studioMode === 'tiling' && activeResult
                  ? '拖动砖面可平移起铺点，点击空白处恢复设置'
                  : '选中对象以编辑')}
              </span>
            </div>
            {activeProject.current && <div className="canvas-zoom-bar" aria-label="画布缩放">
              <button type="button" aria-label="缩小画布" title="缩小" onClick={() => setZoomStep(s => ({ id: s.id + 1, factor: 1.2 }))}><StudioIcon name="zoomOut" /></button>
              <button type="button" aria-label="适配居中" title="适配视图 (F)" onClick={() => setFitTrigger(v => v + 1)}>适配</button>
              <button type="button" aria-label="放大画布" title="放大" onClick={() => setZoomStep(s => ({ id: s.id + 1, factor: 1 / 1.2 }))}><StudioIcon name="zoomIn" /></button>
              <span className="unit-pill">mm</span>
            </div>}
          </div>
          <output className={'floating-status' + (statusIsError ? ' is-warning' : '')} aria-live="polite">
            {status && <><span>{status}</span>{statusIsError && <button type="button" className="status-dismiss" aria-label="关闭提示" onClick={() => setStatus('')}>×</button>}</>}
          </output>
        </section>

        {activeProject.current && !propertiesOpen && !aiOpen && (
          <div className="inspector-reopen-bar">
            <button type="button" onClick={() => setPropertiesOpen(true)}>
              <StudioIcon name="panel" /><span>{studioMode === 'spatial' ? '属性与建房' : '铺贴设置'}</span>
            </button>
            {studioMode === 'tiling' && <button type="button" className="ai-launch" onClick={() => setAiOpen(true)}>
              <StudioIcon name="sparkle" /><span>设计助手</span>
            </button>}
          </div>
        )}
        {activeProject.current && studioMode === 'tiling' && <aside className="copilot-overlay" aria-label="设计助手" hidden={!aiOpen}>
          <DesignSidebarTabs assistant onChange={setAiOpen} onClose={() => setAiOpen(false)} />
          {activeZone ? <DesignCopilotPanel key={JSON.stringify([activeProject.current?.id, draft.plan.id, activeZone.id])}
            draft={draft} zone={activeZone} design={activeDesign} busy={busy} active={aiOpen}
            onPreview={previewAssistant} onApply={candidate => applyCandidate(candidate, 'assistant')} onApplySurface={applyGeneratedSurface}
            onRecord={entry => setAssistantHistory(history => [...history, entry].slice(-20))} />
            : <p>请先选择铺贴区域。</p>}
        </aside>}
        {activeProject.current && <div className="inspector-stack" hidden={!propertiesOpen || (aiOpen && studioMode==='tiling')}>
        <ScrollFrame>
        {studioMode==='tiling' && <DesignSidebarTabs assistant={false} onChange={setAiOpen} launchClass={propertiesOpen && !aiOpen} onClose={() => setPropertiesOpen(false)} />}
        <aside className={'inspector' + (propertiesOpen ? ' is-open' : '')} aria-label="参数与设计结果" hidden={!propertiesOpen}>
          {studioMode === 'spatial' && (
            <div className="inspector-header">
              <h1>{editingFurniture?'家具布局':selectedWall ? '墙体' : selectedOpening ? ('sillMm' in selectedOpening ? '窗户' : '门洞') : selectedColumn ? '柱子' : selectedRoom ? '房间' : '新建房间'}</h1>
              <button className="close-panel" aria-label="关闭属性" title="关闭属性" onClick={() => {furniture.reset();setPropertiesOpen(false)}}>×</button>
            </div>
          )}
          {conflicts.length > 0 && (
            <div className="conflict-box" role="alert">
              <strong>空间冲突提示</strong>
              <ul>{conflicts.map((item, i) => <li key={i}>{item.message}</li>)}</ul>
              {conflicts.some(item => item.code === 'room-overlap') && (
                <button
                  type="button"
                  style={{ marginTop: 8 }}
                  onClick={async () => {
                    try {
                      const focusId = selection?.kind === 'room' ? selection.id : undefined;
                      const resolved = await resolvePlanRoomConflicts(draft.plan, newLocalId(), newLocalId, focusId);
                      applyPlanChange(resolved.plan, focusId);
                      setStatus('已通过布尔裁切消除房间重叠。');
                    } catch (error) {
                      setStatus('布尔裁切失败：' + (error instanceof Error ? error.message : '请重试'));
                    }
                  }}
                >
                  布尔裁切消除重叠
                </button>
              )}
            </div>
          )}

          {editingFurniture?furniture.panel():studioMode === 'spatial' ? (
            <>
              {(selectedRoom||selectedOpening||selectedColumn)&&(()=>{
                const id=(selectedOpening??selectedColumn??selectedRoom)!.id, info=draft.details?.[id]??{}
                const update=(value:typeof info)=>commitDraft({...draft,details:{...draft.details,[id]:{...info,...value}}})
                const field=(key:'height'|'base'|'frame',label:string,n:number,min:number,max:number)=><label>{label} mm {info[key]===undefined?'· 估计':''}<input key={id+key+info[key]} type="number" min={min} max={max} defaultValue={info[key]??n} onBlur={e=>{if(e.target.value&&e.target.checkValidity())update({[key]:+e.target.value});else e.target.value=String(info[key]??n)}}/></label>
                return <div className="elevation">{selectedColumn?field('height','柱高',2800,10,12000):selectedOpening?<>{field('frame','框宽',45,5,150)}
                  {'sillMm' in selectedOpening?<button onClick={()=>update({casement:!info.casement})}>{info.casement?'双扇平开窗':'固定窗'} · 切换</button>:field('height','门高',2100,300,8000)}
                  {(!('sillMm' in selectedOpening)||info.casement)&&<><button onClick={()=>update({flip:!info.flip})}>内外换向</button><button onClick={()=>update({reverse:!info.reverse})}>左右换向</button></>}</>:<>{field('height','层高',2800,500,12000)}{field('base','地面标高',0,-5000,5000)}</>}</div>
              })()}
              <HybridRoomForm
                key={(selectedRoom?.id ?? 'none') + ':' + (selectedWall?.id ?? '') + ':' + (selectedOpening?.id ?? '') + ':' + draft.plan.revision}
                plan={draft.plan}
                room={selectedRoom}
                wall={selectedWall}
                opening={selectedOpening}
                connection={selectedConnection}
                column={selectedColumn}
                defaultWallThickness={defaultWallThickness}
                makeId={newLocalId}
                onError={setStatus}
                onApply={(nextPlan, roomId) => {
                  if (detectPlanConflicts(nextPlan).some(item => item.code === 'room-overlap')) {
                    void resolvePlanRoomConflicts(nextPlan, newLocalId(), newLocalId, roomId)
                      .then(resolved => {
                        applyPlanChange(resolved.plan, roomId);
                        switchCanvasTool('select');
                        setStatus('已通过布尔裁切自动消除房间重叠。');
                      })
                      .catch(() => {
                        applyPlanChange(nextPlan, roomId);
                        switchCanvasTool('select');
                      });
                    return;
                  }
                  applyPlanChange(nextPlan, roomId);
                  switchCanvasTool('select');
                }}
              />

              {targetShape && selectedVertex && !selectedColumn && !(selection?.kind === 'room' && selectedRoom?.wallBoundary) && (
                <form className="section" onSubmit={updateVertexForm} key={selection?.id + ':' + vertex + ':' + selectedVertex.join(',')}>
                  <h2>顶点坐标</h2>
                  <label>当前顶点<select value={vertex} onChange={event => setVertex(Number(event.target.value))}>
                    {targetShape.outer.map((_, i) => <option key={i} value={i}>顶点 {i + 1}</option>)}
                  </select></label>
                  <div className="fields">
                    <label>X（mm）<input name="x" type="number" step="any" required defaultValue={selectedVertex[0]} /></label>
                    <label>Y（mm）<input name="y" type="number" step="any" required defaultValue={selectedVertex[1]} /></label>
                  </div>
                  <div className="run-actions"><button type="submit">应用坐标</button></div>
                </form>
              )}

              {!selectedWall && !selectedOpening && !selectedColumn && (
                <details className="section quiet-fold">
                  <summary>底图导入与校准</summary>
                  <p className="muted">导入户型图作描摹参考，不代表真实尺寸。</p>
                  <div className="run-actions">
                    <button type="button" onClick={() => underlayInputRef.current?.click()}>选择图片底图</button>
                    <input ref={underlayInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" hidden onChange={handleUnderlayFile} />
                    {underlay && (
                      <button type="button" onClick={() => setUnderlay({ ...underlay, visible: !underlay.visible })}>
                        {underlay.visible ? '隐藏底图' : '显示底图'}
                      </button>
                    )}
                  </div>
                  {underlay && (
                    <div className="subform">
                      <div className="fields">
                        <label>校准长度（mm）
                          <input type="number" min="1" value={calibrateDistanceMm} onChange={e => setCalibrateDistanceMm(Number(e.target.value) || 1000)} />
                        </label>
                        <label>透明度
                          <input type="range" min="0.1" max="0.9" step="0.05" value={underlay.opacity} onChange={e => setUnderlay({ ...underlay, opacity: Number(e.target.value) })} />
                        </label>
                      </div>
                      <div className="run-actions">
                        <button type="button" onClick={() => switchCanvasTool('calibrate')}>两点校准</button>
                        <button type="button" onClick={() => setUnderlay(undefined)}>移除</button>
                      </div>
                    </div>
                  )}
                </details>
              )}

              {draft.plan.rooms.length > 0 && (
                <div className="section">
                  <button className="primary" style={{ width: '100%' }} onClick={() => switchStudioMode('tiling')}>
                    进入铺贴设计 →
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <section className="panel-step-card step-scope">
                <div className="step-head">
                  <h2>铺贴范围</h2>
                  <span className="step-meta">
                    {activeZone ? `${activeZone.roomIds.length} 间` : '未选'}
                  </span>
                </div>
                <ZonePanel
                  plan={draft.plan}
                  zones={zones}
                  activeZoneId={activeZoneId}
                  sharedOffset={activeDesign.layout.offsetMm}
                  modeEvidence={activeResult?.modeEvidence}
                  onSelectZone={selectZone}
                  onCreateZone={createNewZone}
                  onUpdateZone={updateZone}
                  onDeleteZone={deleteZone}
                  onDrawZoneBoundary={mode => {
                    if (activeZone) setRedrawZoneId(activeZone.id);
                    switchCanvasTool(mode);
                  }}
                />
              </section>

              <section className="panel-step-card step-tile">
                <div className="step-head">
                  <h2>瓷砖条件</h2>
                  <span className="step-meta">{Number.isFinite(shownTileWidth) ? shownTileWidth : formDesign.tile.widthMm}×{Number.isFinite(shownTileHeight) ? shownTileHeight : formDesign.tile.heightMm} mm</span>
                </div>
                {parametersPending && (
                  <p className="pending-parameters" role="status">
                    {activeZone && draft.pendingDesigns?.[activeZone.id]
                      ? (failedZones[activeZone.id] ? '上次计算未成功（待算），尚未替换已应用方案。' : '参数待算，尚未应用；图面仍对应此前方案。')
                      : '参数已修改，尚未应用；请点击重新计算。'}
                  </p>
                )}
                <form ref={tilingFormRef} id="tiling-settings" onSubmit={calculateForm} className="tiling-settings-form" key={formKey} onChange={event => trackParameterEdits(event.currentTarget)}>
                  <div className="preset-row" aria-label="常用瓷砖规格">
                    {([[600, 600], [800, 800], [600, 1200], [300, 600]] as const).map(([w, h]) => (
                      <button key={`${w}x${h}`} type="button" className="preset-chip"
                        aria-pressed={shownTileWidth === w && shownTileHeight === h}
                        onClick={() => applyTilePreset(w, h)}>{w}×{h}</button>
                    ))}
                  </div>
                  <div className="inline-size-group">
                    <span className="inline-group-label">砖尺寸（mm）</span>
                    <div className="inline-size-row">
                      <input aria-label="砖宽（mm）" name="width" type="number" min="0.01" step="any" required defaultValue={formDesign.tile.widthMm} />
                      <span className="inline-sep" aria-hidden="true">×</span>
                      <input aria-label="砖长（mm）" name="height" type="number" min="0.01" step="any" required defaultValue={formDesign.tile.heightMm} />
                    </div>
                  </div>
                  <div className="fields">
                    <label>砖缝（mm）<input name="joint" type="number" min="0" step="any" required defaultValue={formDesign.layout.jointMm} /></label>
                    <label>铺贴方式<select name="pattern" defaultValue={formDesign.layout.pattern}><option value="straight">正铺</option><option value="staggered">错缝铺设</option></select></label>
                  </div>
                  <label hidden={selectedPattern !== 'staggered'}>错缝比例（%）<input name="staggerPercent" aria-label="错缝比例（百分比）" type="number" min="0.001" max="99.999" step="any" list="stagger-presets" required={selectedPattern === 'staggered'} disabled={selectedPattern !== 'staggered'} defaultValue={(formDesign.layout.staggerRatio??.5)*100}/><datalist id="stagger-presets"><option value="50">二分之一错缝</option><option value="33.33333333333333">三分之一错缝</option><option value="25">四分之一错缝</option></datalist></label>
                  <div className="inline-angle-row">
                    <span className="inline-group-label">角度</span>
                    <div className="angle-presets">
                      {([0, 45, 90] as const).map(deg => (
                        <button key={deg} type="button" aria-pressed={shownAngle === deg} onClick={() => applyAnglePreset(deg)}>{deg}°</button>
                      ))}
                    </div>
                    <input className="angle-num-input" name="direction" aria-label="铺贴角度" type="number" step="any" required list="angle-presets" defaultValue={((formDesign.layout.angleDegrees % 360) + 360) % 360}/>
                    <datalist id="angle-presets"><option value="0"/><option value="45"/><option value="90"/><option value="135"/></datalist>
                  </div>
                </form>
                <SurfacePanel key={JSON.stringify([draft.plan.id,activeDesign.tile])} project={draft.surfaces} tile={activeDesign.tile} busy={busy}
                  onChange={surfaces=>{if(currentDraft.current.plan.id===draft.plan.id){setCandidates([]);setPreviewResult(undefined);commitDraft({...currentDraft.current,surfaces});}}}/>
              </section>

              {(activeResult || (draft.plan.rooms.length > 1 && Object.keys(zoneResults).length > 0)) && <section className="panel-step-card step-result results material-summary-card">
                <div className="step-head">
                  <h2>材料用量</h2>
                  <span className="step-meta">
                    {viewingCandidate ? <button className="text-action" onClick={() => setPreviewResult(undefined)}>返回已应用</button>
                      : activeResult ? '已计算' : '待计算'}
                  </span>
                </div>
                {activeZone&&(failedZones[activeZone.id]||draft.pendingDesigns?.[activeZone.id]||lastValidReference)&&activeResult&&<p className="muted" role="status">最后有效方案 · {activeResult.tile.widthMm}×{activeResult.tile.heightMm} mm · {activeResult.layout.angleDegrees}°{lastValidReference?'（旧版本参考）':''}</p>}
                {parametersPending && activeResult && <p className="muted">修改前结果 · {activeResult.tile.widthMm}×{activeResult.tile.heightMm} mm</p>}
                {activeResult ? (
                  <MaterialEstimatePanel result={activeResult} conditions={materialConditionsFor(!viewingCandidate&&activeSnapshot?activeSnapshot.design:activeDesign)} surfaces={!viewingCandidate&&activeSnapshot?activeSnapshot.surfaces:draft.surfaces} onEstimate={estimate=>setMaterialTextures(previous=>{const next={...previous};if(estimate)next[activeResult.zoneId]={layoutId:activeResult.id,surfaceKey:surfaceRevision(!viewingCandidate&&activeSnapshot?activeSnapshot.surfaces:draft.surfaces),estimate};else delete next[activeResult.zoneId];return next;})} />
                ) : <p className="muted step-empty-note">设置好范围与瓷砖后，点击下方「开始铺设」。</p>}
                {draft.plan.rooms.length > 1 && Object.keys(zoneResults).length > 0 && <ProjectMaterialSummary draft={draft} results={zoneResults} />}
              </section>}

              <details className="panel-step-card step-optimize">
                <summary>智能优化</summary>
                {activeZone ? <OptimizationPanel key={JSON.stringify([draft.plan.revision,activeZone,activeDesign,draft.surfaces])} draft={draft} zone={activeZone} design={activeDesign} busy={busy} onPreview={setPreviewResult} onApply={applyCandidate} onConditionsChange={setMaterialConditions} baseline={baselineResult && {result:baselineResult,stockCount:baselineStock}} previewedId={previewResult?.id}/> : <p className="muted step-empty-note">先选择铺贴房间。</p>}
              </details>
            </>
          )}
        </aside>
          {studioMode === 'tiling' && !viewingCandidate && (
              <div className="tiling-submit">
                <button className={!activeResult || parametersPending ? 'primary' : 'secondary-action'} form="tiling-settings" type="submit" disabled={busy || !activeZone}>
                  {busy ? '正在计算…' : parametersPending ? '重新计算' : '开始铺设'}
                </button>
              </div>
          )}
        </ScrollFrame>
        </div>}
      </main>
      </div>
    </div>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing workbench root.');
createRoot(root).render(<Workbench />);
