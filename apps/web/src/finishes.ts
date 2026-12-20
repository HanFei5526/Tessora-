import * as T from 'three';
import type { FloorPlan } from '@tessora/contracts';
import { axis, inside } from './building';
export type Slot = {
  key: string;
  id: string;
  room: string;
  label: string;
  part: string;
};
export function tag(m: T.Mesh, id: string, room: string, label: string, part: string, index = part) {
  m.userData.slot = { key: JSON.stringify([id, index]), id, room, label, part };
}
// ExtrudeGeometry is non-indexed. Retain the exact union triangles and UVs.
export function walls(g: T.BufferGeometry, p: FloorPlan) {
  const buckets = new Map<string, { id: string; room: string; side: string; indices: number[] }>();
  const pos = g.getAttribute('position'),
    norm = g.getAttribute('normal');
  for (let i = 0; i < pos.count; i += 3) {
    const x = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3,
      y = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const nx = norm.getX(i),
      ny = norm.getY(i);
    let id = '',
      side = '',
      best = Infinity;
    if (Math.abs(norm.getZ(i)) < 0.01)
      for (const w of p.walls) {
        const a = axis(w),
          c = Math.cos(a.a),
          s = Math.sin(a.a),
          t = (x - a.x) * c + (y - a.y) * s,
          n = (y - a.y) * c - (x - a.x) * s;
        const dot = ny * c - nx * s;
        const score =
          Math.max(0, -t, t - a.length) + Math.abs(Math.abs(n) - w.thickness / 2) + 100 * (1 - Math.abs(dot));
        if (score < best) {
          best = score;
          id = w.id;
          side = dot >= 0 ? 'left' : 'right';
        }
      }
    const room = p.rooms.find((r) => inside([x + nx * 5, y + ny * 5], r.boundary))?.id ?? '';
    const key = JSON.stringify([id, side, room]);
    if (!buckets.has(key)) buckets.set(key, { id, side, room, indices: [] });
    buckets.get(key)!.indices.push(i, i + 1, i + 2);
  }
  return [...buckets.values()].map((b) => {
    const geometry = new T.BufferGeometry();
    for (const [name, a] of Object.entries(g.attributes)) {
      const values = b.indices.flatMap((i) =>
        Array.from({ length: a.itemSize }, (_, j) => a.array[i * a.itemSize + j]),
      );
      geometry.setAttribute(name, new T.Float32BufferAttribute(values, a.itemSize));
    }
    return { ...b, geometry };
  });
}
export const samples = [
  ['墙漆', '#bb7359', 0.88, 0],
  ['灰泥', '#d7cab2', 1, 0],
  ['木材', '#936342', 0.52, 0],
  ['石材', '#838784', 0.34, 0],
  ['织物', '#467674', 1, 0],
  ['皮革', '#753f31', 0.48, 0],
  ['金属', '#798491', 0.26, 0.72],
  ['玻璃', '#70b9cf', 0.08, 0],
] as const;
export type Paint = Record<string, import('./material-catalog').Binding>;
export function editor(
  scene: T.Scene,
  canvas: HTMLCanvasElement,
  camera: () => T.Camera,
  render: () => void,
) {
  const slots = new Map<string, Slot>();
  const meshes: { m: T.Mesh; base: T.MeshStandardMaterial; slot: Slot }[] = [];
  function scan(root: T.Object3D) {
    root.traverse((m) => {
      if (!(m instanceof T.Mesh) || !m.userData.slot) return;
      const slot: Slot = m.userData.slot;
      slots.set(slot.key, slot);
      const base = m.material;
      m.material = base.clone();
      meshes.push({ m, base, slot });
    });
  }
  scan(scene);
  function pick(x: number, y: number, through: boolean): Slot | undefined {
    const r = canvas.getBoundingClientRect(),
      cam = camera(),
      ray = new T.Raycaster();
    ray.setFromCamera(new T.Vector2((2 * (x - r.left)) / r.width - 1, 1 - (2 * (y - r.top)) / r.height), cam);
    for (const h of ray.intersectObject(scene, true)) {
      const m = h.object;
      if (!(m instanceof T.Mesh)) continue;
      let visible = m.visible;
      m.traverseAncestors((a) => {
        visible &&= a.visible;
      });
      const mat = m.material as T.MeshStandardMaterial;
      if (
        !visible ||
        !mat.visible ||
        mat.opacity === 0 ||
        Math.abs(h.point.clone().project(cam).z) > 1 ||
        mat.clippingPlanes?.some((p: T.Plane) => p.distanceToPoint(h.point) < 0)
      )
        continue;
      if (mat.transparent && (through || !m.userData.slot)) continue;
      return m.userData.slot;
    }
  }
  // Smooth upholstery has no sharp edges. Expand its back faces in screen
  // space so the selection stays fine at different camera distances.
  const rims = new Map<T.Mesh, T.Mesh>();
  const rim = new T.ShaderMaterial({
    side: T.BackSide,
    transparent: true,
    depthWrite: false,
    uniforms: { size: { value: new T.Vector2() } },
    vertexShader: `
      uniform vec2 size;
      void main() {
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.);
        vec2 n = (normalMatrix * normal).xy;
        p.xy += 3. * p.w * n / (max(length(n),0.001) * size);
        gl_Position = p;
      }`,
    fragmentShader: `void main(){ gl_FragColor = vec4(0.10,0.59,0.89,1.); }`,
  });
  function silhouette(mesh: T.Mesh, visible: boolean) {
    let border = rims.get(mesh);
    if (visible && !border) {
      border = new T.Mesh(mesh.geometry, rim);
      border.userData.helper = true;
      border.raycast = () => {};
      border.onBeforeRender = () =>
        rim.uniforms.size.value.set(canvas.clientWidth || 1, canvas.clientHeight || 1);
      border.renderOrder = 100;
      mesh.add(border);
      rims.set(mesh, border);
    }
    if (border) border.visible = visible;
  }
  const outlines = new Map<T.Mesh, T.LineSegments>();
  const accent = new T.LineBasicMaterial({
    color: 0x2394d5,
    toneMapped: false,
    transparent: true,
    depthWrite: false,
  });
  function outline(mesh: T.Mesh, visible: boolean) {
    let line = outlines.get(mesh);
    if (visible && !line) {
      line = new T.LineSegments(new T.EdgesGeometry(mesh.geometry, 38), accent);
      line.userData.selection = true;
      line.raycast = () => {};
      line.renderOrder = 100;
      mesh.add(line);
      outlines.set(mesh, line);
    }
    if (line) line.visible = visible;
  }
  function display(paint: Paint, selected: string[], hover: string, whiteModel: boolean) {
    for (const { m, base, slot } of meshes) {
      const binding = paint[slot.key],
        sample = typeof binding === 'number' ? samples[binding] : undefined,
        mat = m.material as T.MeshStandardMaterial;
      mat.userData.appearance = binding;
      const white = whiteModel && m.userData.authored;
      const overridden = white || binding !== undefined;
      for (const channel of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap'] as const) {
        if (channel !== 'map' && !m.userData.authored) continue;
        const texture = overridden ? null : base[channel];
        if (mat[channel] !== texture) {
          mat[channel] = texture;
          mat.needsUpdate = true;
        }
      }
      if (m.userData.authored && mat instanceof T.MeshPhysicalMaterial && base instanceof T.MeshPhysicalMaterial) {
        mat.sheen = overridden ? 0 : base.sheen;
      }
      if (white) mat.color.setHex(0xfcfcfc);
      else if (typeof binding === 'object') mat.color.set(binding.baseColor);
      else if (sample) mat.color.set(sample[1]);
      else mat.color.copy(base.color);
      mat.roughness = white ? 1 : sample?.[2] ?? base.roughness;
      mat.metalness = white ? 0 : sample?.[3] ?? base.metalness;
      const chosen = selected.includes(slot.key);
      if (m.userData.original) silhouette(m, chosen);
      else outline(m, chosen);
      mat.emissive.setHex(!chosen && hover === slot.key ? 0x101010 : 0);
    }
    render();
  }
  return {
    scan,
    slots,
    pick,
    display,
    releaseBases: () => {
      outlines.forEach((line) => {
        line.removeFromParent();
        line.geometry.dispose();
      });
      accent.dispose();
      rims.forEach((mesh) => mesh.removeFromParent());
      rim.dispose();
      meshes.forEach(({ base }) => base.dispose());
    },
  };
}

// Static EXT_mesh_gpu_instancing assets use the asset-local node path and
// instance ordinal. Preserve parent transforms and share immutable geometry.
export function expandInstances(root: T.Object3D, path = 'root') {
  root.children.slice().forEach((node, i) => {
    const key = path + '/' + i;
    expandInstances(node, key);
    if (!(node instanceof T.InstancedMesh)) return;
    const group = new T.Group();
    if (node.matrixAutoUpdate) node.updateMatrix();
    group.matrix.copy(node.matrix);
    group.matrixAutoUpdate = false;
    group.visible = node.visible;
    group.add(...node.children.slice());
    for (let j = 0; j < node.count; j++) {
      const mesh = new T.Mesh(node.geometry, node.material);
      mesh.matrixAutoUpdate = false;
      node.getMatrixAt(j, mesh.matrix);
      mesh.userData.instanceKey = key + '/' + j;
      group.add(mesh);
    }
    root.remove(node);
    root.add(group);
    node.dispose();
  });
}
