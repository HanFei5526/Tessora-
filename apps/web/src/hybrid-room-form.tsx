import { useState } from 'react';
import type { FormEvent } from 'react';
import type { FloorPlan, Room } from '@tessora/contracts';
import { updateRectangularRoom } from '@tessora/spatial';

interface Props {
  readonly plan: FloorPlan;
  readonly room?: Room;
  readonly onApply: (plan: FloorPlan, roomId: string) => void;
  readonly onError: (message: string) => void;
  readonly makeId: () => string;
}

export function HybridRoomForm({ plan, room, onApply, onError, makeId }: Props) {
  const wallIds = room?.wallBoundary?.wallIds;
  const south = plan.walls.find(wall => wall.id === wallIds?.[0]);
  const east = plan.walls.find(wall => wall.id === wallIds?.[1]);
  const door = south && plan.openings.find(opening => opening.wallId === south.id);
  const [mode, setMode] = useState(south ? 'wall' : 'net');
  const maxX = Math.max(0, ...plan.rooms.flatMap(item => item.boundary.outer.map(([x]) => x)));
  const [originX, originY] = south?.axis[0] ?? [plan.rooms.length ? maxX + 800 : 0, 0];
  const connected = plan.connections.some(connection => connection.rooms.includes(room?.id ?? ''));
  const canUpdate = room && (room.wallBoundary || !connected) ? room : undefined;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const number = (key: string) => Number(data.get(key));
    const replace = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'update';
    const id = replace && canUpdate ? canUpdate.id : makeId();
    const gap = number('door-width');
    const result = updateRectangularRoom(plan, {
      id, origin: [number('x'), number('y')], width: number('width'), height: number('height'),
      thickness: mode === 'wall' ? number('thickness') : 0,
      ...(mode === 'wall' && gap > 0 ? { southOpening: { offset: number('door-offset'), width: gap } } : {}),
    }, makeId());
    if (!result.ok) { onError(result.issues.map(issue => issue.message).join(' ')); return; }
    onApply(result.value, id);
  }

  return (
    <details className="section">
      <summary>{south ? '编辑墙体模型' : '按尺寸建房间'}</summary>
      <form onSubmit={submit}>
        <label>建模方式<select value={mode} onChange={event => setMode(event.target.value)}>
          <option value="net">净边界矩形</option><option value="wall">矩形墙体模型</option>
        </select></label>
        <div className="fields">
          <label>起点 X（mm）<input name="x" type="number" step="any" required defaultValue={originX} /></label>
          <label>起点 Y（mm）<input name="y" type="number" step="any" required defaultValue={originY} /></label>
          <label>{mode === 'wall' ? '轴线宽' : '净宽'}（mm）<input name="width" type="number" step="any" min="1" required defaultValue={south ? south.axis[1][0] - originX : 4200} /></label>
          <label>{mode === 'wall' ? '轴线长' : '净长'}（mm）<input name="height" type="number" step="any" min="1" required defaultValue={east ? east.axis[1][1] - originY : 3200} /></label>
          {mode === 'wall' && <>
            <label>统一墙厚（mm）<input name="thickness" type="number" min="1" step="any" required defaultValue={south?.thickness ?? 200} /></label>
            <label>南墙门洞宽（mm）<input name="door-width" type="number" min="0" step="any" required defaultValue={door ? door.spanMm[1] - door.spanMm[0] : 0} /></label>
            <label>沿南墙偏移（mm）<input name="door-offset" type="number" min="0" step="any" required defaultValue={door?.spanMm[0] ?? 600} /></label>
          </>}
        </div>
        {mode === 'wall' && <p className="muted">以墙轴线作为尺寸基准。门洞宽度为 0 时保留整墙。</p>}
        <div className="run-actions">
          <button type="submit" value="add">新增房间</button>
          {canUpdate && <button type="submit" value="update">{south ? '更新墙组' : '替换选中房间'}</button>}
        </div>
      </form>
    </details>
  );
}
