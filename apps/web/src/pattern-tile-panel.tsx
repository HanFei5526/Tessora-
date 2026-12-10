import { useEffect, useState } from 'react';
import type { TileSpec } from '@tessora/contracts';
import { createTilePatternPreview } from './generated-tile';
import type { TileSurface } from './tile-surfaces';

export function PatternTilePanel({ tile, busy, prompt, defaultOpen = false, standalone = false, onApply }: {
  tile: TileSpec; busy: boolean; prompt?: { text: string }; defaultOpen?: boolean; standalone?: boolean; onApply: (face: TileSurface) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [description, setDescription] = useState('');
  const [face, setFace] = useState<TileSurface>();
  const [working, setWorking] = useState(false);
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    if (defaultOpen) setOpen(true);
  }, [defaultOpen]);
  function generate(input: string) {
    try {
      setFace(createTilePatternPreview(input, tile));
      setFeedback('砖面预览已生成，确认后才会在当前区域铺贴。');
    } catch (error) {
      setFace(undefined);
      setFeedback(error instanceof Error ? error.message : '暂时无法生成砖面。');
    }
  }
  useEffect(() => {
    if (prompt) {
      setDescription(prompt.text);
      setOpen(true);
      generate(prompt.text);
    }
  }, [prompt]);
  async function apply() {
    if (!face || working || busy) return;
    setWorking(true);
    try {
      if (await onApply(face)) {
        setFace(undefined);
        setFeedback('已应用文字砖面并重新铺贴。');
      } else {
        setFeedback('未应用砖面，原方案已保留。请查看画布提示。');
      }
    } finally {
      setWorking(false);
    }
  }
  const body = <>
    <form onSubmit={event => { event.preventDefault(); generate(description); }}>
      <label>{standalone ? '纹样描述' : '描述纹样'}
        <input value={description} maxLength={240} disabled={working} placeholder="例如：米白底，深蓝斜条纹"
          onChange={event => { setDescription(event.target.value); setFace(undefined); setFeedback(''); }} />
      </label>
      <p className="muted">支持条纹、棋盘格、圆点和纯色</p>
      <button type="submit" className="secondary-action" disabled={!description.trim() || working || busy}>生成砖面预览</button>
    </form>
    {face && <>
      <img className="surface-preview" src={face.imageUrl} alt="生成的瓷砖纹样预览" />
      <button className="primary" type="button" disabled={working || busy} onClick={() => void apply()}>
        {working ? '正在应用并铺贴…' : '确认砖面并铺贴'}
      </button>
    </>}
    {feedback && <p role="status" className="muted">{feedback}</p>}
  </>;
  if (standalone) return <div className="generated-tile-panel is-standalone">{body}</div>;
  return <details className="generated-tile-panel quiet-fold" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>文字生成砖面</summary>
    {body}
  </details>;
}
