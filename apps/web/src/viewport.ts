import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { FloorPlan, Point } from '@tessora/contracts';
import type { GeometryAdapter } from '@tessora/geometry-adapter';
import { bounds, inside, level, type Details } from './building';
import { joints, release, shell } from './shell';
import type { ZoneTileLayer } from './plan-preview';
import type { Lens, Item } from './lens';

export function viewport(
  canvas: HTMLCanvasElement,
  p: FloorPlan,
  d: Details,
  geo: GeometryAdapter,
  layers: readonly ZoneTileLayer[],
  error: (s: string) => void,
) {
  const start = performance.now();
  const { group, ceiling, caps } = shell(p, d, geo);
  let lines = joints(layers, p, d),
    current = layers;
  const scene = new T.Scene(),
    renderer = new T.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.localClippingEnabled = true;
  const plane = new T.Plane(new T.Vector3(0, 0, -1), 1050);
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  scene.background = new T.Color(0xf6f6f5);
  const b = bounds(p.rooms.flatMap((r) => r.boundary.outer)),
    cx = b.x + b.w / 2,
    cy = b.y + b.h / 2,
    size = Math.max(3400, b.w, b.h);
  const sun = new T.DirectionalLight(0xfffdf9, 1.38);
  sun.position.set(cx - size * 0.45, cy - size * 0.6, size * 1.5);
  sun.target.position.set(cx, cy, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, {
    left: -size,
    right: size,
    top: size,
    bottom: -size,
    near: 5,
    far: size * 4,
  });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = 4;
  sun.shadow.radius = 3;
  const ambient = new T.HemisphereLight(0xffffff, 0xe4e2df, 1.65);
  ambient.position.set(0, 0, 1);
  const light = new T.PointLight(0xfffefa, 0, 0, 1.5);
  scene.add(group, lines, sun, sun.target, ambient, light);
  let camera: T.Camera,
    lens: Lens,
    dead = false;
  const render = () => {
    if (camera && !dead) {
      renderer.render(scene, camera);
      canvas.dataset.frames = String(renderer.info.render.frame);
      canvas.dataset.memory = JSON.stringify(renderer.info.memory);
    }
  };
  canvas.dataset.build = String(performance.now() - start);
  function update(l: Lens) {
    lens = l;
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    if (
      canvas.width !== Math.floor(w * renderer.getPixelRatio()) ||
      canvas.height !== Math.floor(h * renderer.getPixelRatio())
    )
      renderer.setSize(w, h, false);
    const ratio = w / h,
      indoor = l.mode === '室内',
      top = l.mode === '顶视',
      ortho = top || l.mode === '轴测';
    const span = (Math.max(b.h, b.w / ratio, 3000) * (top ? 1.13 : 1.47)) / l.zoom;
    const r = p.rooms.find((r) => r.id === l.room) ?? p.rooms[0],
      { base, height } = level(r, d);
    const dir = new T.Vector3(Math.cos(l.yaw), Math.sin(l.yaw), 0);
    camera = ortho
      ? new T.OrthographicCamera((-span * ratio) / 2, (span * ratio) / 2, span / 2, -span / 2, 1, size * 12)
      : new T.PerspectiveCamera(l.fov, ratio, 12, size * 12);
    camera.up.set(0, 0, 1);
    if (indoor) {
      camera.position.set(l.x, l.y, base + l.height);
      camera.lookAt(camera.position.clone().add(dir));
    } else {
      const target = new T.Vector3(l.x, l.y, base + (top ? 0 : ortho ? 500 : height * 0.4));
      const distance = ortho ? size * 4 : (size * 1.45) / l.zoom;
      if (top) {
        camera.up.set(0, 1, 0);
        camera.position.copy(target).z += distance;
      } else
        camera.position.copy(target).addScaledVector(dir, -distance * Math.cos(l.pitch)).z +=
          distance * Math.sin(l.pitch);
      camera.lookAt(target);
    }
    light.position.set(l.x, l.y, base + Math.min(height - 150, l.height + 500));
    light.intensity = indoor ? 71000 : 0;
    ambient.intensity = indoor ? 1.86 : 1.9;
    caps.visible = ortho;
    group.traverse((m) => {
      if (m instanceof T.Mesh && m.parent !== caps && m.parent !== ceiling) {
        m.material.clippingPlanes = ortho ? [plane] : null;
        m.material.clipShadows = true;
      }
    });
    ceiling.visible = indoor;
    ceiling.children.forEach((m) => (m.castShadow = false));
    lines.visible = l.tiles;
    render();
  }
  const observer = new ResizeObserver(() => {
    if (lens) update(lens);
  });
  observer.observe(canvas);
  const nodes = new Map<string, T.Group>(),
    loader = new GLTFLoader();
  function sync(items: Item[], selected: string[]) {
    for (const [id, node] of nodes)
      if (!items.some((i) => i.id === id)) {
        scene.remove(node);
        release(node);
        nodes.delete(id);
      }
    for (const i of items) {
      let node = nodes.get(i.id);
      if (!node) {
        const holder = new T.Group();
        node = holder;
        nodes.set(i.id, holder);
        scene.add(node);
        const t = performance.now();
        loader.load(
          '/studio/' + i.asset + '.glb',
          (g) => {
            if (dead || !holder.parent) {
              release(g.scene);
              return;
            }
            g.scene.rotation.x = Math.PI / 2;
            g.scene.traverse((m) => {
              if (m instanceof T.Mesh) {
                m.userData.original = m.material;
                m.material = new T.MeshStandardMaterial({
                  color:
                    m.material.name === 'trim' ? 0xaaa9a6 : m.material.name === 'frame' ? 0xd7d5d1 : 0xefede9,
                  side: m.material.side,
                });
                m.castShadow = m.receiveShadow = true;
              }
            });
            holder.add(g.scene);
            holder.traverse((m) => {
              if (m instanceof T.Mesh) m.material.emissive.setHex(holder.userData.selected ? 0x102433 : 0);
            });
            canvas.dataset.load = String(performance.now() - t);
            render();
          },
          undefined,
          () => error('家具加载失败 ' + i.asset),
        );
      }
      const room = p.rooms.find((r) => inside([i.x, i.y], r.boundary));
      node.position.set(i.x, i.y, room ? level(room, d).base : 0);
      node.rotation.z = (i.angle * Math.PI) / 180;
      node.scale.setScalar(1000 * i.scale);
      node.userData.selected = selected.includes(i.id);
      node.traverse((m) => {
        if (m instanceof T.Mesh) m.material.emissive.setHex(selected.includes(i.id) ? 0x102433 : 0);
      });
    }
    render();
  }
  function pick(x: number, y: number) {
    const rect = canvas.getBoundingClientRect(),
      ray = new T.Raycaster();
    ray.setFromCamera(
      new T.Vector2((2 * (x - rect.left)) / rect.width - 1, 1 - (2 * (y - rect.top)) / rect.height),
      camera,
    );
    const hit = ray
      .intersectObjects([...nodes.values(), group], true)
      .find(
        (h) =>
          (h.object.parent !== ceiling || ceiling.visible) &&
          (h.object.parent !== caps || caps.visible) &&
          (!caps.visible || h.point.z <= 1051 || h.object.parent !== group),
      );
    const id = [...nodes].find(([, n]) => hit && n.getObjectById(hit.object.id))?.[0];
    const room = p.rooms.find((r) => r.id === hit?.object.name) ?? p.rooms.find((r) => r.id === lens.room);
    const v = ray.ray.intersectPlane(
      new T.Plane(new T.Vector3(0, 0, 1), room ? -level(room, d).base : 0),
      new T.Vector3(),
    );
    return { id, source: hit?.object.name, room: room?.id, q: v ? ([v.x, v.y] as Point) : undefined };
  }
  function tileUpdate(next: readonly ZoneTileLayer[]) {
    if (next.length === current.length && next.every((v, i) => v.tiles === current[i].tiles)) return;
    scene.remove(lines);
    release(lines);
    current = next;
    lines = joints(next, p, d);
    scene.add(lines);
    lines.visible = lens.tiles;
    render();
  }
  return {
    update,
    sync,
    pick,
    tileUpdate,
    dispose() {
      dead = true;
      observer.disconnect();
      release(scene);
      const map = sun.shadow.map;
      if (map?.depthTexture) {
        map.depthTexture.dispose();
        map.depthTexture = null;
      }
      sun.shadow.dispose();
      renderer.dispose();
      canvas.dataset.released = JSON.stringify(renderer.info.memory);
      if (!canvas.isConnected) renderer.forceContextLoss();
    },
  };
}
