import type {StudioResult} from './studio-engine';
import type { FloorPlan, Room, TilingZone, Point } from '@tessora/contracts';

interface Props {
  readonly plan: FloorPlan;
  readonly modeEvidence?:StudioResult['modeEvidence'];
  readonly sharedOffset?:Point;
  readonly zones: readonly TilingZone[];
  readonly activeZoneId: string;
  readonly onSelectZone: (zoneId: string) => void;
  readonly onCreateZone: () => void;
  readonly onUpdateZone: (zone: TilingZone) => void;
  readonly onDeleteZone: (zoneId: string) => void;
  readonly onDrawZoneBoundary: (mode: 'zone-rect' | 'zone-poly') => void;
}

function roomLabel(room: Room, index: number): string {
  return room.name?.trim() || `房间 ${index + 1}`;
}

export function ZonePanel({
  plan, modeEvidence, sharedOffset=[0,0], zones, activeZoneId, onSelectZone, onCreateZone, onUpdateZone, onDeleteZone, onDrawZoneBoundary,
}: Props) {
  const activeZone = zones.find(z => z.id === activeZoneId) ?? zones[0];
  const activeRoomSet = new Set(activeZone?.roomIds ?? []);
  const relevantConnections = plan.connections.filter(c =>
    c.rooms[1] !== null && activeRoomSet.has(c.rooms[0]) && activeRoomSet.has(c.rooms[1]));

  function toggleRoom(roomId: string) {
    if (!activeZone) return;
    const exists = activeZone.roomIds.includes(roomId);
    const nextRoomIds = exists
      ? activeZone.roomIds.filter(id => id !== roomId)
      : [...activeZone.roomIds, roomId];
    if (nextRoomIds.length === 0) return;
    onUpdateZone({ ...activeZone, roomIds: nextRoomIds, roomOffsetsMm:Object.fromEntries(Object.entries(activeZone.roomOffsetsMm??{}).filter(([id])=>nextRoomIds.includes(id))) });
  }

  function toggleConnection(openingId: string) {
    if (!activeZone) return;
    const base = activeZone.connectionIds ?? relevantConnections.map(c => c.openingId);
    const next = base.includes(openingId)
      ? base.filter(id => id !== openingId)
      : [...base, openingId];
    onUpdateZone({ ...activeZone, connectionIds: next });
  }

  return (
    <div className="zone-editor">
      {!activeZone ? (
        <div className="zone-empty">
          <p className="muted">请先在户型建模中绘制房间，或点击下方圈定铺贴边界。</p>
          <button type="button" className="chip-action" onClick={onCreateZone} disabled={plan.rooms.length === 0}>＋ 圈定局部区域</button>
        </div>
      ) : (
        <>
          {zones.length > 1 && (
            <div className="zone-tabs" role="tablist" aria-label="铺设区域列表">
              {zones.map((zone, index) => (
                <button
                  key={zone.id}
                  type="button"
                  role="tab"
                  aria-selected={zone.id === activeZone?.id}
                  aria-pressed={zone.id === activeZone?.id}
                  onClick={() => onSelectZone(zone.id)}
                >
                  {zone.name?.trim() || `区域 ${index + 1}`}
                </button>
              ))}
            </div>
          )}

          <div className="room-checklist" role="group" aria-label="铺贴房间">
            <div className="room-checklist-head">
              <span className="inline-group-label">铺贴房间</span>
              {plan.rooms.length > 1 && (
                <button
                  type="button"
                  className="chip-action"
                  onClick={() => onUpdateZone({
                    ...activeZone,
                    roomIds: plan.rooms.map(room => room.id),
                    boundary: undefined,
                    connectionIds: undefined,
                    mode: activeZone.mode === 'continuous' ? 'continuous' : 'coordinated',
                  })}
                >
                  全选房间
                </button>
              )}
            </div>
            {plan.rooms.length === 0 ? (
              <p className="muted">请先在户型建模中绘制房间。</p>
            ) : (
              <div className="room-chip-grid">
                {plan.rooms.map((room, index) => {
                  const checked = activeZone.roomIds.includes(room.id);
                  return (
                    <label key={room.id} className={'room-chip' + (checked ? ' is-checked' : '')}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={checked && activeZone.roomIds.length === 1}
                        onChange={() => toggleRoom(room.id)}
                      />
                      <span>{roomLabel(room, index)}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {plan.rooms.length > 1 && (
            <label>
              多房铺贴方式
              <select
                value={activeZone.mode}
                onChange={event => onUpdateZone({
                  ...activeZone,
                  mode: event.target.value as TilingZone['mode'],
                })}
              >
                <option value="independent">各房间分别铺</option>
                <option value="coordinated">多个房间协调铺</option>
                <option value="continuous">跨房连续通铺</option>
              </select>
            </label>
          )}

          {activeZone.mode === 'continuous' && activeZone.roomIds.length > 1 && (
            <div className="zone-doorways">
              <span className="inline-group-label">跨门洞连续门槛</span>
              {relevantConnections.length === 0 ? (
                <p className="warn-text">所选房间之间尚无门洞连接，请先在「户型建模」中添加隔墙门洞。</p>
              ) : relevantConnections.map(conn => {
                const enabled = !activeZone.connectionIds || activeZone.connectionIds.includes(conn.openingId);
                const rA = plan.rooms.findIndex(r => r.id === conn.rooms[0]);
                const rB = plan.rooms.findIndex(r => r.id === conn.rooms[1]);
                const labelA = rA >= 0 ? roomLabel(plan.rooms[rA], rA) : conn.rooms[0];
                const labelB = rB >= 0 ? roomLabel(plan.rooms[rB], rB) : (conn.rooms[1] ?? '外部');
                return (
                  <label key={conn.openingId} className="switch-row">
                    <span>{labelA} ↔ {labelB} 门槛</span>
                    <input type="checkbox" checked={enabled} onChange={() => toggleConnection(conn.openingId)} />
                  </label>
                );
              })}
            </div>
          )}

          <div className="zone-quick-actions">
            <button type="button" className="chip-action" onClick={onCreateZone} disabled={plan.rooms.length === 0}>＋ 圈定局部区域</button>
            {activeZone.boundary && (
              <button type="button" className="chip-action" onClick={() => onUpdateZone({ ...activeZone, boundary: undefined })}>
                恢复整房
              </button>
            )}
            {zones.length > 1 && (
              <button type="button" className="chip-action danger" onClick={() => onDeleteZone(activeZone.id)}>删除区域</button>
            )}
          </div>

          <details className="quiet-fold">
            <summary>高级基准与重命名</summary>
            <label>
              区域名称
              <input
                key={activeZone.id + ':' + (activeZone.name ?? '')}
                defaultValue={activeZone.name ?? ''}
                placeholder="例如：客餐厅通铺"
                onBlur={event => {
                  const nextName = event.target.value.trim() || undefined;
                  if (nextName !== activeZone.name) onUpdateZone({ ...activeZone, name: nextName });
                }}
              />
            </label>

            {modeEvidence && (
              <div className="advanced-evidence">
                <p className="muted">{({ independent: '分别铺', coordinated: '协调铺', continuous: '连续通铺' })[modeEvidence.mode]} · {modeEvidence.sharedGrid ? '共享网格' : '各房独立基准'}</p>
                {modeEvidence.roomOffsets.map(r => (
                  <p key={r.roomId} className="muted">{plan.rooms.find(room => room.id === r.roomId)?.name ?? r.roomId}：X {r.offsetMm[0].toFixed(2)} / Y {r.offsetMm[1].toFixed(2)} mm</p>
                ))}
                {modeEvidence.phaseDifferences.map((m, i) => (
                  <p key={i} className="muted">格网相位差：{m.value.state === 'measured' ? m.value.value.toFixed(4) + ' mm' : '不可比较'}</p>
                ))}
              </div>
            )}

            {activeZone.mode === 'independent' ? (
              <>
                <p className="muted">各房间以净面左下角分别起铺，再叠加公共偏移与独立偏移。</p>
                {plan.rooms.filter(room => activeZone.roomIds.includes(room.id)).map((room, index) => (
                  <div key={room.id}>
                    <span className="inline-group-label">{roomLabel(room, index)}</span>
                    <div className="fields">
                      {([0, 1] as const).map(axis => (
                        <label key={axis}>
                          房间偏移{axis === 0 ? 'X' : 'Y'}（mm）
                          <input
                            aria-label={room.id + '独立偏移' + axis}
                            type="number"
                            step="any"
                            value={activeZone.roomOffsetsMm?.[room.id]?.[axis] ?? 0}
                            onChange={event => {
                              const value = Number(event.target.value);
                              if (!Number.isFinite(value)) return;
                              const point: [number, number] = [...(activeZone.roomOffsetsMm?.[room.id] ?? [0, 0])];
                              point[axis] = value;
                              onUpdateZone({ ...activeZone, roomOffsetsMm: { ...activeZone.roomOffsetsMm, [room.id]: point } });
                            }}
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </>
            ) : (
              <p className="muted">共享网格基准 X {sharedOffset[0]} mm · Y {sharedOffset[1]} mm，拖动画布砖面可调整。</p>
            )}

            <div className="zone-quick-actions">
              <button type="button" className="chip-action" onClick={() => onDrawZoneBoundary('zone-rect')}>重绘矩形范围</button>
              <button type="button" className="chip-action" onClick={() => onDrawZoneBoundary('zone-poly')}>重绘多边形范围</button>
            </div>
          </details>
        </>
      )}
    </div>
  );
}
