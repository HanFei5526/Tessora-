import localMaterials from './local-materials.json';
export type MaterialAsset = {
  id: string;
  group: number;
  name: string;
  mm: number;
  scale: 'estimated' | 'source' | 'none';
  color: string;
  local?: (typeof localMaterials)[number];
  preview?: string;
  metal?: boolean;
  ao?: boolean;
};
export type MaterialInstance = {
  asset: string;
  baseColor: string;
  // Explicit selection matters even when a user picks the default multiplier (white).
  recolor?: boolean;
  scale: number;
  rotation: number;
  offset: [number, number];
};
export const library: MaterialAsset[] = [
  {
    id: 'Wood049',
    name: '木纹原板',
    group: 2,
    mm: 800,
    scale: 'source',
    color: '#ffffff',
  },
  {
    id: 'Plaster001',
    name: '细砂灰泥',
    group: 1,
    mm: 1600,
    scale: 'estimated',
    color: '#fff3de',
  },
  {
    id: 'Metal032',
    name: '银灰金属',
    group: 6,
    mm: 650,
    scale: 'estimated',
    color: '#ffffff',
    metal: true,
  },
  {
    id: 'Fabric030',
    name: '青灰织物',
    group: 4,
    mm: 460,
    scale: 'estimated',
    color: '#beddd9',
    ao: true,
  },
  {
    id: 'Marble006',
    name: '墨色石纹',
    group: 3,
    mm: 2400,
    scale: 'estimated',
    color: '#ffffff',
  },
  {
    id: 'Tiles074',
    name: '大理石砖',
    group: 8,
    mm: 2100,
    scale: 'source',
    color: '#ffffff',
  },
  {
    id: 'Leather001',
    name: '棕色皮革',
    group: 5,
    mm: 700,
    scale: 'estimated',
    color: '#ffffff',
  },
  {
    id: 'Wood051',
    name: '平纹木板',
    group: 2,
    mm: 800,
    scale: 'source',
    color: '#ffffff',
  },
  {
    id: 'Marble012',
    name: '白底脉纹',
    group: 3,
    mm: 2400,
    scale: 'estimated',
    color: '#ffffff',
  },
  {
    id: 'Wood066',
    name: '深棕木纹',
    group: 2,
    mm: 400,
    scale: 'source',
    color: '#ffffff',
  },
  {
    id: 'Marble021',
    name: '亮白石纹',
    group: 3,
    mm: 2400,
    scale: 'estimated',
    color: '#ffffff',
  },
  {
    id: 'Plaster002',
    name: '粗砂灰泥',
    group: 1,
    mm: 1600,
    scale: 'estimated',
    color: '#ffffff',
  },
  {
    id: 'Metal036',
    name: '雾面金属',
    group: 6,
    mm: 650,
    scale: 'estimated',
    color: '#ffffff',
    metal: true,
  },
  {
    id: 'Plaster004',
    name: '素白灰泥',
    group: 1,
    mm: 1600,
    scale: 'estimated',
    color: '#ffffff',
  },
  {
    id: 'Wood068',
    name: '浅色木纹',
    group: 2,
    mm: 400,
    scale: 'source',
    color: '#ffffff',
  },
  {
    id: 'Tiles036',
    name: '白色墙砖',
    group: 8,
    mm: 1800,
    scale: 'estimated',
    color: '#ffffff',
  },
  {
    id: 'Fabric031',
    name: '羊毛编织',
    group: 4,
    mm: 460,
    scale: 'estimated',
    color: '#ffffff',
  },
  {
    id: 'Fabric037',
    name: '密织布面',
    group: 4,
    mm: 460,
    scale: 'estimated',
    color: '#ffffff',
    ao: true,
  },
  {
    id: 'Leather004',
    name: '浅色皮革',
    group: 5,
    mm: 700,
    scale: 'estimated',
    color: '#ffffff',
  },
  {
    id: 'Leather002',
    name: '棕色光面',
    group: 5,
    mm: 700,
    scale: 'estimated',
    color: '#ffffff',
  },
  {
    id: 'Tiles013',
    name: '拼花石砖',
    group: 8,
    mm: 1800,
    scale: 'estimated',
    color: '#ffffff',
  },
  {
    id: 'Paint',
    name: '哑光墙漆',
    group: 0,
    color: '#f9f8f5',
    mm: 0,
    scale: 'none',
  },
  {
    id: 'Ceramic',
    name: '素面陶瓷',
    group: 8,
    color: '#d8d3ca',
    mm: 0,
    scale: 'none',
  },
  {
    id: 'Glass',
    name: '透明玻璃',
    group: 7,
    color: '#ffffff',
    mm: 0,
    scale: 'none',
  },
];
export const groups = ['墙漆', '灰泥', '木材', '石材', '织物', '皮革', '金属', '玻璃', '瓷砖'];
export const localLibrary: MaterialAsset[] = localMaterials.map((a) => ({
  id: a.id,
  name: a.name,
  group: a.group,
  mm: a.mm,
  scale: 'estimated',
  color: a.color,
  local: a,
  preview: a.preview,
}));
library.push(...localLibrary);
export const lookup = (id: string) => library.find((a) => a.id === id);
export type Binding = number | MaterialInstance;
export function validBinding(v: Binding) {
  if (typeof v === 'number') return Number.isInteger(v) && v >= 0 && v < 8;
  return (
    !!v &&
    !!lookup(v.asset) &&
    (v.recolor === undefined || typeof v.recolor === 'boolean') &&
    typeof v.baseColor === 'string' &&
    /^#[a-f0-9]{6}$/i.test(v.baseColor) &&
    Number.isFinite(v.scale) &&
    v.scale >= 0.1 &&
    v.scale <= 10 &&
    Number.isFinite(v.rotation) &&
    Array.isArray(v.offset) &&
    v.offset.length === 2 &&
    v.offset.every(Number.isFinite)
  );
}
export function usesSwatch(binding?: Binding) {
  if (!binding || typeof binding === 'number') return false;
  // Earlier projects stored only the multiplier.
  return binding.recolor ?? binding.baseColor.toLowerCase() !== lookup(binding.asset)?.color.toLowerCase();
}
export function instance(a: MaterialAsset): MaterialInstance {
  return { asset: a.id, baseColor: a.color, scale: 1, rotation: 0, offset: [0, 0] };
}
// Legacy numeric bindings have a fixed order independent of catalog sorting.
export const quickAssets = [
  'Paint',
  'Plaster001',
  'Wood049',
  'Marble006',
  'Fabric030',
  'Leather001',
  'Metal032',
  'Glass',
];
