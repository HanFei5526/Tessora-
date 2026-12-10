import { useState } from 'react';
import type { FormEvent } from 'react';
import { validatePolygon } from '@tessora/contracts';
import type { ArchitecturalElement, FloorPlan, Opening, Room, SpatialConnection, Wall } from '@tessora/contracts';
import {
  convertRoomMode, placeOpening, polygonArea, rectangle, removeOpening, removeWall,
  updateRectangularRoom, updateWallProperties,
} from '@tessora/spatial';

interface Props {
  readonly plan: FloorPlan;
  readonly room?: Room;
  readonly wall?: Wall;
  readonly opening?: Opening;
  readonly connection?: SpatialConnection;
  readonly column?: ArchitecturalElement;
  readonly defaultWallThickness: number;
  readonly onApply: (plan: FloorPlan, focusRoomId?: string) => void;
  readonly onError: (message: string) => void;
  readonly makeId: () => string;
}

const fmt = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });

export function HybridRoomForm({
  plan, room, wall, opening, connection, column, defaultWallThickness, onApply, onError, makeId,
}: Props) {
  const isRectWall = room?.wallBoundary?.kind === 'rectangular-wall-axes';
  const wallIds = isRectWall ? room?.wallBoundary?.wallIds : undefined;
  const south = plan.walls.find(item => item.id === wallIds?.[0]);
  const east = plan.walls.find(item => item.id === wallIds?.[1]);
  const door = south && plan.openings.find(item => item.wallId === south.id);

  const [convertThickness, setConvertThickness] = useState(defaultWallThickness);
  const maxX = Math.max(0, ...plan.rooms.flatMap(item => item.boundary.outer.map(([x]) => x)));
  const [originX, originY] = south?.axis[0] ?? [plan.rooms.length ? maxX + 800 : 0, 0];
  const connected = plan.connections.some(item => item.rooms.includes(room?.id ?? ''));
  const canUpdateRect = room && (isRectWall || (!room.wallBoundary && !connected)) ? room : undefined;
  const columnXs = column?.footprint.outer.map(([x]) => x) ?? [];
  const columnYs = column?.footprint.outer.map(([, y]) => y) ?? [];
  const columnWidth = Math.max(...columnXs) - Math.min(...columnXs);
  const columnDepth = Math.max(...columnYs) - Math.min(...columnYs);

  function submitRect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const number = (key: string) => Number(data.get(key));
    const replace = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'update';
    const id = replace && canUpdateRect ? canUpdateRect.id : makeId();
    const gap = number('door-width');
    const result = updateRectangularRoom(plan, {
      id, origin: [number('x'), number('y')], width: number('width'), height: number('height'),
      thickness: number('thickness'),
      ...(gap > 0 ? { southOpening: { offset: number('door-offset'), width: gap } } : {}),
    }, makeId());
    if (!result.ok) { onError(result.issues.map(issue => issue.message).join(' ')); return; }
    onApply(result.value, id);
  }

  function submitWallEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!wall) return;
    const data = new FormData(event.currentTarget);
    const thickness = Number(data.get('thickness'));
    const x1 = Number(data.get('x1'));
    const y1 = Number(data.get('y1'));
    const x2 = Number(data.get('x2'));
    const y2 = Number(data.get('y2'));
    const result = updateWallProperties(plan, wall.id, { axis: [[x1, y1], [x2, y2]], thickness }, makeId());
    if (!result.ok) { onError(result.issues.map(issue => issue.message).join(' ')); return; }
    onApply(result.value);
  }

  function submitNewOpening(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!wall) return;
    const data = new FormData(event.currentTarget);
    const result = placeOpening(plan, {
      id: makeId(), wallId: wall.id,
      offsetMm: Number(data.get('offset')), widthMm: Number(data.get('width')),
    }, makeId());
    if (!result.ok) { onError(result.issues.map(issue => issue.message).join(' ')); return; }
    onApply(result.value);
  }

  function submitOpeningEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!opening) return;
    const data = new FormData(event.currentTarget);
    const result = placeOpening(plan, {
      id: opening.id, wallId: String(data.get('wallId')),
      offsetMm: Number(data.get('offset')), widthMm: Number(data.get('width')),
    }, makeId());
    if (!result.ok) { onError(result.issues.map(issue => issue.message).join(' ')); return; }
    onApply(result.value);
  }

  function submitColumnEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!column) return;
    const data = new FormData(event.currentTarget);
    const [x, y, width, depth] = ['x', 'y', 'width', 'depth'].map(name => Number(data.get(name)));
    const footprint = validatePolygon(rectangle([x - width / 2, y - depth / 2], width, depth));
    if (!footprint.ok) { onError('请输入有效的柱子位置和尺寸。'); return; }
    const role = data.has('exclude') ? 'confirmed-exclusion' : 'reference';
    onApply({ ...plan, revision: makeId(), elements: plan.elements.map(element => element.id === column.id
      ? { ...element, footprint: footprint.value, role } : element) });
  }

  function renameRoom(name: string) {
    if (!room) return;
    const rooms = plan.rooms.map(item => item.id === room.id ? { ...item, name: name.trim() || undefined } : item);
    onApply({ ...plan, revision: makeId(), rooms }, room.id);
  }

  function deleteRoom() {
    if (!room) return;
    if (room.wallBoundary) {
      onError('墙体派生房间由围合墙网决定，请删除或拆开对应墙段。');
      return;
    }
    const rooms = plan.rooms.filter(item => item.id !== room.id);
    onApply({ ...plan, revision: makeId(), rooms }, rooms[0]?.id);
  }

  const wallLength = wall ? Math.round(Math.hypot(wall.axis[1][0] - wall.axis[0][0], wall.axis[1][1] - wall.axis[0][1])) : 0;

  return (
    <>
      {wall && (
        <section className="section">
          <h2>墙体 · {wallLength} mm</h2>
          <p className="muted">只修改所选墙段，相邻房间净边界同步更新。</p>
          <form onSubmit={submitWallEdit} key={wall.id + ':' + wall.thickness + ':' + wall.axis.flat().join(',')}>
            <div className="fields">
              <label>墙厚（mm）<input aria-label="选中墙厚（毫米）" name="thickness" list="wall-thickness-options" type="number" min="1" step="any" required defaultValue={wall.thickness} /></label>
            </div>
            <details className="subform"><summary>调整墙体端点</summary>
            <div className="fields">
              <label>起点 X<input name="x1" type="number" step="any" required defaultValue={wall.axis[0][0]} /></label>
              <label>起点 Y<input name="y1" type="number" step="any" required defaultValue={wall.axis[0][1]} /></label>
              <label>终点 X<input name="x2" type="number" step="any" required defaultValue={wall.axis[1][0]} /></label>
              <label>终点 Y<input name="y2" type="number" step="any" required defaultValue={wall.axis[1][1]} /></label>
            </div>
            </details>
            <div className="run-actions">
              <button type="submit" className="primary">应用到这面墙</button>
              <button type="button" onClick={() => {
                const res = removeWall(plan, wall.id, makeId(), makeId);
                if (!res.ok) { onError(res.issues.map(i => i.message).join(' ')); return; }
                onApply(res.value);
              }}>
                删除墙体
              </button>
            </div>
          </form>
          <form onSubmit={submitNewOpening} className="subform">
            <h3>在此墙添加门洞</h3>
            <div className="fields">
              <label>距起点偏移（mm）<input name="offset" type="number" min="0" step="any" required defaultValue={Math.max(100, Math.round(wallLength / 2 - 450))} /></label>
              <label>门洞宽度（mm）<input name="width" type="number" min="1" step="any" required defaultValue={Math.min(900, Math.max(200, wallLength - 200))} /></label>
            </div>
            <div className="run-actions"><button type="submit">添加门洞</button></div>
          </form>
        </section>
      )}

      {opening && (
        <section className="section">
          <h2>门洞位置和尺寸</h2>
          <p className="muted">拖到原墙的另一位置或其他墙段，也可在这里精确调整。</p>
          <p className="muted">
            连通：{connection?.rooms.map(id => id ? (plan.rooms.find(r => r.id === id)?.name ?? id.slice(0, 6)) : '外部').join(' ↔ ') ?? '未识别连通房间'}
          </p>
          <form onSubmit={submitOpeningEdit} key={opening.id + ':' + opening.wallId + ':' + opening.spanMm.join(',')}>
            <label>所在墙段<select name="wallId" defaultValue={opening.wallId}>
              {plan.walls.map(({ id, axis }, i) => <option value={id} key={id}>
                墙段 {i + 1} · ({axis[0].map(n => fmt.format(n)).join(', ')}) → ({axis[1].map(n => fmt.format(n)).join(', ')})
              </option>)}
            </select></label>
            <div className="fields">
              <label>距墙起点（mm）<input name="offset" type="number" min="0" step="any" required defaultValue={opening.spanMm[0]} /></label>
              <label>门洞宽度（mm）<input name="width" type="number" min="1" step="any" required defaultValue={opening.spanMm[1] - opening.spanMm[0]} /></label>
            </div>
            <div className="run-actions">
              <button type="submit" className="primary">更新门洞</button>
              <button type="button" onClick={() => onApply(removeOpening(plan, opening.id, makeId()))}>删除门洞</button>
            </div>
          </form>
        </section>
      )}

      {column && (
        <section className="section">
          <h2>矩形柱</h2>
          <form onSubmit={submitColumnEdit}>
            <div className="fields">
              <label>中心 X（mm）<input name="x" type="number" step="any" required defaultValue={Math.min(...columnXs) + columnWidth / 2} /></label>
              <label>中心 Y（mm）<input name="y" type="number" step="any" required defaultValue={Math.min(...columnYs) + columnDepth / 2} /></label>
              <label>柱宽（mm）<input name="width" type="number" min="1" step="any" required defaultValue={columnWidth} /></label>
              <label>柱深（mm）<input name="depth" type="number" min="1" step="any" required defaultValue={columnDepth} /></label>
            </div>
            <label className="check-item"><input name="exclude" type="checkbox" defaultChecked={column.role === 'confirmed-exclusion'} />从铺贴范围扣除柱子占地</label>
            <div className="run-actions">
              <button type="submit" className="primary">更新柱子</button>
              <button type="button" onClick={() => onApply({ ...plan, revision: makeId(), elements: plan.elements.filter(element => element.id !== column.id) })}>删除柱子</button>
            </div>
          </form>
        </section>
      )}

      {room && !wall && !opening && !column && (
        <section className="section">
          <p className="muted">
            {room.wallBoundary ? '由围合墙体自动生成' : '手动绘制净边界'} · 净面积 {fmt.format(polygonArea(room.boundary) / 1e6)} m²
          </p>
          <label>
            房间名称
            <input
              key={room.id + ':' + (room.name ?? '')}
              defaultValue={room.name ?? ''}
              placeholder="例如：客厅 / 主卧"
              onBlur={event => {
                if (event.target.value !== (room.name ?? '')) renameRoom(event.target.value);
              }}
            />
          </label>
          <div className="run-actions">
            {!room.wallBoundary && (
              <>
                <label style={{ flex: '1 1 95px' }}>
                  添加墙体厚度
                  <input type="number" min="1" value={convertThickness} onChange={e => setConvertThickness(Number(e.target.value) || 200)} />
                </label>
                <button type="button" onClick={() => {
                  const res = convertRoomMode(plan, room.id, { mode: 'wall', thickness: convertThickness }, makeId(), makeId);
                  if (!res.ok) { onError(res.issues.map(i => i.message).join(' ')); return; }
                  onApply(res.value, room.id);
                }}>转为墙体模型</button>
                <button type="button" onClick={deleteRoom}>删除房间</button>
              </>
            )}
          </div>
        </section>
      )}

      <details className="section" open={!room}>
        <summary>{south ? '编辑矩形房间尺寸' : '按尺寸新建矩形房间'}</summary>
        <form onSubmit={submitRect}>
          <div className="fields">
            <label>房间宽（mm）<input name="width" type="number" step="any" min="1" required defaultValue={south ? south.axis[1][0] - originX : 4200} /></label>
            <label>房间长（mm）<input name="height" type="number" step="any" min="1" required defaultValue={east ? east.axis[1][1] - originY : 3200} /></label>
            <label>墙厚（mm）<input name="thickness" list="wall-thickness-options" type="number" min="1" step="any" required defaultValue={south?.thickness ?? defaultWallThickness} /></label>
          </div>
          <details className="subform">
            <summary>坐标与南墙门洞选项</summary>
            <div className="fields">
              <label>起点 X（mm）<input name="x" type="number" step="any" required defaultValue={originX} /></label>
              <label>起点 Y（mm）<input name="y" type="number" step="any" required defaultValue={originY} /></label>
              <label>南墙门洞宽（mm）<input name="door-width" type="number" min="0" step="any" required defaultValue={door ? door.spanMm[1] - door.spanMm[0] : 0} /></label>
              <label>沿南墙偏移（mm）<input name="door-offset" type="number" min="0" step="any" required defaultValue={door?.spanMm[0] ?? 600} /></label>
            </div>
            <p className="muted">长宽以墙体中心线为准；门洞宽为 0 时保留整墙。</p>
          </details>
          <div className="run-actions">
            <button type="submit" className={!room ? 'primary' : undefined} value="add">新增房间</button>
            {canUpdateRect && <button type="submit" className="primary" value="update">{south ? '更新墙组' : '替换选中房间'}</button>}
          </div>
        </form>
      </details>
    </>
  );
}
