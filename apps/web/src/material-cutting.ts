import type { Polygon, TileInstance, TileSpec } from '@tessora/contracts';
import type { StudioResult } from './studio-engine';

export interface CuttingRect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface MaterialCuttingOptions {
  readonly kerfMm: number;
  readonly allowRotation: boolean;
  readonly minPieceMm: number;
  readonly maxComponents?: number;
}
export interface MaterialStock {
  readonly id: string;
  readonly width: number;
  readonly height: number;
}
export interface CuttingOffcut {
  readonly id: string;
  readonly rootId: string;
  readonly parentId: string;
  readonly rect: CuttingRect;
  readonly state: 'available' | 'consumed' | 'waste';
}
export interface MaterialCuttingOperation {
  readonly id: string;
  readonly stockId: string;
  readonly sourceId: string;
  readonly requirementId: string;
  readonly tileId: string;
  readonly componentId: string;
  readonly piece: CuttingRect;
  readonly rotation: 0 | 90;
  readonly installedShape: Polygon;
  readonly sourceToInstalled: readonly [number, number, number, number, number, number];
  readonly kerf: readonly CuttingRect[];
  readonly remainingIds: readonly string[];
  readonly cuts: number;
}
export interface MaterialCuttingPlan {
  readonly layoutId: string;
  readonly zoneId: string;
  readonly state: 'complete' | 'partial';
  readonly feasibility: 'theoretical';
  readonly originalCount: number;
  readonly reusedPieceCount: number;
  readonly savedOriginalCount: number;
  readonly supportedCount: number;
  readonly unsupportedCount: number;
  readonly unsupportedIds: readonly string[];
  readonly unsupported: readonly { readonly id: string; readonly reason: string }[];
  readonly installedAreaMm2: number;
  readonly kerfAreaMm2: number;
  readonly reusableAreaMm2: number;
  readonly wasteAreaMm2: number;
  readonly operations: readonly MaterialCuttingOperation[];
  readonly stocks: readonly MaterialStock[];
  readonly offcuts: readonly CuttingOffcut[];
}
interface Requirement { id: string; tileId: string; componentId: string; width: number; height: number; shape: Polygon; angle: number; minX: number; minY: number }
const area = (r: CuttingRect) => r.width * r.height;
const epsilon = 1e-7;
function rectangularSize(tile: TileInstance, shape: Polygon): readonly [number, number, number, number] | undefined {
  if (shape.holes.length || shape.outer.length !== 4 || tile.angleDegrees % 90 !== 0) return;
  const turn = ((tile.angleDegrees % 360) + 360) % 360;
  const points = shape.outer.map(([x, y]) => turn === 90 ? [y, -x] : turn === 180 ? [-x, -y] : turn === 270 ? [-y, x] : [x, y]);
  if (points.some(p => !p.every(Number.isFinite))) return;
  const xs = [...new Set(points.map(p => p[0]))], ys = [...new Set(points.map(p => p[1]))];
  if (xs.length !== 2 || ys.length !== 2 || new Set(points.map(p => p.join(','))).size !== 4) return;
  if (!points.every((a, i) => { const b = points[(i + 1) % 4]; return (a[0] === b[0]) !== (a[1] === b[1]); })) return;
  const width = Math.max(...xs) - Math.min(...xs), height = Math.max(...ys) - Math.min(...ys);
  return width > 0 && height > 0 ? [width, height, Math.min(...xs), Math.min(...ys)] : undefined;
}

