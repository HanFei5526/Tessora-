import * as T from 'three';

export function snapshot(scene: T.Scene, camera: T.Camera) {
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const meshes: unknown[] = [],
    lights: unknown[] = [];
  const images: Record<string, { image: HTMLImageElement; source: string }> = {};
  function texture(t: T.Texture, id: string) {
    const img = t.image as HTMLImageElement;
    try {
      const key = t.source.uuid;
      if (!images[key]) {
        const source = id + ' ' + (img.src?.slice(0, 180) ?? key);
        if (!img.width || !img.height) throw Error('未解码');
        images[key] = { image: img, source };
      }
      const transform = t.matrixAutoUpdate
        ? new T.Matrix3().setUvTransform(
            t.offset.x,
            t.offset.y,
            t.repeat.x,
            t.repeat.y,
            t.rotation,
            t.center.x,
            t.center.y,
          )
        : t.matrix;
      return {
        key,
        source: img.src?.slice(0, 180) ?? key,
        flip: t.flipY,
        transform: transform.elements.slice(),
        channel: t.channel,
      };
    } catch (e) {
      throw Error([id, img?.src || t.uuid, String(e)].join(' '));
    }
  }
  scene.traverseVisible((o) => {
    if (o.userData.loadFailure) throw Error('GLB 载入失败 ' + o.userData.loadFailure);
    if (o instanceof T.Light) {
      const target =
        o instanceof T.DirectionalLight || o instanceof T.SpotLight
          ? o.target.getWorldPosition(new T.Vector3()).toArray()
          : undefined;
      lights.push({
        type: o.type,
        matrix: o.matrixWorld.elements.slice(),
        target,
        color: o.color.toArray(),
        decay: o instanceof T.PointLight || o instanceof T.SpotLight ? o.decay : 2,
        width: o instanceof T.RectAreaLight ? o.width : undefined,
        height: o instanceof T.RectAreaLight ? o.height : undefined,
        angle: o instanceof T.SpotLight ? o.angle : undefined,
        power: o.intensity,
        shadow: o.castShadow,
      });
    }
    if (o.userData.helper || o.userData.selection || !(o instanceof T.Mesh)) return;
    let parent: T.Object3D | null = o;
    while (parent && !parent.userData.instance) parent = parent.parent;
    const g: T.BufferGeometry = o.geometry;
    const pos = g.getAttribute('position');
    if (!pos?.count) return;
    const indices = g.index ? Array.from(g.index.array) : Array.from({ length: pos.count }, (_, i) => i);
    const groups = Array.isArray(o.material) ? g.groups : [{ start: 0, count: indices.length, materialIndex: 0 }];
    for (const group of groups) {
      const m: T.MeshPhysicalMaterial = Array.isArray(o.material)
        ? o.material[group.materialIndex ?? 0]
        : o.material;
      if (!m.visible) continue;
      if (!m.color) throw Error(o.uuid + ' 材质不支持 ' + m.type);
      const maps: Record<string, ReturnType<typeof texture>> = {};
      for (const key of [
        'map',
        'metalnessMap',
        'roughnessMap',
        'normalMap',
        'aoMap',
        'bumpMap',
        'alphaMap',
        'emissiveMap',
        'displacementMap',
      ] as const) {
        const t = m[key];
        if (t) maps[key] = texture(t, o.uuid + ' ' + m.uuid);
      }
      const attr = (name: string) => {
        const a = g.getAttribute(name);
        return a
          ? Array.from({ length: a.count }, (_, i) =>
              a.itemSize === 3 ? [a.getX(i), a.getY(i), a.getZ(i)] : [a.getX(i), a.getY(i)],
            )
          : undefined;
      };
      const tile = o.userData.tile ? o.userData : undefined;
      meshes.push({
        tile,
        uv: attr('uv'),
        uv1: attr('uv1'),
        normal: attr('normal'),
        id: o.uuid,
        slot: o.userData.slot,
        instance: parent?.userData.instance,
        matrix: o.matrixWorld.elements.slice(),
        clip: m.clippingPlanes?.map((p) => [...p.normal.toArray(), p.constant]),
        position: Array.from({ length: pos.count }, (_, i) => [pos.getX(i), pos.getY(i), pos.getZ(i)]).flat(),
        indices: indices.slice(group.start, group.start + group.count),
        material: {
          id: m.uuid,
          swatch: !!m.defines?.TESSORA_SWATCH,
          maps,
          normalScale: m.normalScale?.toArray(),
          transmission: m.transmission,
          ior: m.ior,
          coat: m.clearcoat,
          sheen: m.sheen,
          sheenColor: m.sheenColor?.toArray(),
          emission:
            parent?.userData.selected || (o.userData.slot && m.emissive?.getHex() === 0x101010)
              ? [0, 0, 0]
              : m.emissive?.toArray(),
          strength: m.emissiveIntensity,
          bump: m.bumpScale,
          displacement: m.displacementScale,
          color: m.color.toArray(),
          metal: m.metalness,
          rough: m.roughness,
          alpha: m.opacity,
        },
      });
    }
  });
  return {
    images,
    version: 1,
    unit: 'mm',
    axis: 'Z_UP',
    sceneId: scene.uuid,
    meshes,
    lights,
    camera: {
      matrix: camera.matrixWorld.elements.slice(),
      projection: camera.projectionMatrix.elements.slice(),
      type: camera.type,
    },
  };
}
