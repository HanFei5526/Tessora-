import * as T from 'three';
import type { FloorPlan, Ring } from '@tessora/contracts';
import { textureMappingForAllocation, textureMappingForTile } from '@tessora/geometry';
import { inside, level, type Details } from './building';
import type { ZoneTileLayer } from './plan-preview';
import { matchingSurfaces } from './tile-surfaces';
export function installed(layers: readonly ZoneTileLayer[], plan: FloorPlan, d: Details) {
  const root = new T.Group(),
    maps = new Map<string, T.Texture>(),
    materials = new Map<string, T.MeshStandardMaterial>();
  const loop = (r: Ring) => r.map(([x, y]) => new T.Vector2(x, y));
  const pending: Promise<void>[] = [];
  const loader = new T.TextureLoader();
  let dead = false;
  function dispose() {
    dead = true;
    maps.forEach((t) => t.dispose());
    materials.forEach((m) => m.dispose());
    root.children.forEach((m) => {
      if (m instanceof T.Mesh) m.geometry.dispose();
    });
  }
  try {
    for (const layer of layers) {
      const spec = layer.tile;
      if (!spec) continue;
      const faces = layer.surfaces?.enabled ? matchingSurfaces(layer.surfaces, spec, layer.zoneId) : [];
      layer.tiles.forEach((tile, i) => {
        for (const piece of tile.components) {
          const alloc = layer.materialEstimate?.allocations.find(
            (v) => v.demandId === JSON.stringify([tile.id, piece.id]),
          );
          const faceId =
            alloc?.faceId ?? layer.assignments?.find((v) => v.tileInstanceId === tile.id)?.faceId;
          const face = faces.find((v) => v.id === faceId) ?? faces[i % faces.length];
          if (faces.length && faceId && face?.id !== faceId) throw Error('砖面身份已失效');
          const mapping = alloc
            ? textureMappingForAllocation(alloc, piece.shape, spec)
            : textureMappingForTile(tile, spec, piece.shape);
          const shape = new T.Shape(loop(piece.shape.outer));
          shape.holes = piece.shape.holes.map((h) => new T.Path(loop(h)));
          const g = new T.ShapeGeometry(shape),
            p = g.getAttribute('position'),
            uv = g.getAttribute('uv');
          const [a, b, c, f, x, y] = mapping.sourceToWorld;
          for (let j = 0; j < p.count; j++) {
            const dx = p.getX(j) - x,
              dy = p.getY(j) - y;
            uv.setXY(j, (a * dx + b * dy) / spec.widthMm, (c * dx + f * dy) / spec.heightMm);
          }
          const url = face?.imageUrl ?? '';
          const room = plan.rooms.find((r) => piece.shape.outer.some((v) => inside(v, r.boundary)));
          const key = JSON.stringify([room?.id, url]);
          if (!materials.has(key)) {
            const mat = new T.MeshStandardMaterial({ color: url ? 0xffffff : 0xe1ddd5, roughness: 0.41 });
            materials.set(key, mat);
            if (url)
              pending.push(
                loader.loadAsync(url).then((t) => {
                  if (dead) {
                    t.dispose();
                    return;
                  }
                  t.colorSpace = T.SRGBColorSpace;
                  maps.set(key, t);
                  mat.map = t;
                  mat.needsUpdate = true;
                }),
              );
          }
          const mesh = new T.Mesh(g, materials.get(key));

          mesh.position.z = (room ? level(room, d).base : 0) + 0.6;
          mesh.receiveShadow = true;
          mesh.userData = {
            room: room?.id,
            tile: tile.id,
            face: face?.id,
            root: alloc?.rootId ?? tile.id,
            piece: piece.id,
          };
          root.add(mesh);
        }
      });
    }
  } catch (e) {
    dispose();
    throw e;
  }
  return { root, dispose, ready: Promise.all(pending) };
}
