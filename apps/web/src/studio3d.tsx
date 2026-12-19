import { authoredFurniture } from './catalog';
import { defaultAsset } from './lab-assets';
import { Library } from './material-library';
import { quickAssets, lookup, instance, type Binding } from './material-catalog';
function materialName(v?: Binding) {
  return typeof v === 'object' ? lookup(v.asset)?.name : typeof v === 'number' ? samples[v]?.[0] : undefined;
}
import { samples, type Slot, type Paint } from './finishes';
import {Tre} from './tre'
import { useEffect, useRef, useState, useMemo } from 'react';
import type { Draft } from './workspace';
import type { ZoneTileLayer } from './plan-preview';
import { sightline, verticalFov, type Recommendations } from './composition';
import { axis, bounds, useGeometry, inside } from './building';
import { horizontal, overview, valid, type Lens, type SceneData } from './lens';
import { viewport } from './viewport';
import type { PathTraceStatus } from './render-lab';
import { isMaterialDebugEnabled } from './material-debug';
import { Drawing } from './drawing';
import './studio3d.css';

type Props = {
  tre?: {project:{id:string,name:string},back:()=>void,save:()=>void};
  history: (type: 'undo' | 'redo') => void;
  draft: Draft;
  scene: SceneData;
  initialRoom?: string;
  recommendations: Recommendations;
  layers: ZoneTileLayer[];
  change: (data: SceneData) => void;
};
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
export default function Studio3D({
  tre,
  history,
  draft,
  scene,
  initialRoom,
  recommendations,
  layers,
  change,
}: Props) {
  const p = draft.plan,
    d = draft.details ?? {},
    geo = useGeometry(),
    { items, views } = scene;
  const canvas = useRef<HTMLCanvasElement>(null),
    api = useRef<ReturnType<typeof viewport> | undefined>(undefined);
  const box = bounds(p.rooms.flatMap((r) => r.boundary.outer));
  const first = p.rooms.find((r) => r.id === initialRoom) ?? p.rooms[0];
  function all(room: string) {
    return {
      ...overview(p.rooms[0]),
      room,
      x: box.x + box.w / 2,
      y: box.y + box.h / 2,
    };
  }
  const main = (id: string) => recommendations.get(id)?.[0]?.lens;
  const [l, set] = useState<Lens>(() => ({
    ...(main(first.id) ?? all(first.id)),
    tiles: scene.lens.tiles,
  }));
  const [contextRevision, restored] = useState(0);
  const contextEvents = useRef<{ at: string; kind: string }[]>([]);
  const debugMaterial = isMaterialDebugEnabled();
  const [ptStatus, setPtStatus] = useState<PathTraceStatus>({
    supported: true,
    active: false,
    converged: false,
    samples: 0,
    target: 64,
  });
  const [ratio, setRatio] = useState(1),
    [error, report] = useState(''),
    [name, rename] = useState(''),
    [ready, loaded] = useState(false);
  const [pics, show] = useState<Record<string, string>>({});
  const drag = useRef<{ x: number; y: number; pan: boolean; l: Lens } | undefined>(undefined);
  const r = p.rooms.find((v) => v.id === l.room) ?? first,
    choices = recommendations.get(r.id) ?? [];
  function daylightDirection() {
    const windows = (p.windows ?? []).filter(w => r.wallBoundary?.wallIds.includes(w.wallId));
    const area = (w: typeof windows[number]) => (w.spanMm[1] - w.spanMm[0]) * w.heightMm;
    for (const pane of windows.sort((a, b) => area(b) - area(a))) {
      const wall = p.walls.find(w => w.id === pane.wallId);
      if (!wall) continue;
      const frame = axis(wall);
      const mid = (pane.spanMm[0] + pane.spanMm[1]) / 2;
      const offset = wall.thickness / 2 + 5;
      const left = inside(frame.point(mid, offset), r.boundary);
      if (left === inside(frame.point(mid, -offset), r.boundary)) continue;
      const outside = frame.point(mid, left ? -offset : offset);
      if (p.rooms.some(room => inside(outside, room.boundary))) continue;
      // Offset from the outward normal to reveal window frame shadows.
      return Math.round(frame.a * 180 / Math.PI + (left ? -90 : 90) + 12 + 360) % 360;
    }
  }
  const ok = valid(l, p, items, d),
    indoor = l.mode === '室内';
  const [selected, select] = useState<string[]>([]),
    [hover, over] = useState(''),
    [mode, setMode] = useState<'白模' | '逐件搭配' | '材质效果'>('逐件搭配'),
    [clean, pure] = useState(false);
  const [pending, queueFinish] = useState<Binding>(),
    [scope, range] = useState('单选');
  const panel = useRef<HTMLElement>(null);
  const moved = useRef(false);
  const slots = api.current?.finish.slots,
    list = [...(slots?.values() ?? [])],
    target = slots?.get(selected[0]);
  const { active, plans } = scene.finishes ?? {
    active: 0,
    plans: [{} as Paint],
  };
  const paint = plans[active];
  const white = mode === '白模' || (mode === '逐件搭配' && !Object.keys(paint).length);
  function recommend(slot: Slot) {
    const { part } = slot;
    if (['坐垫', '靠背', '扶手', '被褥', '枕头', '床垫', '织物'].includes(part)) return [4, 5];
    if (['主体', '软垫'].includes(part) && !['Fabric030', 'Leather001'].includes(defaultAsset(slot)))
      return [2, 6, 3];
    return part === '玻璃'
      ? [7]
      : part === '地面'
        ? [2, 3, 8]
        : ['墙面', '天花板', '柱面'].includes(part)
          ? [0, 1, 2]
          : ['主体', '软垫'].includes(part)
            ? [4, 5]
            : [2, 6];
  }
  const targets = target
    ? scope === '单选'
      ? selected
      : list
          .filter((s) =>
            scope === '同类'
              ? !!target.room && s.room === target.room && s.part === target.part
              : s.id === target.id && recommend(s).join() === recommend(target).join(),
          )
          .map((s) => s.key)
    : [];
  const batch = targets.length > 1;
  const next = { ...paint };
  if (pending !== undefined) for (const key of targets) next[key] = pending;
  function choose(slot?: Slot, multi = false) {
    queueFinish(undefined);
    fail('');
    if (slot && slot.key !== target?.key) panel.current?.scrollTo(0, 0);
    over('');
    range('单选');
    select(
      !slot
        ? []
        : multi
          ? [...(selected.includes(slot.key) ? [] : [slot.key]), ...selected.filter((k) => k !== slot.key)]
          : [slot.key],
    );
  }
  useEffect(() => {
    queueFinish(undefined);
  }, [scene]);
  useEffect(() => {
    api.current?.finish.display(white ? {} : paint, clean ? [] : targets, clean ? '' : hover, mode === '白模');
  }, [ready, pics, scene, white, mode, clean, selected, hover, scope, geo]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        pure(false);
        choose();
        return;
      }
      if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement)?.closest('input,textarea,select')) return;
      const k = e.key.toLowerCase();
      if (k === 'z' || k === 'y') {
        e.preventDefault();
        history(k === 'y' || e.shiftKey ? 'redo' : 'undo');
      }
    }
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [history]);

  const lab = useMemo(
    () => ({
      ao: true,
      reflection: true,
      tone: 'AgX',
      exposure: 1.04,
      quality: 2,
      light: '柔和日光',
    }),
    [],
  );
  const [loading, busy] = useState(false);
  const [materialError, fail] = useState('');
  const assetIds = JSON.stringify(
    [
      ...new Set(
        Object.values(pending !== undefined ? next : white ? {} : paint).flatMap((v) =>
          typeof v === 'object' ? [v.asset] : [quickAssets[v]],
        ),
      ),
    ].sort(),
  );
  const stage = white && pending === undefined ? 'A' : 'D';
  const stored = target ? paint[target.key] : undefined;
  const originalFinish = target && mode !== '白模' && items.some(i =>
    i.id === target.id && authoredFurniture.has(i.asset));
  const binding = stored;
  const current = target
    ? typeof binding === 'object'
      ? binding
      : typeof binding === 'number'
        ? { ...instance(lookup(quickAssets[binding])!), baseColor: samples[binding][1] }
        : instance(lookup(defaultAsset(target))!)
    : undefined;
  const partName = (s: Slot) => {
    if (s.label === '沙发' || s.label === '休闲椅')
      return (
        ({ 框架: '支脚', 主体: '扶手与底座', 软垫: '坐垫与靠背' } as Record<string, string>)[s.part] ?? s.part
      );
    if (['茶几', '餐桌', '书桌'].includes(s.label))
      return s.part === '主体' ? '桌面' : s.part === '框架' ? '桌腿' : s.part;
    if (s.label === '双人床')
      return s.part === '软垫' ? '床垫与枕头' : s.part === '框架' ? '床脚' : '床身与床头';
    return s.part;
  };
  const similar = target ? list.filter((v) => v.id === target.id) : [];

  const tiledRooms = useMemo(() => {
    const rooms = new Set<string>();
    for (const layer of layers)
      for (const tile of layer.tiles)
        for (const piece of tile.components) {
          for (const r of p.rooms)
            if (!rooms.has(r.id) && piece.shape.outer.some((pt) => inside(pt, r.boundary))) rooms.add(r.id);
        }
    return rooms;
  }, [p, layers]);
  const protectedFloor =
    pending !== undefined &&
    typeof pending === 'object' &&
    !!lookup(pending.asset)?.mm &&
    targets.some((k) => {
      const s = slots?.get(k);
      return s?.part === '地面' && tiledRooms.has(s.room);
    });

  function commit() {
    if (pending === undefined || protectedFloor) return;
    if (targets.some((key) => JSON.stringify(paint[key]) !== JSON.stringify(pending)))
      persist({ finishes: { active, plans: plans.map((v, i) => (i === active ? next : v)) } });
    queueFinish(undefined);
    range('单选');
    if (mode === '白模') setMode('逐件搭配');
  }
  useEffect(() => {
    if (protectedFloor) {
      busy(false);
      fail('已保留原铺贴，请在铺贴设计中更换砖面。');
      queueFinish(undefined);
      return;
    }
    if (!ready || !api.current) return;
    let active = true;
    busy(true);
    api.current
      .configure(
        { ...lab, stage, progressive: mode !== '材质效果', assets: JSON.parse(assetIds) },
        pending !== undefined,
      )
      .then((prepared) => {
        if (prepared && active && !batch && pending !== undefined) commit();
      })
      .catch((cause) => {
        if (!active) return;
        console.error('WebGL material',cause);
        fail('材质加载失败，已保留原有设计。请重试。');
        queueFinish(undefined);
      })
      .finally(() => {
        if (active) busy(false);
      });
    return () => {
      active = false;
    };
  }, [lab, mode, stage, ready, assetIds, pics, pending, protectedFloor, scene]);
  function exportRenderImage() {
    const el = canvas.current;
    if (!el) return;
    const link = document.createElement('a');
    link.href = el.toDataURL('image/png');
    link.download = `tessora-render-${Date.now()}.png`;
    link.click();
  }
  function exportMaterialDebug() {
    const reportData = {
      exportedAt: new Date().toISOString(),
      project: {
        planId: p.id,
        planRevision: p.revision,
        sceneId: scene.id,
        activePlanIndex: active,
        mode,
        stage,
        selected,
        paint,
        contextRevision,
        contextEvents: contextEvents.current,
      },
      renderSnapshot: api.current?.debugSnapshot() ?? null,
      screenshot: canvas.current?.toDataURL('image/png') ?? null,
    };
    (window as unknown as Record<string, unknown>).__tessoraMaterialDebug = reportData;
    const blob = new Blob([JSON.stringify(reportData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `tessora-material-debug-${Date.now()}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const pad = Math.max(box.w, box.h) * 0.13;
  const patch = (v: Partial<Lens>) => set({ ...l, ...v });
  const locate = (room: string) => {
    choose();
    set({ ...(main(room) ?? all(room)), tiles: l.tiles });
  };
  const persist = (values: Partial<SceneData>) => change({ ...scene, ...values });
  const snapshot = () => {
    const c = document.createElement('canvas');
    c.width = 224;
    c.height = Math.round((c.width * canvas.current!.height) / canvas.current!.width);
    api.current?.finish.display(white ? {} : paint, [], '', mode === '白模');
    c.getContext('2d')!.drawImage(canvas.current!, 0, 0, c.width, c.height);
    api.current?.finish.display(white ? {} : paint, clean ? [] : targets, clean ? '' : hover, mode === '白模');
    return c.toDataURL('image/jpeg', 0.84);
  };
  useEffect(() => {
    if (!geo) return;
    try {
      loaded(false);
      report('');
      const view = viewport(canvas.current!, p, d, geo, layers, report, setPtStatus);
      api.current = view;
      const element = canvas.current!;
      const onLost = () => {
        if (debugMaterial) contextEvents.current.push({ at: new Date().toISOString(), kind: 'webglcontextlost' });
        loaded(false);
        queueFinish(undefined);
        report('显示中断，正在恢复…');
      };
      const onRestored = () => {
        if (debugMaterial) contextEvents.current.push({ at: new Date().toISOString(), kind: 'webglcontextrestored' });
        restored((v) => v + 1);
      };
      element.addEventListener('webglcontextlost', onLost);
      element.addEventListener('webglcontextrestored', onRestored);
      view.sync(items, []);
      const watch = setInterval(() => {
        if (!view.ready()) return;
        clearInterval(watch);
        loaded(true);
        const photos: Record<string, string> = Object.create(null);
        for (const room of p.rooms) {
          const lens = main(room.id);
          if (lens) photos[room.id] = view.thumbnail(lens);
        }
        show(photos);
      }, 80);
      return () => {
        clearInterval(watch);
        element.removeEventListener('webglcontextlost', onLost);
        element.removeEventListener('webglcontextrestored', onRestored);
        view.dispose();
        api.current = undefined;
      };
    } catch (e) {
      report(String(e));
    }
  }, [p, geo, items, draft.details, recommendations, contextRevision]);
  useEffect(() => {
    api.current?.update(ok ? l : all(r.id));
  }, [geo, l, ok, p, items, draft.details, contextRevision]);
  useEffect(() => {
    api.current?.tileUpdate(layers);
  }, [geo, layers]);
  useEffect(() => {
    const obs = new ResizeObserver(() => {
      const c = canvas.current!;
      setRatio(c.clientWidth / c.clientHeight);
    });
    obs.observe(canvas.current!);
    return () => obs.disconnect();
  }, []);
  function save(id?: string) {
    const v = {
      id: id ?? crypto.randomUUID(),
      name: name.trim() || views.find((v) => v.id === id)?.name || title || '视角 ' + (views.length + 1),
      sceneId: scene.id,
      lens: l,
      image: snapshot(),
    };
    persist({
      lens: l,
      views: id ? views.map((w) => (w.id === id ? v : w)) : [...views, v],
    });
    rename('');
  }
  const choice = choices.findIndex(
    ({ lens: v }) =>
      indoor &&
      l.x === v.x &&
      l.y === v.y &&
      l.yaw === v.yaw &&
      l.fov === v.fov &&
      l.height === v.height &&
      l.shift === v.shift,
  );
  const title = indoor
    ? (r.name || '房间 ' + (1 + p.rooms.indexOf(r))) +
      ' · ' +
      (choice === 0 ? '主视角' : choice > 0 ? '辅助视角 ' + choice : '自定义视角')
    : '整户 · ' + l.mode;
  const sight = indoor && ok ? sightline(r, l, ratio) : undefined;
  const hfov = (horizontal(l.fov, ratio) * 180) / Math.PI;
  const tune = (degrees: number) => patch({ fov: clamp(verticalFov(degrees, ratio), 20, 85) });
  const position = (e: React.PointerEvent<SVGSVGElement>) => {
    const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(e.currentTarget.getScreenCTM()!.inverse());
    if (e.shiftKey) patch({ yaw: Math.atan2(-q.y - l.y, q.x - l.x) });
    else patch({ x: q.x, y: -q.y });
  };
  const input = (
    label: string,
    key: 'height' | 'fov' | 'x' | 'y' | 'yaw' | 'shift' | 'near',
    min: number,
    max: number,
    factor = 1,
  ) => (
    <label>
      {label}
      <input
        type="number"
        key={key + String(l[key])}
        min={min}
        max={max}
        step="any"
        defaultValue={+((l[key] ?? (key === 'near' ? 12 : 0)) * factor).toFixed(2)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={(e) => {
          if (e.target.value && e.target.checkValidity()) patch({ [key]: +e.target.value / factor });
          else e.target.value = e.target.defaultValue;
        }}
      />
    </label>
  );
  return (
    <div className={clean ? 'space3 pure' : 'space3'} role="region" aria-label="空间色彩预览">
      {tre&&<Tre {...tre} roomId={r.id} plan={p} details={d} items={items} sunDirection={indoor ? daylightDirection() : undefined} ready={ready&&!loading&&!materialError&&pending===undefined}
        preview={()=>canvas.current!.toDataURL('image/jpeg',.92)}
        capture={async()=>({...await api.current!.capture(),sceneId:scene.id,planId:p.id,revision:p.revision,items,paint})}/>}
      <aside className="library">
        <h3>房间</h3>{' '}
        <div className="rooms">
          {p.rooms.map((v, i) => (
            <button key={v.id} onClick={() => locate(v.id)} aria-pressed={v.id === r.id && indoor}>
              {pics[v.id] && <img src={pics[v.id]} alt="" />}
              <span aria-hidden="true" className="roomIndex">
                {String(i + 1).padStart(2, '0')}
              </span>
              {v.name || '房间 ' + (i + 1)}
            </button>
          ))}
        </div>
        <details>
          <summary>更多视角</summary>
          <button onClick={() => set({ ...all(r.id), mode: '顶视', tiles: l.tiles })}>顶视</button>
          <button onClick={() => set({ ...all(r.id), mode: '自由', tiles: l.tiles })}>自由观察</button>
          <button aria-pressed={l.tiles} onClick={() => patch({ tiles: !l.tiles })}>
            砖缝
          </button>
          {choices.map((c, i) => (
            <button key={i} onClick={() => set({ ...c.lens, tiles: l.tiles })} aria-pressed={choice === i}>
              {i ? '辅助 ' + i : '推荐视角'}
            </button>
          ))}
          {!choices.length && <p>室内净空不足</p>}
          <details>
            <summary>相机设置</summary>
            {indoor && (
              <>
                <div className="depth">
                  <label>
                    水平视场角 <output>{hfov.toFixed(1)}°</output>
                    <input
                      type="range"
                      min={Math.min(55, Math.floor(hfov))}
                      max={Math.max(92, Math.ceil(hfov))}
                      step={0.5}
                      value={hfov}
                      onChange={(e) => tune(+e.target.value)}
                    />
                  </label>
                  {sight && Number.isFinite(sight.back) && (
                    <>
                      <label>
                        距后墙 <output>{Math.round(sight.back / 10)} cm</output>
                        <input
                          type="range"
                          min={13}
                          max={Math.max(14, Math.round((sight.back + sight.depth - 150) / 10))}
                          value={Math.round(sight.back / 10)}
                          onChange={(e) => {
                            const delta = +e.target.value * 10 - sight.back;
                            const next = {
                              ...l,
                              x: l.x + delta * Math.cos(l.yaw),
                              y: l.y + delta * Math.sin(l.yaw),
                            };
                            if (valid(next, p, items, d)) set(next);
                          }}
                        />
                      </label>
                      <p>前方净深 {(sight.depth / 1000).toFixed(2)} m</p>
                    </>
                  )}
                </div>
                <div className="inputs">
                  {input('眼高 mm', 'height', 100, 12000)}
                  {input('垂直视角 °', 'fov', 20, 85)}
                  {input('位置 X', 'x', -1e7, 1e7)}
                  {input('位置 Y', 'y', -1e7, 1e7)}
                  {input('方向 °', 'yaw', -3600, 3600, 180 / Math.PI)}
                  {input('垂直偏移 %', 'shift', -25, 25, 100)}
                  {input('近裁面 mm', 'near', 2, 100)}
                </div>
                <svg
                  viewBox={[box.x - pad, -box.y - box.h - pad, box.w + pad * 2, box.h + pad * 2].join(' ')}
                  onPointerDown={position}
                >
                  <Drawing plan={p} size={pad / 8} details={d} items={items} mini />
                  <polygon
                    fill="#388bc833"
                    stroke="#2576b3"
                    strokeWidth={pad * 0.035}
                    points={[[l.x, -l.y], ...(sight?.rays ?? []).map(([x, y]) => [x, -y])].join(' ')}
                  />
                  {sight && (
                    <line
                      x1={l.x}
                      y1={-l.y}
                      x2={sight.rays[20][0]}
                      y2={-sight.rays[20][1]}
                      stroke="#276598"
                      strokeWidth={pad * 0.035}
                      strokeDasharray={pad * 0.11}
                    />
                  )}
                  <circle cx={l.x} cy={-l.y} r={pad * 0.16} fill="#2676ad" />
                </svg>
                <p>点击平面定位，Shift 点击调整朝向</p>
              </>
            )}
            {valid(scene.lens, p, items, d) && <button onClick={() => set(scene.lens)}>恢复上次观察</button>}
            <label>
              画幅
              <select value={l.ratio} onChange={(e) => patch({ ratio: +e.target.value })}>
                <option value={0}>适应画布</option>
                <option value={1.5}>3 ∶ 2</option>
                <option value={16 / 9}>16 ∶ 9</option>
                <option value={1}>正方形</option>
                <option value={0.75}>3 ∶ 4</option>
              </select>
            </label>
          </details>
        </details>
        <details>
          <summary>已保存视角 · {views.length}</summary>
          <div className="save">
            <input placeholder="视角名称" value={name} onChange={(e) => rename(e.target.value)} />
            <button disabled={!ok || !ready || !!error} onClick={() => save()}>
              保存视角
            </button>
          </div>
          {views.map((v) => (
            <div key={v.id} className="saved">
              <button
                className="shot"
                onClick={() => {
                  set(v.lens);
                  rename(v.name);
                }}
              >
                <img src={v.image} alt="" />
                {v.name}
              </button>
              {!valid(v.lens, p, items, d) && (
                <button onClick={() => locate(p.rooms.find((r) => r.id === v.lens.room)?.id ?? r.id)}>
                  已失效 · 重新定位
                </button>
              )}
              <button disabled={!ok || !ready || !!error} onClick={() => save(v.id)}>
                更新
              </button>
              <button
                onClick={() =>
                  persist({
                    views: [...views, { ...v, id: crypto.randomUUID(), name: v.name + ' 副本' }],
                  })
                }
              >
                复制
              </button>
              <button onClick={() => persist({ views: views.filter((w) => w.id !== v.id) })}>删除</button>
            </div>
          ))}
        </details>{' '}
      </aside>
      {clean && (
        <button className="leavePure" onClick={() => pure(false)}>
          退出纯净
        </button>
      )}
      <section>
        <div className="lensbar">
          <div className="modeSwitch">
            {(['白模', '逐件搭配', '材质效果'] as const).map((view) => (
              <button
                key={view}
                aria-pressed={mode === view}
                onClick={() => {
                  queueFinish(undefined);
                  setMode(view);
                }}
              >
                {view}
              </button>
            ))}
          </div>
          <div className="modeSwitch">
            <button
              aria-pressed={l.mode === '轴测'}
              onClick={() => {
                choose();
                set({ ...all(r.id), tiles: l.tiles });
              }}
            >
              全屋
            </button>
            <button aria-pressed={indoor} onClick={() => locate(r.id)}>
              室内
            </button>
          </div>
          <div className="renderTools">
            {mode === '材质效果' && indoor && ptStatus.active && !ptStatus.converged &&
              <span className="ptBadge" role="status">正在细化…</span>}
            {mode === '材质效果' && (
              <button type="button" disabled={!ready || !!error} onClick={exportRenderImage}>
                导出效果图
              </button>
            )}
            <button onClick={() => pure(true)}>纯净预览</button>
            {debugMaterial && (
              <button type="button" onClick={exportMaterialDebug}>
                导出材质诊断
              </button>
            )}
          </div>
        </div>
        <div className="viewport">
          <canvas
            ref={canvas}
            style={
              l.ratio
                ? {
                    aspectRatio: l.ratio,
                    width: 'min(100cqw, ' + 100 * l.ratio + 'cqh)',
                    height: 'auto',
                  }
                : { width: '100%', height: '100%' }
            }
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={(e) => {
              moved.current = !e.isPrimary || e.button !== 0;
              if (!e.isPrimary) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = {
                x: e.clientX,
                y: e.clientY,
                l,
                pan: e.button === 2 || l.mode === '顶视',
              };
            }}
            onPointerMove={(e) => {
              const g = drag.current;
              if (!g) {
                if (!clean && ready)
                  over(api.current?.finish.pick(e.clientX, e.clientY, e.altKey)?.key ?? '');
                return;
              }
              if (!e.isPrimary) return;
              if (Math.hypot(e.clientX - g.x, e.clientY - g.y) < 5) return;
              moved.current = true;
              const v = g.l,
                dx = e.clientX - g.x,
                dy = e.clientY - g.y;
              if (g.pan) {
                const k = box.w / e.currentTarget.clientWidth / v.zoom,
                  a = v.mode === '顶视' ? Math.PI / 2 : v.yaw;
                patch({
                  x: v.x + k * (-dx * Math.sin(a) + dy * Math.cos(a)),
                  y: v.y + k * (dx * Math.cos(a) + dy * Math.sin(a)),
                });
              } else
                patch({
                  yaw: v.yaw + dx * 0.006,
                  pitch: indoor ? 0 : clamp(v.pitch + dy * 0.006, 0.08, 1.54),
                });
            }}
            onPointerLeave={() => over('')}
            onPointerUp={(e) => {
              const g = drag.current;
              if (g && ready && !moved.current && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 5) {
                if (clean) pure(false);
                else choose(api.current?.finish.pick(e.clientX, e.clientY, e.altKey), e.shiftKey);
              }
            }}
            onLostPointerCapture={() => {
              drag.current = undefined;
            }}
            onWheel={(e) => (
              (moved.current = true),
              patch(
                indoor
                  ? { fov: clamp(l.fov + Math.sign(e.deltaY) * 2, 20, 85) }
                  : {
                      zoom: clamp(l.zoom * Math.exp(-e.deltaY * 0.001), 0.3, 6),
                    },
              )
            )}
          />
        </div>
        <div className="caption">
          <div>
            <strong>{title}</strong>
            {!target && !tre && mode !== '白模' && <span className="pick-guide">选择墙面、地面或家具</span>}
            <footer role="status">
              {error || (!ok ? '机位失效，请重新选择房间' : !ready ? '正在载入空间…' : '')}
            </footer>
          </div>
          <div className="variants">
            <button
              disabled={pending !== undefined || loading}
              onClick={() => persist({ finishes: { plans: [...plans, { ...paint }], active: plans.length } })}
            >
              另存方案
            </button>
            {plans.length > 1 &&
              plans.map((_, i) => (
                <button
                  key={i}
                  aria-pressed={i === active}
                  disabled={pending !== undefined}
                  onClick={() => {
                    if (mode === '白模') setMode('逐件搭配');
                    persist({ finishes: { plans, active: i } });
                  }}
                >
                  方案 {i + 1}
                </button>
              ))}
          </div>
          <button
            aria-label="收藏当前视角"
            title="保存当前视角"
            disabled={!ok || !ready || !!error}
            onClick={() => save()}
          >
            <svg
              viewBox="0 0 24 24"
              width="19"
              height="19"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            >
              <path d="M6 21V5Q6 3 8 3H16Q18 3 18 5V21L12 17Z" />
            </svg>
          </button>
        </div>
      </section>
      <aside className="materials" ref={panel}>
        {materialError && <p role="alert">{materialError}</p>}
        {ready && Object.keys(paint).some((k) => !slots?.has(k)) && (
          <p>部分材质已失效，请重新选择。</p>
        )}
        {target ? (
          <div className="finishPanel" key={target.key}>
            <h3>
              {target.label === '墙体'
                ? (p.rooms.find((a) => a.id === target.room)?.name ?? '外侧')
                : target.label}{' '}
              · {partName(target)}
            </h3>
            {similar.length > 1 && target.label !== '墙体' && (
              <div className="parts">
                {similar.map((v) => (
                  <button key={v.key} aria-pressed={selected.includes(v.key)} onClick={() => choose(v)}>
                    {partName(v)}
                  </button>
                ))}
              </div>
            )}
            {current && (
              <div className="currentFinish" aria-live="polite">
                {stored !== undefined && (
                  <img
                    src={lookup(current.asset)?.preview ?? '/lab/previews/' + current.asset + '.webp'}
                    alt=""
                  />
                )}
                <div>
                  <small>
                    {loading && pending !== undefined
                      ? '加载中 · ' + materialName(pending)
                      : stored === undefined
                        ? originalFinish ? '模型原色' : '白模'
                        : '当前材质'}
                  </small>
                  <strong>{stored === undefined ? originalFinish ? target.label : '尚未搭配' : materialName(current)}</strong>
                </div>
                {stored !== undefined && (
                  <i title={'基础色 ' + current.baseColor} style={{ background: current.baseColor }} />
                )}
              </div>
            )}
            <Library
              key={target.key}
              initialAsset={defaultAsset(target)}
              selected={stored === undefined ? undefined : current}
              onChoose={(value) => {
                fail('');
                queueFinish(value);
              }}
              used={Object.values(paint)}
              preferred={recommend(target)}
              disabled={false}
            />
            <details>
              <summary>应用范围 · {targets.length} 处</summary>
              <select
                value={scope}
                onChange={(e) => {
                  range(e.target.value);
                  queueFinish(undefined);
                }}
              >
                <option value="单选">当前选择</option>
                <option value="兼容">对象兼容区域</option>
                <option disabled={!target.room} value="同类">
                  本房间同类表面
                </option>
              </select>
            </details>
            {target.part === '地面' && <p>仅调整外观。更换瓷砖或规格请返回铺贴设计。</p>}

            {batch && pending !== undefined && !protectedFloor && (
              <div className="applyBar">
                <button disabled={loading || !!materialError} onClick={commit}>
                  将{materialName(pending)}应用到 {targets.length} 处
                </button>
                <button onClick={() => queueFinish(undefined)}>取消</button>
              </div>
            )}
          </div>
        ) : null}
      </aside>
    </div>
  );
}
