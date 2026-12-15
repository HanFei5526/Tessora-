import { diagnostics, snapFurniture } from './layout-check';
import { useEffect, useRef, useState, useMemo } from 'react';
import type { Point } from '@tessora/contracts';
import type { Draft } from './workspace';
import type { ZoneTileLayer } from './plan-preview';
import { polygonPath } from './plan-preview';
import { Projection } from './projection';
import { Drawing } from './drawing';
import { bounds, inside, useGeometry } from './building';
import { catalog } from './catalog';
import {
  candidates,
  dimensions,
  horizontal,
  overview,
  valid,
  type Item,
  type Lens,
  type SceneData,
} from './lens';
import { viewport } from './viewport';
import './studio3d.css';
const uuid = () => crypto.randomUUID();
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
type Props = {
  draft: Draft;
  layers: ZoneTileLayer[];
  change: (data: SceneData) => void;
  close: (id?: string) => void;
  history: (v: 'undo' | 'redo') => void;
};
export default function Studio3D({ draft, layers, change, close, history }: Props) {
  const p = draft.plan,
    d = draft.details ?? {},
    geo = useGeometry();
  const [initial] = useState<SceneData>(() => ({
    id: uuid(),
    variantId: uuid(),
    items: [],
    views: [],
    lens: { ...overview(p.rooms[0]), ...whole() },
  }));
  function whole() {
    const b = bounds(p.rooms.flatMap((r) => r.boundary.outer));
    return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  }
  const [preview, setPreview] = useState<SceneData>(),
    data = preview ?? draft.scene ?? initial;
  const { items, lens: l, views } = data,
    r = p.rooms.find((v) => v.id === l.room) ?? p.rooms[0];
  const [selected, select] = useState<string[]>([]),
    item = items.find((i) => selected.includes(i.id));
  const [source, inspect] = useState<string>();
  const [pending, place] = useState(''),
    [name, setName] = useState(''),
    [error, setError] = useState(''),
    [large, expand] = useState(false);
  const [ratio, setRatio] = useState(1),
    canvas = useRef<HTMLCanvasElement>(null),
    api = useRef<ReturnType<typeof viewport> | undefined>(undefined),
    svg = useRef<SVGSVGElement>(null);
  const opening = [...p.openings, ...(p.windows ?? [])].find((o) => o.id === source);
  const column = p.elements.find((e) => e.id === source);
  const [guide, show] = useState(true);
  const drag = useRef<
    { x: number; y: number; q?: Point; kind: string; data: SceneData; id?: string } | undefined
  >(undefined);
  const choices = useMemo(
    () => candidates(p, r, items, d, item && inside([item.x, item.y], r.boundary) ? item : undefined),
    [p, r, items, draft.details, item],
  );
  const variants = data.variants ?? [];
  const issues = useMemo(() => diagnostics(p, d, items), [p, draft.details, items]);
  const ok = valid(l, p, items, d);
  const box = bounds(p.rooms.flatMap((r) => r.boundary.outer)),
    pad = Math.max(box.w, box.h) * 0.16,
    s = pad / (large ? 10 : 5);
  const angle = horizontal(l.fov, ratio) / 2;
  const ray = (a: number, t: number) => [l.x + t * Math.cos(a), -l.y - t * Math.sin(a)];
  const commit = (patch: Partial<SceneData>) => {
    setPreview(undefined);
    change({ ...data, ...patch });
  };
  const camera = (patch: Partial<Lens>) => {
    if (patch.mode && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      canvas.current?.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 240 });
    commit({ lens: { ...l, ...patch } });
  };
  const patch = (value: Partial<Item>) =>
    commit({ items: items.map((i) => (selected.includes(i.id) ? { ...i, ...value } : i)) });
  useEffect(() => {
    if (!geo) return;
    setError('');
    try {
      api.current = viewport(canvas.current!, p, d, geo, layers, setError);
    } catch (e) {
      setError(String(e));
      return;
    }
    return () => {
      api.current?.dispose();
      api.current = undefined;
    };
  }, [geo, p, draft.details]);
  useEffect(() => {
    api.current?.sync(items, selected);
  }, [geo, p, draft.details, items, selected]);
  useEffect(() => {
    api.current?.update(ok ? l : { ...overview(r), ...whole() });
  }, [geo, p, draft.details, l, ok]);
  useEffect(() => api.current?.tileUpdate(layers), [geo, layers]);
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      const c = canvas.current!;
      setRatio(c.clientWidth / c.clientHeight);
    });
    observer.observe(canvas.current!);
    return () => observer.disconnect();
  }, []);
  function point(e: React.PointerEvent) {
    if (e.currentTarget === canvas.current) return api.current?.pick(e.clientX, e.clientY).q;
    const v = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return [v.x, -v.y] as Point;
  }
  function start(e: React.PointerEvent, kind: string, id?: string) {
    e.stopPropagation();
    const q = point(e);
    if (pending && !q) {
      setError('请在可见地面落点');
      return;
    }
    if (pending && q) {
      if (!p.rooms.some((v) => inside(q, v.boundary))) {
        setError('请在室内地面落点');
        return;
      }
      const i = snapFurniture({ id: uuid(), asset: pending, x: q[0], y: q[1], angle: 0, scale: 1 }, p);
      commit({ items: [...items, i] });
      select([i.id]);
      place('');
      setError('');
      return;
    }
    if (id) inspect(undefined);
    if (id) select(e.shiftKey ? [...new Set([...selected, id])] : selected.includes(id) ? selected : [id]);
    else if (kind === 'orbit') select([]);
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, q, kind, data, id };
  }
  function move(e: React.PointerEvent) {
    const g = drag.current;
    if (!g) return;
    const q = g.kind === 'orbit' || g.kind === 'pan' ? undefined : point(e),
      v = g.data.lens,
      dx = e.clientX - g.x,
      dy = e.clientY - g.y;
    if (g.kind === 'item' && (!q || !g.q)) return;
    if (g.kind === 'item' && q && g.q) {
      const tx = q[0] - g.q[0],
        ty = q[1] - g.q[1];
      setPreview({
        ...g.data,
        items: g.data.items.map((i) => {
          if (!selected.includes(i.id) && i.id !== g.id) return i;
          const next = { ...i, x: i.x + tx, y: i.y + ty };
          return e.altKey || selected.length > 1 ? next : snapFurniture(next, p);
        }),
      });
      return;
    }
    let lens = { ...v };
    if (g.kind === 'position' && q) {
      lens.x = q[0];
      lens.y = q[1];
    } else if (g.kind === 'aim' && q) lens.yaw = Math.atan2(q[1] - v.y, q[0] - v.x);
    else if (g.kind === 'pan' || v.mode === '顶视') {
      const k = box.w / canvas.current!.clientWidth / v.zoom,
        a = v.mode === '顶视' ? Math.PI / 2 : v.yaw;
      lens.x += k * (-dx * Math.sin(a) + dy * Math.cos(a));
      lens.y += k * (dx * Math.cos(a) + dy * Math.sin(a));
    } else {
      lens.yaw += dx * 0.008;
      lens.pitch = clamp(v.pitch + dy * 0.006, 0.1, 1.55);
    }
    setPreview({ ...g.data, lens });
  }
  const handlers = {
    onPointerMove: move,
    onPointerUp: () => {
      if (drag.current && preview) commit({});
      drag.current = undefined;
    },
    onPointerCancel: () => {
      drag.current = undefined;
      setPreview(undefined);
    },
  };
  function save(id?: string) {
    const c = document.createElement('canvas');
    c.width = 180;
    c.height = 180 / ratio;
    c.getContext('2d')!.drawImage(canvas.current!, 0, 0, c.width, c.height);
    const view = {
      id: id ?? uuid(),
      name: name || views.find((v) => v.id === id)?.name || r.name || '视角 ' + (views.length + 1),
      sceneId: data.id,
      lens: l,
      image: c.toDataURL('image/jpeg', 0.72),
    };
    commit({ views: id ? views.map((v) => (v.id === id ? view : v)) : [...views, view] });
    setName('');
  }
  const warning = issues.find((v) => !v.startsWith('局部')) ?? issues[0];
  const controls = (
    <div className="lensbar">
      {(['轴测', '顶视', '室内', '自由'] as const).map((mode) => (
        <button
          key={mode}
          aria-pressed={l.mode === mode}
          onClick={() =>
            mode === '室内'
              ? choices[0]
                ? camera(choices[0])
                : setError('无安全机位，请调整布局')
              : camera({ ...overview(r), ...whole(), mode })
          }
        >
          {mode}
        </button>
      ))}
      <button onClick={() => camera({ ...overview(r), ...whole() })}>复位</button>
      <button onClick={() => camera({ tiles: !l.tiles })} aria-pressed={l.tiles}>
        砖缝
      </button>
    </div>
  );
  return (
    <div className="space3">
      <aside>
        <button onClick={() => close(r.id)}>← 返回建模</button>
        <h3>白模家具</h3>
        <div className="library">
          {catalog.map((a) => (
            <button
              key={a.id}
              title={Math.round(a.w) + ' × ' + Math.round(a.d) + ' mm'}
              aria-pressed={pending === a.id}
              onClick={() => place(pending === a.id ? '' : a.id)}
            >
              {a.name}
            </button>
          ))}
        </div>
        {pending && <p>点击平面或白模地面放置</p>}
        {opening && !item && (
          <p>
            {'sillMm' in opening ? '窗户' : '门洞'} · 宽 {Math.round(opening.spanMm[1] - opening.spanMm[0])}{' '}
            mm
            <br />
            距墙起点 {Math.round(opening.spanMm[0])} mm
            <br />
            <button onClick={() => close(opening.id)}>编辑门窗</button>
          </p>
        )}
        {column && !item && <button onClick={() => close(column.id)}>编辑构件</button>}
        {item && (
          <>
            <h3>
              {catalog.find((a) => a.id === item.asset)?.name} · 已选 {selected.length}
            </h3>
            <p>{Object.values(dimensions(item)).map(Math.round).join(' × ')} mm</p>
            <label>
              旋转 °
              <input type="number" value={item.angle} onChange={(e) => patch({ angle: +e.target.value })} />
            </label>
            <label>
              比例 %
              <input
                type="range"
                min={50}
                max={150}
                value={item.scale * 100}
                onChange={(e) => patch({ scale: +e.target.value / 100 })}
              />
            </label>
            <button onClick={() => patch({ angle: (item.angle + 90) % 360 })}>转 90°</button>
            <button
              onClick={() => {
                const copies = items
                  .filter((i) => selected.includes(i.id))
                  .map((i) => ({ ...i, id: uuid(), x: i.x + 300, y: i.y + 300 }));
                commit({ items: [...items, ...copies] });
                select(copies.map((i) => i.id));
              }}
            >
              复制
            </button>
            <button
              onClick={() => {
                commit({ items: items.filter((i) => !selected.includes(i.id)) });
                select([]);
              }}
            >
              删除
            </button>
          </>
        )}
        <h3>布局方案</h3>
        <select
          aria-label="切换布局"
          value={data.variantId}
          onChange={(e) => {
            const variant = variants.find((v) => v.id === e.target.value)!;
            commit({
              variantId: variant.id,
              variantName: variant.name,
              items: variant.items,
              variants: [
                ...variants.filter((v) => v !== variant),
                { id: data.variantId, name: data.variantName ?? '原方案', items },
              ],
            });
            select([]);
          }}
        >
          <option value={data.variantId}>{data.variantName ?? '原方案'}</option>
          {variants.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
        <button
          onClick={() =>
            commit({
              variantId: uuid(),
              variantName: '方案 ' + (variants.length + 2),
              variants: [...variants, { id: data.variantId, name: data.variantName ?? '原方案', items }],
            })
          }
        >
          另存布局
        </button>
        <h3>历史</h3>
        <button onClick={() => history('undo')}>撤销</button>
        <button onClick={() => history('redo')}>重做</button>
        {guide && (
          <p>
            拖动家具调整位置，Shift 多选。拖动白模环绕，右拖平移，滚轮缩放。室内可在平面拖动蓝点与方向线。
            <button onClick={() => show(false)}>知道了</button>
          </p>
        )}
        <p onClick={() => setError('')} role="status">
          {error ||
            (!ok ? '机位失效，暂显示全屋' : warning || (!p.walls.length ? '仅净轮廓，无墙体记录' : ''))}
        </p>
      </aside>
      <section>
        {controls}
        <div className="viewport">
          <canvas
            ref={canvas}
            style={
              l.ratio
                ? { aspectRatio: l.ratio, width: 'min(100cqw, ' + 100 * l.ratio + 'cqh)', height: 'auto' }
                : { width: '100%', height: '100%' }
            }
            {...handlers}
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={(e) => {
              const hit = api.current?.pick(e.clientX, e.clientY),
                id = hit?.id;
              inspect(hit?.source);
              start(e, e.button === 2 ? 'pan' : id ? 'item' : 'orbit', id);
            }}
            onWheel={(e) =>
              camera(
                l.mode === '室内'
                  ? { fov: clamp(l.fov + Math.sign(e.deltaY) * 2, 38, 65) }
                  : { zoom: clamp(l.zoom * Math.exp(-e.deltaY * 0.001), 0.3, 6) },
              )
            }
          />
        </div>
      </section>
      <aside>
        <select
          aria-label="定位房间"
          value={r.id}
          onChange={(e) => {
            const v = p.rooms.find((a) => a.id === e.target.value)!;
            select([]);
            camera({ ...overview(v), zoom: 1.45 });
          }}
        >
          {p.rooms.map((v, i) => (
            <option key={v.id} value={v.id}>
              {v.name || '房间 ' + (i + 1)}
            </option>
          ))}
        </select>
        <div className={large ? 'map wide' : 'map'}>
          <svg
            ref={svg}
            {...handlers}
            onPointerDown={(e) => {
              if (pending) start(e, 'place');
              else select([]);
            }}
            viewBox={[box.x - pad, -box.y - box.h - pad, box.w + pad * 2, box.h + pad * 2].join(' ')}
          >
            {p.rooms.map((v) => (
              <path key={v.id} d={polygonPath(v.boundary)} fill="none" stroke="#888" strokeWidth={s * 0.08} />
            ))}
            <Drawing plan={p} size={s} details={d} mini={!large} />
            {items.map((i) => (
              <Projection
                key={i.id}
                item={i}
                active={selected.includes(i.id)}
                onStart={(e) => start(e, 'item', i.id)}
              />
            ))}
            {l.mode === '室内' && (
              <g fill="#2874a8" stroke="#2874a8" strokeWidth={s * 0.12}>
                <polygon
                  points={[[l.x, -l.y], ray(l.yaw - angle, 6 * s), ray(l.yaw + angle, 6 * s)].join(' ')}
                  fillOpacity=".12"
                  pointerEvents="none"
                />
                <circle cx={l.x} cy={-l.y} r={s * 0.85} onPointerDown={(e) => start(e, 'position')} />
                <circle
                  cx={ray(l.yaw, 5 * s)[0]}
                  cy={ray(l.yaw, 5 * s)[1]}
                  r={s * 0.7}
                  onPointerDown={(e) => start(e, 'aim')}
                />
              </g>
            )}
          </svg>
          <button onClick={() => expand(!large)}>{large ? '收起平面' : '放大平面'}</button>
        </div>
        <h3>室内机位</h3>
        {choices.map((v, i) => (
          <button key={i} onClick={() => camera(v)}>
            候选 {i + 1}
          </button>
        ))}
        {l.mode === '室内' && (
          <>
            <label>
              眼高 {l.height} mm
              <input
                type="range"
                min={450}
                max={2100}
                step={25}
                value={l.height}
                onChange={(e) => camera({ height: +e.target.value })}
              />
            </label>
            <label>
              垂直视角 {l.fov}°
              <input
                type="range"
                min={38}
                max={65}
                value={l.fov}
                onChange={(e) => camera({ fov: +e.target.value })}
              />
            </label>
          </>
        )}
        <select aria-label="构图" value={l.ratio} onChange={(e) => camera({ ratio: +e.target.value })}>
          <option value={0}>适应画布</option>
          <option value={16 / 9}>16 ∶ 9</option>
          <option value={1}>正方形</option>
          <option value={0.75}>3 ∶ 4</option>
        </select>
        <h3>保存视角</h3>
        <input placeholder="视角名称" value={name} onChange={(e) => setName(e.target.value)} />
        <button disabled={!ok || !!error} onClick={() => save()}>
          保存视角
        </button>
        {views.map((v) => (
          <div key={v.id}>
            <button
              onClick={() => {
                camera(v.lens);
                setName(v.name);
              }}
            >
              <img src={v.image} width="54" />
              {v.name}
              {valid(v.lens, p, items, d) ? '' : ' · 已失效'}
            </button>
            <button disabled={!ok} onClick={() => save(v.id)}>
              更新
            </button>
            <button
              onClick={() => commit({ views: [...views, { ...v, id: uuid(), name: v.name + ' 副本' }] })}
            >
              复制
            </button>
            <button onClick={() => commit({ views: views.filter((w) => w !== v) })}>删除</button>
          </div>
        ))}
      </aside>
    </div>
  );
}
