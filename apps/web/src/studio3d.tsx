import { Library } from './material-library';
import { quickAssets, lookup, library, type Binding } from './material-catalog';
function materialName(v?: Binding) {
  return typeof v === 'object' ? lookup(v.asset)?.name : typeof v === 'number' ? samples[v]?.[0] : undefined;
}
import { samples, type Slot, type Paint } from './finishes';
import { useEffect, useRef, useState, useMemo } from 'react';
import type { Draft } from './workspace';
import type { ZoneTileLayer } from './plan-preview';
import { sightline, verticalFov, type Recommendations } from './composition';
import { bounds, useGeometry, inside } from './building';
import { horizontal, overview, valid, type Lens, type SceneData } from './lens';
import { viewport } from './viewport';
import { Drawing } from './drawing';
import './studio3d.css';

type Props = {
  history: (type: 'undo' | 'redo') => void;
  draft: Draft;
  scene: SceneData;
  initialRoom?: string;
  recommendations: Recommendations;
  layers: ZoneTileLayer[];
  change: (data: SceneData) => void;
  close: (room: string) => void;
};
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
export default function Studio3D({
  history,
  draft,
  scene,
  initialRoom,
  recommendations,
  layers,
  change,
  close,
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
  const [ratio, setRatio] = useState(1),
    [error, report] = useState(''),
    [name, rename] = useState(''),
    [ready, loaded] = useState(false);
  const [pics, show] = useState<Record<string, string>>({});
  const drag = useRef<{ x: number; y: number; pan: boolean; l: Lens } | undefined>(undefined);
  const r = p.rooms.find((v) => v.id === l.room) ?? first,
    choices = recommendations.get(r.id) ?? [],
    best = choices[0];
  const ok = valid(l, p, items, d),
    indoor = l.mode === '室内';
  const [selected, select] = useState<string[]>([]),
    [hover, over] = useState(''),
    [white, setWhite] = useState(!scene.finishes),
    [clean, pure] = useState(false);
  const [trial, preview] = useState<Binding>(),
    [scope, range] = useState('单选');
  const moved = useRef(false);
  const slots = api.current?.finish.slots,
    list = [...(slots?.values() ?? [])],
    target = slots?.get(selected[0]);
  const { active, plans } = scene.finishes ?? {
    active: 0,
    plans: [{} as Paint],
  };
  const paint = plans[active];
  const recommend = (part: string) =>
    part === '玻璃'
      ? [7]
      : part === '地面'
        ? [2, 3, 8]
        : ['墙面', '天花板', '柱面'].includes(part)
          ? [0, 1, 2]
          : ['主体', '软垫'].includes(part)
            ? [4, 5]
            : [2, 6];
  const targets = target
    ? scope === '单选'
      ? selected
      : list
          .filter((s) =>
            scope === '同类'
              ? !!target.room && s.room === target.room && s.part === target.part
              : s.id === target.id && recommend(s.part).join() === recommend(target.part).join(),
          )
          .map((s) => s.key)
    : [];
  const next = { ...paint };
  if (trial !== undefined) for (const key of targets) next[key] = trial;
  function choose(slot?: Slot, multi = false) {
    preview(undefined);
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
    preview(undefined);
  }, [scene]);
  useEffect(() => {
    api.current?.finish.display(
      trial !== undefined ? next : white ? {} : paint,
      clean ? [] : targets,
      clean ? '' : hover,
      trial !== undefined,
    );
  }, [ready, pics, scene, white, clean, selected, hover, trial, scope, geo]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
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
  const experiment = new URLSearchParams(location.search).has('lab');
  const [lab, setLab] = useState({
    stage: 'A',
    sample: '',
    ao: true,
    tone: 'Neutral',
    exposure: 1.08,
    quality: 2,
    light: '柔和日光',
  });
  const [loading, busy] = useState(false);
  const [materialError, fail] = useState('');
  const assetIds = JSON.stringify(
    [
      ...new Set(
        Object.values(trial !== undefined ? next : white ? {} : paint).flatMap((v) =>
          typeof v === 'object' ? [v.asset] : lab.stage === 'A' ? [] : [quickAssets[v]],
        ),
      ),
    ].sort(),
  );
  const stage = lab.stage === 'A' && assetIds !== '[]' ? 'P' : lab.stage;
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
    trial !== undefined &&
    typeof trial === 'object' &&
    !!lookup(trial.asset)?.mm &&
    targets.some((k) => {
      const s = slots?.get(k);
      return s?.part === '地面' && tiledRooms.has(s.room);
    });

  useEffect(() => {
    if (!ready || !api.current) return;
    let active = true;
    busy(true);
    fail('');
    api.current
      .configure({ ...lab, stage, assets: JSON.parse(assetIds) })
      .catch((e) => {
        if (active) fail('材质加载失败，请取消后重试。' + String(e));
      })
      .finally(() => {
        if (active) busy(false);
      });
    return () => {
      active = false;
    };
  }, [lab, ready, assetIds, pics]);
  const pad = Math.max(box.w, box.h) * 0.13;
  const patch = (v: Partial<Lens>) => set({ ...l, ...v });
  const locate = (room: string) => set({ ...(main(room) ?? all(room)), tiles: l.tiles });
  const persist = (values: Partial<SceneData>) => change({ ...scene, ...values });
  const snapshot = () => {
    const c = document.createElement('canvas');
    c.width = 224;
    c.height = Math.round((c.width * canvas.current!.height) / canvas.current!.width);
    api.current?.finish.display(trial !== undefined ? next : white ? {} : paint, [], '', false);
    c.getContext('2d')!.drawImage(canvas.current!, 0, 0, c.width, c.height);
    api.current?.finish.display(
      trial !== undefined ? next : white ? {} : paint,
      clean ? [] : targets,
      clean ? '' : hover,
      trial !== undefined,
    );
    return c.toDataURL('image/jpeg', 0.84);
  };
  useEffect(() => {
    if (!geo) return;
    try {
      loaded(false);
      report('');
      const view = viewport(canvas.current!, p, d, geo, layers, report);
      api.current = view;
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
        view.dispose();
        api.current = undefined;
      };
    } catch (e) {
      report(String(e));
    }
  }, [p, geo, items, draft.details, recommendations]);
  useEffect(() => {
    api.current?.update(ok ? l : all(r.id));
  }, [geo, l, ok, p, items, draft.details]);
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
      <aside className="library">
        <h3>房间与视角</h3>{' '}
        <div className="rooms">
          {p.rooms.map((v, i) => (
            <button key={v.id} onClick={() => locate(v.id)} aria-pressed={v.id === r.id && indoor}>
              {pics[v.id] && <img src={pics[v.id]} alt="" />}
              {v.name || '房间 ' + (i + 1)}
            </button>
          ))}
        </div>
        <h3>室内取景</h3>
        {choices.map((c, i) => (
          <button key={i} onClick={() => set({ ...c.lens, tiles: l.tiles })} aria-pressed={choice === i}>
            {i ? '辅助 ' + i : '推荐视角'}
          </button>
        ))}
        {!choices.length && <p>室内净空不足</p>}
        <details>
          <summary>高级相机设置</summary>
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
        <h3>我的视角</h3>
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
      </aside>
      {clean && (
        <button className="leavePure" onClick={() => pure(false)}>
          退出纯净
        </button>
      )}
      <section>
        <div className="lensbar">
          <button
            onClick={() => {
              if (ok) persist({ lens: l });
              close(r.id);
            }}
          >
            ← 返回二维建模
          </button>
          <div>
            {(['轴测', '顶视', '室内', '自由'] as const).map((mode, i) => (
              <button
                key={mode}
                aria-pressed={mode === l.mode}
                onClick={() => (mode === '室内' ? locate(r.id) : set({ ...all(r.id), mode, tiles: l.tiles }))}
              >
                {['整户轴测', '顶视', '室内透视', '自由观察'][i]}
              </button>
            ))}
          </div>
          <button aria-pressed={l.tiles} onClick={() => patch({ tiles: !l.tiles })}>
            砖缝
          </button>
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
              if (lab.sample) return;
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
                if (!clean && ready && !lab.sample)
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
              if (g && !clean && ready && !moved.current && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 5)
                choose(api.current?.finish.pick(e.clientX, e.clientY, e.altKey), e.shiftKey);
            }}
            onLostPointerCapture={() => {
              drag.current = undefined;
            }}
            onWheel={(e) =>
              !lab.sample &&
              ((moved.current = true),
              patch(
                indoor
                  ? { fov: clamp(l.fov + Math.sign(e.deltaY) * 2, 20, 85) }
                  : {
                      zoom: clamp(l.zoom * Math.exp(-e.deltaY * 0.001), 0.3, 6),
                    },
              ))
            }
          />
        </div>
        <div className="caption">
          <div>
            <strong>{title}</strong>
            <footer role="status">
              {error ||
                (!ok
                  ? '当前机位失效，暂显示整户。点击推荐视角重新定位。'
                  : !best
                    ? '未找到安全室内机位，请检查房间和家具净空。'
                    : !ready
                      ? '正在载入白模…'
                      : indoor && choice === 0
                        ? best.front < 0.7 ||
                          !best.sides ||
                          best.axis < 0.99 ||
                          best.wallHeight > 0.83 ||
                          best.wallWidth < 0.2 ||
                          r.boundary.outer.length > 5
                          ? '局部空间取景 · 可切换辅助视角'
                          : '系统推荐的一点透视'
                        : '拖动观察 · 右键平移 · 滚轮缩放')}
            </footer>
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
      <aside className="materials">
        {lab.sample ? (
          <button onClick={() => setLab({ ...lab, sample: '' })}>返回空间编辑</button>
        ) : (
          <>
            <button
              onClick={() => {
                preview(undefined);
                if (!white && lab.stage !== 'A') setLab({ ...lab, stage: 'A' });
                setWhite(!white);
              }}
            >
              {white ? '材质效果' : '恢复白模'}
            </button>
            <button onClick={() => pure(!clean)}>{clean ? '退出纯净' : '纯净预览'}</button>
            <Library
              selected={target ? paint[target.key] : undefined}
              trial={trial}
              preview={preview}
              used={Object.values(paint)}
              preferred={recommend(target?.part ?? '')}
              disabled={!target}
            >
              <div className="swatches">
                {samples
                  .map((v, i) => ({ v, i }))
                  .sort(
                    (a, b) =>
                      Number(recommend(target?.part ?? '').includes(b.i)) -
                      Number(recommend(target?.part ?? '').includes(a.i)),
                  )
                  .map(({ v, i }) => (
                    <button key={i} disabled={!target} aria-pressed={trial === i} onClick={() => preview(i)}>
                      <i style={{ background: v[1] }} />
                      {v[0]}
                    </button>
                  ))}
              </div>
            </Library>
            {loading && <p>正在加载材质…</p>}
            {materialError && <p role="alert">{materialError}</p>}
            {ready && Object.keys(paint).some((k) => !slots?.has(k)) && (
              <p>部分绑定失效，请核对空间或家具变更。</p>
            )}
            {target ? (
              <div className="finishPanel">
                <h3>
                  {target.label} · {target.part}
                </h3>
                <p>
                  {p.rooms.find((v) => v.id === target.room)?.name} ·{' '}
                  {materialName(paint[target.key]) ?? '原色'}
                </p>
                {list
                  .filter((v) => v.id === target.id)
                  .map((v) => (
                    <button key={v.key} aria-pressed={selected.includes(v.key)} onClick={() => choose(v)}>
                      {v.part} {p.rooms.find((a) => a.id === v.room)?.name}
                    </button>
                  ))}
                <select
                  value={scope}
                  onChange={(e) => {
                    range(e.target.value);
                    preview(undefined);
                  }}
                >
                  <option value="单选">当前选择</option>
                  <option value="兼容">对象兼容区域</option>
                  <option disabled={!target.room} value="同类">
                    本房间同类表面
                  </option>
                </select>
                {target.part === '地面' && <p>仅调整外观。更换瓷砖或规格请返回铺贴设计。</p>}
                {trial !== undefined && (
                  <>
                    <p>
                      预览 · {materialName(trial)}{' '}
                      {targets.some(
                        (k) =>
                          !recommend(slots?.get(k)?.part ?? '').includes(
                            typeof trial === 'number' ? trial : lookup(trial.asset)!.group,
                          ),
                      )
                        ? '与部分区域不匹配'
                        : ''}
                    </p>
                    <details>
                      <summary>高级 PBR</summary>
                      {typeof trial === 'number' ? (
                        <>
                          粗糙度 {samples[trial][2]} · 金属度 {samples[trial][3]}
                        </>
                      ) : (
                        trial.asset
                      )}
                    </details>
                    {protectedFloor && <p>所选地面已有铺贴。请在铺贴设计中更换砖面。</p>}
                    <div className="applyBar">
                      <button
                        disabled={loading || !!materialError || protectedFloor}
                        onClick={() => {
                          persist({
                            finishes: {
                              active,
                              plans: plans.map((v, i) => (i === active ? next : v)),
                            },
                          });
                          preview(undefined);
                          setWhite(false);
                        }}
                      >
                        确认应用 · {targets.length} 处
                      </button>
                      <button onClick={() => preview(undefined)}>取消预览</button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <p>点选表面或家具，Shift 多选，Alt 穿透玻璃。拖动观察。</p>
            )}
            <h2>
              空间色彩 <small>{trial !== undefined ? '材质预览' : white ? '白模预览' : '材质效果'}</small>
            </h2>
            <h3>色彩方案</h3>
            {plans.map((_, i) => (
              <button
                key={i}
                aria-pressed={i === active}
                onClick={() => persist({ finishes: { plans, active: i } })}
              >
                方案 {i + 1}
              </button>
            ))}
            <button
              onClick={() =>
                persist({
                  finishes: {
                    plans: [...plans, { ...paint }],
                    active: plans.length,
                  },
                })
              }
            >
              另存方案
            </button>
          </>
        )}
        {experiment && (
          <div className="lab">
            <h2>材质与光照实验室</h2>
            <p>光照与样本仅供观察，确认应用的材质随项目保存</p>
            {['A 白模', 'B 基础材质', 'C 环境与窗光', 'D 输出与抗锯齿'].map((v) => (
              <button
                key={v}
                disabled={loading}
                aria-pressed={v[0] === lab.stage && !lab.sample && (lab.stage !== 'A' || white)}
                onClick={() => {
                  preview(undefined);
                  setWhite(v[0] === 'A');
                  setLab({ ...lab, sample: '', stage: v[0] });
                }}
              >
                {v}
              </button>
            ))}
            <h3>{loading ? '正在准备材质…' : '色调映射'}</h3>
            {['Neutral', 'ACES'].map((tone) => (
              <button
                key={tone}
                disabled={!!lab.sample || lab.stage === 'A'}
                aria-pressed={lab.tone === tone}
                onClick={() => setLab({ ...lab, tone })}
              >
                {tone}
              </button>
            ))}
            <h3>室内照明 · C / D</h3>
            {['柔和日光', '明亮日间', '暖光', '中性', '冷光'].map((light) => (
              <button
                key={light}
                disabled={!!lab.sample || lab.stage < 'C'}
                aria-pressed={lab.light === light}
                onClick={() => setLab({ ...lab, light })}
              >
                {light}
              </button>
            ))}
            <label>
              曝光 {lab.exposure}
              <input
                type="range"
                min=".5"
                max="2"
                step=".01"
                disabled={!!lab.sample || lab.stage === 'A'}
                value={lab.exposure}
                onChange={(e) => setLab({ ...lab, exposure: +e.target.value })}
              />
            </label>
            <button
              disabled={!!lab.sample || lab.stage !== 'D'}
              aria-pressed={lab.ao}
              onClick={() => setLab({ ...lab, ao: !lab.ao })}
            >
              透视接触阴影
            </button>
            <h3>像素比上限</h3>
            {[0.75, 1, 2].map((quality) => (
              <button
                key={quality}
                aria-pressed={lab.quality === quality}
                onClick={() => setLab({ ...lab, quality })}
              >
                {quality}×
              </button>
            ))}
            <h3>标准样本 · 固定中性照明</h3>
            {library.map(({ id: sample, name }) => (
              <button
                key={sample}
                aria-pressed={sample === lab.sample}
                disabled={loading}
                onClick={() => setLab({ ...lab, stage: 'D', sample })}
              >
                {name}
              </button>
            ))}
            {lab.sample && <p>点击 A–D 返回空间。样本显示完整纹理，非尺寸参照。</p>}
            <h3>当前表面</h3>
            <p>{target ? target.label + ' · ' + target.part : '点击场景查看表面'}</p>
            <p>{error}</p>
          </div>
        )}
      </aside>
    </div>
  );
}
