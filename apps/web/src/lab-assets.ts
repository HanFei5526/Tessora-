import * as T from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import type { Slot } from './finishes';
export type MaterialAsset = {
  id: string;
  name: string;
  mm: number;
  scale: 'estimated' | 'source';
  color: string;
  metal?: boolean;
  ao?: boolean;
};
export type MaterialInstance = {
  asset: string;
  baseColor: string;
  scale: number;
  rotation: number;
  offset: [number, number];
};
export const library: MaterialAsset[] = [
  { id: 'Plaster001', name: '灰泥', mm: 1600, scale: 'estimated', color: '#fff3de' },
  { id: 'Wood049', name: '木材', mm: 800, scale: 'source', color: '#ffffff' },
  { id: 'Marble006', name: '大理石', mm: 2400, scale: 'estimated', color: '#ffffff' },
  { id: 'Fabric030', name: '织物', mm: 460, scale: 'estimated', color: '#beddd9', ao: true },
  { id: 'Leather001', name: '皮革', mm: 700, scale: 'estimated', color: '#ffffff' },
  { id: 'Metal032', name: '金属', mm: 650, scale: 'estimated', color: '#ffffff', metal: true },
  { id: 'Tiles074', name: '砖面样本', mm: 2100, scale: 'source', color: '#ffffff' },
];
export function defaultAsset(s: Slot) {
  if (s.part === '地面') return 'Ceramic';
  if (s.part === '天花板') return 'Paint';
  if (s.part === '玻璃') return 'Glass';
  if (['墙面', '柱面'].includes(s.part)) return 'Plaster001';
  if (['把手', '装饰', '窗框'].includes(s.part)) return 'Metal032';
  if (s.part === '框架' || s.label === '门') return 'Wood049';
  if (s.label === '休闲椅') return 'Leather001';
  if (['沙发', '双人床', '餐椅'].includes(s.label)) return 'Fabric030';
  if (s.label === '落地灯') return 'Paint';
  return s.label === '茶几' ? 'Marble006' : 'Wood049';
}
export function resources(renderer: T.WebGLRenderer) {
  const textures = new Map<string, T.Texture>(),
    loader = new T.TextureLoader();
  let disposed = false,
    env: T.WebGLRenderTarget | undefined;
  async function load(url: string, srgb: boolean) {
    const t = await loader.loadAsync(url);
    if (disposed) {
      t.dispose();
      throw Error('已退出实验室');
    }
    t.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace;
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    textures.set(url, t);
  }
  async function init() {
    await Promise.all(
      library.flatMap((a) =>
        [
          'Color',
          'NormalGL',
          'Roughness',
          ...(a.ao ? ['AmbientOcclusion'] : []),
          ...(a.metal ? ['Metalness'] : []),
        ].map((k) => load('/lab/' + a.id + '_1K-JPG_' + k + '.jpg', k === 'Color')),
      ),
    );
    const hdr = await new HDRLoader().loadAsync('/lab/studio_small_09_1k.hdr');
    if (disposed) {
      hdr.dispose();
      throw Error('已退出实验室');
    }
    const pmrem = new T.PMREMGenerator(renderer);
    try {
      env = pmrem.fromEquirectangular(hdr);
    } finally {
      hdr.dispose();
      pmrem.dispose();
    }
  }
  function create(id: string) {
    const a = library.find((v) => v.id === id);
    if (!a) {
      if (id === 'Glass')
        return new T.MeshPhysicalMaterial({
          transmission: 0.96,
          roughness: 0.055,
          ior: 1.51,
          thickness: 8,
          side: T.DoubleSide,
        });
      return new T.MeshStandardMaterial({
        color: id === 'Paint' ? 0xf9f8f5 : 0xd8d3ca,
        roughness: id === 'Paint' ? 0.87 : 0.38,
      });
    }
    const map = (k: string) => textures.get('/lab/' + a.id + '_1K-JPG_' + k + '.jpg') ?? null;
    const params = {
      color: a.color,
      map: map('Color'),
      normalMap: map('NormalGL'),
      roughness: 1,
      roughnessMap: map('Roughness'),
      aoMap: map('AmbientOcclusion'),
      aoMapIntensity: 0.65,
      metalness: a.metal ? 1 : 0,
      metalnessMap: map('Metalness'),
    };
    return id === 'Fabric030'
      ? new T.MeshPhysicalMaterial({ ...params, sheen: 0.35, sheenColor: 0xd7e5e3, sheenRoughness: 0.84 })
      : new T.MeshStandardMaterial(params);
  }
  return {
    init,
    create,
    environment: () => env?.texture ?? null,
    dispose() {
      disposed = true;
      env?.dispose();
      textures.forEach((t) => t.dispose());
    },
  };
}
// Use author UVs for the nested GLB. For planar shell faces project mm onto their dominant plane.
export function mapped(m: T.Mesh, instance: MaterialInstance) {
  const g = m.geometry.clone(),
    uv = g.getAttribute('uv'),
    pos = g.getAttribute('position'),
    n = g.getAttribute('normal');
  const mm = (library.find((a) => a.id === instance.asset)?.mm ?? 1000) * instance.scale;
  const size = new T.Vector3();
  if (m.userData.original) {
    g.computeBoundingBox();
    g.boundingBox!.getSize(size).multiply(m.getWorldScale(new T.Vector3()));
  }
  const c = Math.cos(instance.rotation),
    s = Math.sin(instance.rotation);
  for (let i = 0; i < pos.count; i++) {
    let u: number, v: number;
    if (m.userData.original) {
      const axes = [size.x, size.y, size.z].map(Math.abs).sort((a, b) => b - a);
      u = uv.getX(i) * axes[0];
      v = uv.getY(i) * axes[1];
    } else if (Math.abs(n.getZ(i)) > 0.7) {
      u = pos.getX(i);
      v = pos.getY(i);
    } else {
      u = pos.getX(i) * n.getY(i) - pos.getY(i) * n.getX(i);
      v = pos.getZ(i) + m.position.z;
    }
    uv.setXY(i, (u * c - v * s) / mm + instance.offset[0], (u * s + v * c) / mm + instance.offset[1]);
  }
  return g;
}
