import * as T from 'three';
import type { Slot } from './finishes';
import { library, type MaterialInstance } from './material-catalog';
import { createArchEnvironment, type ArchEnvironment } from './arch-environment';
import type { createDebugTimeline } from './material-debug';
export function defaultAsset(s: Slot) {
  if (s.part === '地面') return 'Ceramic';
  if (s.part === '天花板') return 'Paint';
  if (s.part === '玻璃') return 'Glass';
  if (['墙面', '柱面'].includes(s.part)) return 'Paint';
  if (['把手', '装饰', '窗框'].includes(s.part)) return 'Metal032';
  if (s.part === '框架' || s.label === '门') return 'Wood049';
  if (s.label === '休闲椅') return 'Leather001';
  if (['沙发', '双人床', '餐椅'].includes(s.label)) return 'Fabric030';
  if (s.label === '落地灯') return 'Paint';
  return s.label === '茶几' ? 'Marble012' : 'Wood049';
}
export function resources(renderer: T.WebGLRenderer, timeline?: ReturnType<typeof createDebugTimeline>) {
  const textures = new Map<string, T.Texture>(),
    swatchTextures = new Map<string, T.Texture>(),
    loader = new T.TextureLoader();
  let disposed = false,
    archEnv: ArchEnvironment | undefined;
  async function load(url: string, srgb: boolean) {
    if (textures.has(url)) return;
    timeline?.record('texture:load:start', { url, srgb });
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const texture = await Promise.race([
      loader.loadAsync(url),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(Error('材质加载超时')), 15000);
      }),
    ]).finally(() => clearTimeout(timeout));
    if (disposed) {
      texture.dispose();
      throw Error('已退出场景');
    }
    const img = texture.image as { naturalWidth?: number; naturalHeight?: number; width?: number; height?: number } | null;
    const width = img?.naturalWidth ?? img?.width ?? 0;
    const height = img?.naturalHeight ?? img?.height ?? 0;
    if (!width || !height) {
      texture.dispose();
      throw Error('材质图片解码失败');
    }
    texture.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace;
    texture.wrapS = texture.wrapT = T.RepeatWrapping;
    texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const gl = renderer.getContext();
    try {
      if (gl.isContextLost()) throw Error('渲染上下文已中断');
      // Drain unrelated prior GL errors before verifying this texture upload.
      while (gl.getError() !== gl.NO_ERROR) {}
      renderer.initTexture(texture);
      const glErr = gl.getError();
      if (glErr !== gl.NO_ERROR || gl.isContextLost()) {
        timeline?.record('texture:upload:error', { url, glErr, contextLost: gl.isContextLost() });
        throw Error('材质上传失败');
      }
      textures.set(url, texture);
      timeline?.record('texture:load:ok', { url, width, height, srgb });
    } catch (error) {
      texture.dispose();
      throw error;
    }
  }
  const ready = new Set<string>();
  const jobs = new Map<string, Promise<void>>();
  function ensure(id: string): Promise<void> {
    if (!jobs.has(id))
      jobs.set(
        id,
        loadAsset(id)
          .then(() => {
            ready.add(id);
          })
          .catch((e) => {
            jobs.delete(id);
            throw e;
          }),
      );
    return jobs.get(id)!;
  }
  async function loadAsset(id: string) {
    const local = library.find((a) => a.id === id)?.local;
    if (local) {
      await Promise.all(
        Object.entries(local.urls)
          .filter(([key]) => !['preview', 'height'].includes(key))
          .map(([key, url]) => load(url, key === 'basecolor')),
      );
      return;
    }
    await Promise.all(
      library
        .filter((a) => a.id === id && a.mm)
        .flatMap((a) =>
          [
            'Color',
            'NormalGL',
            'Roughness',
            ...(a.ao ? ['AmbientOcclusion'] : []),
            ...(a.metal ? ['Metalness'] : []),
          ].map((k) => load('/lab/' + a.id + '_1K-JPG_' + k + '.jpg', k === 'Color')),
        ),
    );
  }
  async function init() {
    if (disposed) throw Error('已退出场景');
    archEnv?.dispose();
    archEnv = createArchEnvironment(renderer);
  }
  function swatchTexture(source: T.Texture, targetColor: T.Color): T.Texture {
    const hex = targetColor.getHexString();
    const key = source.uuid + ':' + hex;
    const cached = swatchTextures.get(key);
    if (cached) return cached;
    const img = source.image as HTMLImageElement | HTMLCanvasElement | null;
    const w = (img as HTMLImageElement)?.naturalWidth ?? img?.width ?? 0;
    const h = (img as HTMLImageElement)?.naturalHeight ?? img?.height ?? 0;
    if (!img || !w || !h) return source;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return source;
    ctx.drawImage(img, 0, 0, w, h);
    const idata = ctx.getImageData(0, 0, w, h);
    const d = idata.data;
    const toLinear = (u: number) => (u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4);
    const toSrgb = (u: number) =>
      Math.max(0, Math.min(255, Math.round(255 * (u <= 0.0031308 ? 12.92 * u : 1.055 * u ** (1 / 2.4) - 0.055))));
    let avgR = 0,
      avgG = 0,
      avgB = 0;
    const n = w * h;
    for (let i = 0; i < d.length; i += 4) {
      avgR += toLinear(d[i] / 255);
      avgG += toLinear(d[i + 1] / 255);
      avgB += toLinear(d[i + 2] / 255);
    }
    avgR /= n;
    avgG /= n;
    avgB /= n;
    const ref = Math.max(0.2126 * avgR + 0.7152 * avgG + 0.0722 * avgB, 0.004);
    const tr = targetColor.r,
      tg = targetColor.g,
      tb = targetColor.b;
    for (let i = 0; i < d.length; i += 4) {
      const r = toLinear(d[i] / 255);
      const g = toLinear(d[i + 1] / 255);
      const b = toLinear(d[i + 2] / 255);
      const detail = (0.2126 * (r - avgR) + 0.7152 * (g - avgG) + 0.0722 * (b - avgB)) / ref;
      const factor = 1 + Math.max(-0.85, Math.min(1, detail));
      d[i] = toSrgb(tr * factor);
      d[i + 1] = toSrgb(tg * factor);
      d[i + 2] = toSrgb(tb * factor);
    }
    ctx.putImageData(idata, 0, 0);
    const baked = new T.CanvasTexture(canvas);
    baked.colorSpace = T.SRGBColorSpace;
    baked.wrapS = source.wrapS;
    baked.wrapT = source.wrapT;
    baked.anisotropy = source.anisotropy;
    baked.needsUpdate = true;
    swatchTextures.set(key, baked);
    return baked;
  }
  function create(id: string) {
    const a = library.find((v) => v.id === id);
    if (a?.local) {
      const v = a.local;
      const tex = (k: string) => textures.get((v.urls as Record<string, string>)[k]) ?? null;
      const normalStrength = tex('normal') ? Math.min(1.15, Math.max(0.45, v.normal_strength * 1.65)) : v.normal_strength;
      const subtleCoat = [3, 5, 8].includes(a.group) && v.roughness < 0.58 && v.metallic < 0.5 && v.transmission === 0;
      return new T.MeshPhysicalMaterial({
        color: tex('basecolor')
          ? 0xffffff
          : new T.Color().setRGB(...(v.base_color_srgb as [number, number, number]), T.SRGBColorSpace),
        map: tex('basecolor'),
        normalMap: tex('normal'),
        normalScale: new T.Vector2(normalStrength, normalStrength),
        // Local maps already encode the authored roughness around its mean.
        roughness: tex('roughness') ? 1 : v.roughness,
        roughnessMap: tex('roughness'),
        metalness: v.metallic,
        transmission: v.transmission,
        ior: v.ior,
        thickness: v.transmission ? 8 : 0,
        sheen: a.group === 4 ? 0.65 : 0,
        sheenColor: new T.Color(0xf4f2ee),
        sheenRoughness: 0.72,
        clearcoat: subtleCoat ? 0.14 : 0,
        clearcoatRoughness: 0.36,
      });
    }
    if (!a?.mm) {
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
    if (a.group === 2 || a.group === 3)
      return new T.MeshPhysicalMaterial({
        ...params,
        clearcoat: a.group === 2 ? 0.12 : 0.24,
        clearcoatRoughness: a.group === 2 ? 0.45 : 0.26,
      });
    return a.group === 4
      ? new T.MeshPhysicalMaterial({ ...params, sheen: 0.35, sheenColor: 0xd7e5e3, sheenRoughness: 0.84 })
      : new T.MeshStandardMaterial(params);
  }
  return {
    init,
    ensure,
    available: (id: string) => ready.has(id),
    create,
    swatchTexture,
    environment: () => archEnv?.pmrem.texture ?? null,
    equirectEnvironment: () => archEnv?.equirect ?? null,
    dispose() {
      disposed = true;
      archEnv?.dispose();
      textures.forEach((t) => t.dispose());
      swatchTextures.forEach((t) => t.dispose());
    },
  };
}
// Use author UVs for the nested GLB. For planar shell faces project mm onto their dominant plane.
export function mapped(m: T.Mesh, instance: MaterialInstance) {
  const g = m.geometry.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const uv = g.getAttribute('uv'),
    pos = g.getAttribute('position'),
    n = g.getAttribute('normal');
  const asset = library.find((a) => a.id === instance.asset);
  const mm = (asset?.mm || 1000) * instance.scale;
  const mmY = asset?.local ? asset.local.tile_size_m[1] * 1000 * instance.scale : mm;
  const size = new T.Vector3();
  if (m.userData.original) {
    g.computeBoundingBox();
    g.boundingBox!.getSize(size).multiply(m.getWorldScale(new T.Vector3()));
  }
  const axes = [size.x, size.y, size.z].map(Math.abs).sort((a, b) => b - a);
  const c = Math.cos(instance.rotation),
    s = Math.sin(instance.rotation);
  for (let i = 0; i < pos.count; i++) {
    let u: number, v: number;
    if (m.userData.original) {
      u = uv.getX(i) * axes[0];
      v = uv.getY(i) * axes[1];
    } else if (Math.abs(n.getZ(i)) > 0.7) {
      u = pos.getX(i);
      v = pos.getY(i);
    } else {
      u = pos.getX(i) * n.getY(i) - pos.getY(i) * n.getX(i);
      v = pos.getZ(i) + m.position.z;
    }
    uv.setXY(i, (u * c - v * s) / mm + instance.offset[0], (u * s + v * c) / mmY + instance.offset[1]);
  }
  return g;
}
