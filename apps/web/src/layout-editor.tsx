import { useState, useRef } from 'react';
import type { PointerEvent } from 'react';
import type { Point, FloorPlan, Ring } from '@tessora/contracts';
import { dimensions, footprint, type SceneData, type Item } from './lens';
import { diagnostics, snapFurniture, separation } from './layout-check';
import { inside, type Details } from './building';
import { catalog } from './catalog';
import './layout-editor.css';
const uuid = () => crypto.randomUUID();
function distance(a: Ring, b: Ring) {
  const closest = (u: Ring, v: Ring) =>
    Math.min(
      ...u.flatMap(([x, y]) =>
        v.map(([m, n], j) => {
          const [r, s] = v[(j + 1) % v.length],
            dx = r - m,
            dy = s - n;
          const t = Math.max(0, Math.min(1, ((x - m) * dx + (y - n) * dy) / (dx * dx + dy * dy || 1)));
          return Math.hypot(x - m - t * dx, y - n - t * dy);
        }),
      ),
    );
  return Math.round(Math.min(closest(a, b), closest(b, a)));
}
export function useLayoutEditor(
  plan: FloorPlan,
  d: Details,
  scene: SceneData | undefined,
  save: (v: SceneData) => void,
) {
  const [open, setOpen] = useState(false),
    [pending, place] = useState(''),
    [ids, select] = useState<string[]>([]),
    [preview, show] = useState<Item[]>(),
    [error, report] = useState('');
  const drag = useRef<{ start: Point; ids: string[]; next?: Item[] } | undefined>(undefined);
  const items = preview ?? scene?.items ?? [],
    selected = items.filter((i) => ids.includes(i.id)),
    item = selected[0];
  function change(patch: Partial<SceneData>) {
    if (scene) save({ ...scene, ...patch });
  }
  function reset() {
    setOpen(false);
    place('');
    select([]);
    show(undefined);
    drag.current = undefined;
    report('');
  }
  function remove() {
    change({ items: items.filter((i) => !ids.includes(i.id)) });
    select([]);
  }
  function down(e: PointerEvent<SVGSVGElement>, q: Point) {
    report('');
    if (pending) {
      if (!plan.rooms.some((r) => inside(q, r.boundary))) {
        report('请在房间净轮廓内放置');
        return;
      }
      const i = snapFurniture({ asset: pending, id: uuid(), angle: 0, scale: 1, x: q[0], y: q[1] }, plan);
      change({ items: [...items, i] });
      select([i.id]);
      place('');
      return;
    }
    const id = [...items].reverse().find((i) => inside(q, footprint(i)))?.id;
    if (!id) {
      select([]);
      return;
    }
    const next = e.shiftKey
      ? ids.includes(id)
        ? ids.filter((v) => v !== id)
        : [...ids, id]
      : ids.includes(id)
        ? ids
        : [id];
    select(next);
    if (!next.includes(id)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { start: q, ids: next };
  }
  function move(e: PointerEvent, q: Point) {
    const g = drag.current;
    if (!g || !scene) return;
    const dx = q[0] - g.start[0],
      dy = q[1] - g.start[1];
    if (!g.next && Math.hypot(dx, dy) < 2) return;
    g.next = scene.items.map((i) => {
      if (!g.ids.includes(i.id)) return i;
      const t = { ...i, x: i.x + dx, y: i.y + dy };
      return e.altKey || g.ids.length > 1 ? t : snapFurniture(t, plan);
    });
    show(g.next);
  }
  function end(cancel = false) {
    if (!cancel && drag.current?.next) change({ items: drag.current.next });
    show(undefined);
    drag.current = undefined;
  }
  function update(fn: (i: Item) => Item) {
    change({ items: items.map((i) => (ids.includes(i.id) ? fn(i) : i)) });
  }
  function field(label: string, value: number, set: (n: number) => void, min = -1000000) {
    return (
      <label>
        {label}
        <input
          type="number"
          key={item.id + label + value}
          min={min}
          max={1000000}
          step="any"
          defaultValue={+value.toFixed(2)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          onBlur={(e) => {
            if (!e.target.value || !e.target.checkValidity()) {
              e.target.value = String(value);
              return;
            }
            const n = +e.target.value;
            if (n !== +value.toFixed(2)) set(n);
          }}
        />
      </label>
    );
  }
  const panel = () => {
    if (!scene) return null;
    const variants = scene.variants ?? [],
      notes = diagnostics(plan, d, items);
    const room = item && plan.rooms.find((r) => inside([item.x, item.y], r.boundary));
    const box = item && footprint(item).outer;
    const near =
      item &&
      Math.min(
        ...items
          .filter((i) => i !== item)
          .map((i) => {
            const b = footprint(i).outer;
            return separation(box, b) < 0 ? 0 : distance(box, b);
          }),
      );
    return (
      <div className="layout-editor">
        <div className="layout-grid">
          {catalog.map((a) => (
            <button
              key={a.id}
              aria-pressed={pending === a.id}
              title={[a.w, a.d, a.h].map(Math.round).join(' × ') + ' mm'}
              onClick={() => {
                place(pending === a.id ? '' : a.id);
                select([]);
                report('');
              }}
            >
              {a.name}
            </button>
          ))}
        </div>
        <p>{error || (pending ? '点击平面放置 · Esc 取消' : '拖动移位 · Shift 多选 · Alt 暂停吸附')}</p>
        {item && (
          <>
            <strong>
              {catalog.find((a) => a.id === item.asset)?.name} · 已选 {selected.length} 件
            </strong>
            <div className="layout-fields">
              {selected.length === 1 && (
                <>
                  {field('中心 X', item.x, (x) => update((i) => ({ ...i, x })))}
                  {field('中心 Y', item.y, (y) => update((i) => ({ ...i, y })))}
                  {(['w', 'd', 'h'] as const).map((k, j) => {
                    const n = dimensions(item)[k];
                    return (
                      <div key={k}>
                        {field(
                          ['宽度', '进深', '高度'][j],
                          n,
                          (v) =>
                            update((i) => {
                              const factors: [number, number, number] = [...(i.factors ?? [1, 1, 1])];
                              factors[j] *= v / n;
                              return { ...i, factors };
                            }),
                          1,
                        )}
                      </div>
                    );
                  })}
                </>
              )}
              {field('旋转 °', item.angle, (angle) => update((i) => ({ ...i, angle })))}
            </div>
            <p>
              单位 mm · {room ? '距墙 ' + distance(box, room.boundary.outer) : '中心越界'}
              {Number.isFinite(near) ? ' · 距家具 ' + near : ''}
            </p>
            <div className="layout-grid">
              <button onClick={() => update((i) => ({ ...i, angle: (i.angle + 90) % 360 }))}>旋转 90°</button>
              <button
                onClick={() => {
                  const copies = selected.map((i) => ({ ...i, id: uuid(), x: i.x + 300, y: i.y + 300 }));
                  change({ items: [...items, ...copies] });
                  select(copies.map((i) => i.id));
                }}
              >
                复制
              </button>
              <button onClick={remove}>删除</button>
            </div>
          </>
        )}
        <h3>布局方案</h3>
        <select
          aria-label="切换布局"
          value={scene.variantId}
          onChange={(e) => {
            const variant = variants.find((v) => v.id === e.target.value)!;
            change({
              variantId: variant.id,
              variantName: variant.name,
              items: variant.items,
              variants: [
                ...variants.filter((v) => v !== variant),
                { id: scene.variantId, name: scene.variantName ?? '原方案', items },
              ],
            });
            select([]);
          }}
        >
          <option value={scene.variantId}>{scene.variantName ?? '原方案'}</option>
          {variants.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
        <button
          onClick={() =>
            change({
              variantId: uuid(),
              variantName: '方案 ' + (variants.length + 2),
              variants: [...variants, { id: scene.variantId, name: scene.variantName ?? '原方案', items }],
            })
          }
        >
          另存布局
        </button>
        {notes.length > 0 && (
          <details open>
            <summary>布局提醒 · {notes.length}</summary>
            {notes.map((n) => (
              <p key={n}>{n}</p>
            ))}
          </details>
        )}
      </div>
    );
  };
  return { open, setOpen, panel, down, move, end, remove, reset, items, ids, pending, place, item };
}
export type LayoutEditor = ReturnType<typeof useLayoutEditor>;
