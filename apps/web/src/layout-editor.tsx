import { useState, useRef } from 'react';
import type { PointerEvent } from 'react';
import type { Point, FloorPlan, Ring } from '@tessora/contracts';
import { dimensions, footprint, type SceneData, type Item } from './lens';
import { diagnostics, snapFurniture, separation } from './layout-check';
import { axis, level, inside, type Details } from './building';
import { catalog, sets } from './catalog';
import { FurnitureLibrary } from './furniture-library';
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
  // A newly placed set uses a common pivot until the selection changes.
  // Manual multi-selection keeps the editor's existing per-item rotation.
  const placedSet = useRef<string[]>([]);
  const drag = useRef<{ start: Point; axis?: string; ids: string[]; next?: Item[] } | undefined>(undefined);
  const items = preview ?? scene?.items ?? [],
    selected = items.filter((i) => ids.includes(i.id)),
    item = selected[0],
    wholeSet = selected.length > 1 && ids === placedSet.current;
  function change(patch: Partial<SceneData>) {
    if (!scene) return;
    if (patch.items) {
      const next = patch.items;
      patch.items = next
        .map((child) => {
          if (!child.host) return child;
          const before = scene.items.find((i) => i.id === child.host),
            after = next.find((i) => i.id === child.host);
          if (!before || !after) return child;
          const rotation = ((after.angle - before.angle) * Math.PI) / 180;
          const x = child.x - before.x,
            y = child.y - before.y;
          return {
            ...child,
            x: after.x + x * Math.cos(rotation) - y * Math.sin(rotation),
            y: after.y + x * Math.sin(rotation) + y * Math.cos(rotation),
            angle: child.angle + after.angle - before.angle,
            elevation: (after.elevation ?? 0) + dimensions(after).h,
          };
        })
        .filter(
          (child) => !scene.items.some((i) => i.id === child.host) || next.some((i) => i.id === child.host),
        );
    }
    save({ ...scene, ...patch });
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
      const group = sets.find(s => s.id === pending);
      if (group) {
        const added = group.items.map(({asset, x, y, angle}) => ({
          id: uuid(), asset, angle, x: q[0] + x, y: q[1] + y, scale: 1,
        }));
        change({ items: [...items, ...added] });
        placedSet.current = added.map(i => i.id);
        select(placedSet.current);
        place('');
        return;
      }
      const i: Item = snapFurniture(
        { asset: pending, id: uuid(), angle: 0, scale: 1, x: q[0], y: q[1] },
        plan,
      );
      const asset = catalog.find((a) => a.id === pending)!;
      const room = plan.rooms.find((r) => inside(q, r.boundary))!;
      if (asset.anchor === 'ceiling') {
        i.elevation = Math.max(0, level(room, d).height - asset.h);
        i.host = room.id;
      }
      if (asset.anchor === 'surface') {
        const support = items.find(
          (v) => inside(q, footprint(v)) && ['coffee', 'table', 'desk', 'night', 'case'].includes(v.asset),
        );
        if (!support) {
          report('请点击桌面或柜面放置');
          return;
        }
        i.elevation = (support.elevation ?? 0) + dimensions(support).h;
        i.host = support.id;
      }
      if (asset.anchor === 'wall' || pending.startsWith('curtain')) {
        // Wall placement uses the existing wall axis helper below.
        const nearest = plan.walls
          .map((w) => ({ w, a: axis(w) }))
          .sort(
            (u, v) =>
              Math.abs(
                (q[0] - u.a.point(0, 0)[0]) * Math.sin(u.a.a) - (q[1] - u.a.point(0, 0)[1]) * Math.cos(u.a.a),
              ) -
              Math.abs(
                (q[0] - v.a.point(0, 0)[0]) * Math.sin(v.a.a) - (q[1] - v.a.point(0, 0)[1]) * Math.cos(v.a.a),
              ),
          )[0];
        if (nearest) {
          i.host = nearest.w.id;
          i.angle = (nearest.a.a * 180) / Math.PI;
          const origin = nearest.a.point(0, 0);
          const along =
            (q[0] - origin[0]) * Math.cos(nearest.a.a) + (q[1] - origin[1]) * Math.sin(nearest.a.a);
          const side = inside(nearest.a.point(along, nearest.w.thickness / 2 + asset.d / 2), room.boundary)
            ? 1
            : -1;
          [i.x, i.y] = nearest.a.point(along, side * (nearest.w.thickness / 2 + asset.d / 2));
          i.elevation = pending.startsWith('curtain')
            ? Math.max(0, level(room, d).height - asset.h)
            : Math.max(0, 1450 - asset.h / 2);
        }
      }
      change({ items: [...items, i] });
      select([i.id]);
      place('');
      return;
    }
    const handle = (e.target as Element).closest('[data-layout-axis]')?.getAttribute('data-layout-axis');
    if (handle && item && ids.length === 1) {
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { start: q, ids: [item.id], axis: handle };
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
      if (g.axis === 'rotate') {
        const heading = (point: Point) => Math.atan2(point[1] - i.y, point[0] - i.x);
        const angle = i.angle + (heading(q) - heading(g.start)) * 180 / Math.PI;
        return { ...i, angle: ((angle % 360) + 360) % 360 };
      }
      if (g.axis === 'x') return { ...i, x: i.x + dx };
      if (g.axis === 'y') return { ...i, y: i.y + dy };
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
  function rotate(degrees: number) {
    if (!wholeSet) {
      update(i => ({ ...i, angle: (i.angle + degrees) % 360 }));
      return;
    }
    const corners = selected.flatMap(i => footprint(i).outer);
    const middle = (k: number) => {
      const values = corners.map(p => p[k]);
      return (Math.min(...values) + Math.max(...values)) / 2;
    };
    const x = middle(0), y = middle(1);
    const a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    update(i => ({
      ...i, angle: (i.angle + degrees + 360) % 360,
      x: x + (i.x - x) * c - (i.y - y) * s,
      y: y + (i.x - x) * s + (i.y - y) * c,
    }));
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
  const canvasFields = () => ids.length === 1 && item && (
    <div className="layout-canvas-editor" data-layout-inputs>
      <div className="layout-fields">
        {field('中心 X', item.x, (x) => update((i) => ({ ...i, x })))}
        {field('中心 Y', item.y, (y) => update((i) => ({ ...i, y })))}
        {field('旋转 °', item.angle, (angle) => update((i) => ({ ...i, angle })))}
        {(['w', 'd', 'h'] as const).map((key, index) => {
          const size = dimensions(item)[key];
          return <div key={key}>
            {field(['宽度', '进深', '高度'][index], size, (value) => update((i) => {
              const factors: [number, number, number] = [...(i.factors ?? [1, 1, 1])];
              factors[index] *= value / size;
              return { ...i, factors };
            }), 1)}
          </div>;
        })}
      </div>
    </div>
  );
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
        {(error || pending) && <p role="status">{error || '点击画布放置 · Esc 取消'}</p>}
        {item && (
          <>
            <strong>
              {catalog.find((a) => a.id === item.asset)?.name} · 已选 {selected.length} 件
            </strong>
            {selected.length > 1 && <div className="layout-fields">
              {wholeSet
                ? field('整体旋转 °', item.angle, angle => rotate(angle - item.angle))
                : field('旋转 °', item.angle, angle => update(i => ({ ...i, angle })))}
              {wholeSet && <label>编辑单件
                <select style={{width: '100%'}} value="" onChange={e => select([e.target.value])}>
                  <option value="" disabled>选择家具</option>
                  {selected.map((member, index) => <option key={member.id} value={member.id}>
                    {index + 1} · {catalog.find(a => a.id === member.asset)?.name}
                  </option>)}
                </select>
              </label>}
            </div>}
            <p>
              单位 mm · {room ? '距墙 ' + distance(box, room.boundary.outer) : '中心越界'}
              {Number.isFinite(near) ? ' · 距家具 ' + near : ''}
            </p>
            <div className="layout-grid">
              <button onClick={() => rotate(90)}>旋转 90°</button>
              <button
                onClick={() => {
                  const copies = selected.map((i) => ({ ...i, id: uuid(), x: i.x + 300, y: i.y + 300 }));
                  change({ items: [...items, ...copies] });
                  const copyIds = copies.map(i => i.id);
                  if (wholeSet) placedSet.current = copyIds;
                  select(copyIds);
                }}
              >
                复制
              </button>
              <button onClick={remove}>删除</button>
            </div>
          </>
        )}
        <details className="furniture-catalog" open={!item}>
          <summary>家具库</summary>
          <FurnitureLibrary pending={pending} onPick={id => {
            place(id);
            select([]);
            report('');
          }}/>
        </details>
        <details><summary>布局方案</summary>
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
        </details>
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
  return { open, setOpen, panel, canvasFields, down, move, end, remove, reset, items, ids, pending, place, item };
}
export type LayoutEditor = ReturnType<typeof useLayoutEditor>;
