import type { TileSpec } from '@tessora/contracts';
import { analyzePatternPixels } from '@tessora/geometry';
import type { TileSurface } from './tile-surfaces';

const palette = [
  ['深蓝', '#24436b'], ['藏青', '#1e344d'], ['浅蓝', '#a6c6dc'], ['米白', '#f3ebd8'], ['浅灰', '#c6ccd0'],
  ['黑', '#24272b'], ['白', '#f6f6f1'], ['蓝', '#4d7ca5'], ['绿', '#547f68'],
  ['灰', '#879198'], ['红', '#a54542'], ['黄', '#dcb75e'], ['棕', '#936b50'],
  ['粉', '#d9a0a9'], ['紫', '#87749b'], ['橙', '#c9814b'], ['米', '#dac7a4'],
] as const;
type Motif = 'checker' | 'dots' | 'stripe' | 'solid';
const names: Record<Motif, string> = { checker: '棋盘格', dots: '圆点', stripe: '条纹', solid: '纯色' };

export function interpretTilePattern(text: string) {
  const motif: Motif | undefined = /棋盘|格纹|方格|格子/.test(text) ? 'checker'
    : /圆点|波点|点纹/.test(text) ? 'dots' : /条纹|竖纹|横纹|斜纹/.test(text) ? 'stripe'
      : /纯色|单色/.test(text) ? 'solid' : undefined;
  if (!motif) throw Error('请描述条纹、棋盘格、圆点或纯色，例如「米白底，深蓝斜条纹」。');
  const tokens = text.match(/#[\da-f]{6}|深蓝|藏青|浅蓝|米白|浅灰|黑|白|蓝|绿|灰|红|黄|棕|粉|紫|橙|米/gi) ?? [];
  const colors = [...new Set(tokens.map(color => color.startsWith('#') ? color.toLowerCase() : palette.find(([name]) => name === color)?.[1]).filter((color): color is string => Boolean(color)))];
  const [background = '#f3ebd8', accent = background === '#24436b' ? '#f3ebd8' : '#24436b'] = colors;
  return {
    motif, background, accent, label: names[motif],
    bands: /密|细|小格|小圆点/.test(text) ? 12 : /粗|宽|大格|大圆点/.test(text) ? 4 : 8,
    angle: /斜/.test(text) ? 45 : /竖/.test(text) ? 90 : 0,
  };
}

export function createTilePatternPreview(text: string, tile: TileSpec): TileSurface {
  const pattern = interpretTilePattern(text);
  const canvas = document.createElement('canvas');
  const scale = 256 / Math.max(tile.widthMm, tile.heightMm);
  canvas.width = Math.max(1, Math.round(tile.widthMm * scale));
  canvas.height = Math.max(1, Math.round(tile.heightMm * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw Error('浏览器无法生成砖面。');
  const { width, height } = canvas;
  context.fillStyle = pattern.background;
  context.fillRect(0, 0, width, height);
  context.fillStyle = pattern.accent;
  const step = Math.max(1, Math.min(width, height) / pattern.bands);
  if (pattern.motif === 'stripe') {
    const extent = Math.hypot(width, height);
    context.translate(width / 2, height / 2);
    context.rotate(pattern.angle * Math.PI / 180);
    for (let y = -extent; y <= extent; y += step) {
      context.fillRect(-extent, y, 2 * extent, step / 2);
    }
  }
  if (pattern.motif === 'checker' || pattern.motif === 'dots') {
    for (let row = 0; row * step < height; row++) {
      for (let column = 0; column * step < width; column++) {
        if (pattern.motif === 'checker') {
          if ((row + column) % 2) context.fillRect(column * step, row * step, step, step);
        } else {
          context.beginPath();
          context.arc((column + 0.5) * step, (row + 0.5) * step, step * 0.22, 0, 2 * Math.PI);
          context.fill();
        }
      }
    }
  }
  const id = crypto.randomUUID();
  const imageUrl = canvas.toDataURL('image/png');
  const features = analyzePatternPixels({ faceId: id, width, height, data: context.getImageData(0, 0, width, height).data });
  return {
    id, name: '文字砖面 · ' + pattern.label, tileId: tile.id, widthMm: tile.widthMm, heightMm: tile.heightMm,
    originalUrl: imageUrl, imageUrl, imageWidth: width, imageHeight: height,
    crop: { x: 0, y: 0, width: 1, height: 1 }, rotationDegrees: 0, features,
  };
}