/** One frozen zone, one TileSpec. An upper-bound theoretical cutting plan, never a procurement promise. */
export function planMaterialCuts(result: StudioResult, tile: TileSpec, options: MaterialCuttingOptions): MaterialCuttingPlan {
  const { kerfMm: k, minPieceMm } = options;
  const limit = options.maxComponents ?? 2000;
  if (![tile.widthMm, tile.heightMm].every(n => Number.isFinite(n) && n > 0)
    || ![k, minPieceMm].every(n => Number.isFinite(n) && n >= 0) || typeof options.allowRotation !== 'boolean') {
    throw new Error('请检查瓷砖规格、切缝和最小构件尺寸。');
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000) throw new Error('材料试算预算应为 1–10000 个构件。');
  if (result.zoneId !== result.domain.zoneId || !result.id) throw new Error('铺贴版本或区域不一致，请重新计算。');
  let count = 0;
  for (const t of result.tiles) { count += t.components.length; if (count > limit) throw new Error('构件超过材料试算预算，请缩小铺贴区域。'); }
  const unsupported: { id: string; reason: string }[] = [];
  const demands: Requirement[] = [];
  const seen = new Set<string>();
  for (const t of result.tiles) for (const c of t.components) {
    const id = JSON.stringify([result.id, c.id]);
    if (seen.has(id)) throw new Error('铺贴构件标识重复，无法安全分配材料。');
    seen.add(id);
    const size = t.tileId === tile.id ? rectangularSize(t, c.shape) : undefined;
    if (!size) { unsupported.push({ id, reason: '当前仅支持同规格、无孔的矩形安装构件。' }); continue; }
    const [width, height, minX, minY] = size;
    if (width < minPieceMm || height < minPieceMm) { unsupported.push({ id, reason: '低于所填最小构件尺寸。' }); continue; }
    demands.push({ id, tileId: t.id, componentId: c.id, width, height, shape: c.shape, angle: ((t.angleDegrees % 360) + 360) % 360, minX, minY });
  }
  // Stable largest-first heuristic; existing offcuts are tried before consuming new stock.
  demands.sort((a, b) => b.width * b.height - a.width * a.height || a.id.localeCompare(b.id));
  const stocks: MaterialStock[] = [], operations: MaterialCuttingOperation[] = [];
  const inventory: { id: string; rootId: string; parentId: string; rect: CuttingRect; state: 'available' | 'consumed' | 'waste' }[] = [];
  const pool: { id: string; rootId: string; rect: CuttingRect; inventoryIndex?: number }[] = [];
  let work = 0;
  let sequence = 0, reusedPieceCount = 0, installedAreaMm2 = 0, kerfAreaMm2 = 0;
  const fits = (r: CuttingRect, width: number, height: number) => {
    const dx = r.width - width, dy = r.height - height;
    return dx >= -epsilon && dy >= -epsilon && (Math.abs(dx) <= epsilon || dx >= k) && (Math.abs(dy) <= epsilon || dy >= k);
  };
  for (const d of demands) {
    const orientations = [{ width: d.width, height: d.height, rotation: 0 as const },
      ...(options.allowRotation ? [{ width: d.height, height: d.width, rotation: 90 as const }] : [])];
    let found: { index: number; width: number; height: number; rotation: 0 | 90 } | undefined;
    for (let i = 0; i < pool.length && !found; i++) for (const candidate of orientations) {
      if (++work > 250000) throw new Error('材料匹配超过计算预算，请缩小铺贴区域。');
      if (fits(pool[i].rect, candidate.width, candidate.height)) { found = { index: i, ...candidate }; break; }
    }
    const isReuse = !!found;
    if (!found) {
      const rect = { x: 0, y: 0, width: tile.widthMm, height: tile.heightMm };
      const candidate = orientations.find(o => fits(rect, o.width, o.height));
      if (!candidate) { unsupported.push({ id: d.id, reason: '原砖无法在所填切缝及旋转限制下切出该构件。' }); continue; }
      const id = `stock-${stocks.length + 1}`;
      stocks.push({ id, width: tile.widthMm, height: tile.heightMm });
      pool.push({ id, rootId: id, rect }); found = { index: pool.length - 1, ...candidate };
    }
    const source = pool.splice(found.index, 1)[0];
    if (source.inventoryIndex !== undefined) inventory[source.inventoryIndex].state = 'consumed';
    if (isReuse) reusedPieceCount++;
    const { width: w, height: h, rotation } = found, r = source.rect;
    const dx = r.width - w, dy = r.height - h;
    const piece = { x: r.x, y: r.y, width: w, height: h }, kerf: CuttingRect[] = [], remainingIds: string[] = [];
    let remainderArea = 0;
    const add = (rect: CuttingRect) => {
      remainderArea += area(rect);
      const id = `offcut-${++sequence}`, state = rect.width < minPieceMm || rect.height < minPieceMm ? 'waste' as const : 'available' as const;
      const index = inventory.length; inventory.push({ id, rootId: source.rootId, parentId: source.id, rect, state }); remainingIds.push(id);
      if (state === 'available') pool.push({ id, rootId: source.rootId, rect, inventoryIndex: index });
    };
    if (dx > epsilon) {
      if (k > 0) kerf.push({ x: r.x + w, y: r.y, width: k, height: r.height });
      if (dx - k > epsilon) add({ x: r.x + w + k, y: r.y, width: dx - k, height: r.height });
    }
    if (dy > epsilon) {
      if (k > 0) kerf.push({ x: r.x, y: r.y + h, width: w, height: k });
      if (dy - k > epsilon) add({ x: r.x, y: r.y + h + k, width: w, height: dy - k });
    }
    const kerfArea = kerf.reduce((sum, rect) => sum + area(rect), 0);
    if (Math.abs(area(r) - area(piece) - kerfArea - remainderArea) > 0.001) throw new Error('裁切面积校核失败，请重新计算。');
    const turn = ([x, y]: readonly [number, number]): readonly [number, number] =>
      d.angle === 90 ? [-y, x] : d.angle === 180 ? [-x, -y] : d.angle === 270 ? [y, -x] : [x, y];
    const [a, b] = turn(rotation === 90 ? [0, -1] : [1, 0]);
    const [c, e] = turn(rotation === 90 ? [1, 0] : [0, 1]);
    const target = turn([d.minX, d.minY + (rotation === 90 ? d.height : 0)]);
    const sourceToInstalled: readonly [number, number, number, number, number, number] =
      [a, b, c, e, target[0] - a * piece.x - c * piece.y, target[1] - b * piece.x - e * piece.y];
    operations.push({ id: `operation-${operations.length + 1}`, stockId: source.rootId, sourceId: source.id,
      requirementId: d.id, tileId: d.tileId, componentId: d.componentId, piece, rotation, installedShape: d.shape,
      sourceToInstalled, kerf, remainingIds, cuts: Number(dx > epsilon) + Number(dy > epsilon) });
    installedAreaMm2 += area(piece); kerfAreaMm2 += kerfArea;
  }
  const reusableAreaMm2 = inventory.filter(c => c.state === 'available').reduce((sum, c) => sum + area(c.rect), 0);
  const wasteAreaMm2 = inventory.filter(c => c.state === 'waste').reduce((sum, c) => sum + area(c.rect), 0);
  if (Math.abs(stocks.length * tile.widthMm * tile.heightMm - installedAreaMm2 - kerfAreaMm2 - reusableAreaMm2 - wasteAreaMm2) > 0.01) {
    throw new Error('材料总面积校核失败，请重新计算。');
  }
  return { layoutId: result.id, zoneId: result.zoneId, state: unsupported.length ? 'partial' : 'complete', feasibility: 'theoretical',
    originalCount: stocks.length, reusedPieceCount, savedOriginalCount: operations.length - stocks.length, supportedCount: operations.length,
    unsupportedCount: unsupported.length, unsupportedIds: unsupported.map(u => u.id), unsupported, installedAreaMm2, kerfAreaMm2,
    reusableAreaMm2, wasteAreaMm2, operations, stocks, offcuts: inventory };
}
