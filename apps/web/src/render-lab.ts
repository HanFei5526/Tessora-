import { floorReflection } from './floor-reflection';
import { setSwatchMode } from './swatch-map';
import { quickAssets, usesSwatch } from './material-catalog';
import * as T from 'three';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import type { FloorPlan } from '@tessora/contracts';
import { axis, inside, level, type Details } from './building';
import { resources, mapped } from './lab-assets';
import { installed } from './lab-tiles';
import type { ZoneTileLayer } from './plan-preview';
import type { Lens } from './lens';
import type { Slot } from './finishes';
import { captureRenderDiagnostics, createDebugTimeline, isMaterialDebugEnabled } from './material-debug';
export type LabOptions = {
  assets: string[];
  progressive: boolean;
  reflection: boolean;
  stage: string;
  tone: string;
  light: string;
  ao: boolean;
  quality: number;
  exposure: number;
};
export function lab(
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  plan: FloorPlan,
  d: Details,
  sun: T.DirectionalLight,
  hemi: T.HemisphereLight,
  fill: T.PointLight,
  eye: T.PointLight,
  refresh: () => void,
  error: (s: string) => void,
) {
  const timeline = createDebugTimeline(),
    cache = resources(renderer, timeline),
    objects = new Map<T.Mesh, { id: string; material: T.MeshStandardMaterial; geometry: T.BufferGeometry }>();
  let lastDebugSnapshot: ReturnType<typeof captureRenderDiagnostics> | null = null;
  let dead = false,
    tiles: ReturnType<typeof installed> | undefined,
    last: readonly ZoneTileLayer[] = [];
  const reflector = floorReflection();
  const area = new T.RectAreaLight(),
    bounce = new T.RectAreaLight(0xffe5cb);
  const daylight = new T.DirectionalLight(0xffecd1);
  let shadowRoom = '';
  daylight.shadow.autoUpdate = false;
  daylight.castShadow = true;
  daylight.shadow.mapSize.set(2048, 2048);
  daylight.shadow.normalBias = 3;
  daylight.shadow.bias = -0.00012;
  daylight.shadow.radius = 4;
  daylight.shadow.intensity = 1;

  RectAreaLightUniformsLib.init();
  const pass = new RenderPass(scene, new T.Camera()),
    output = new OutputPass(),
    fx = new ShaderPass(FXAAShader);
  const composer = new EffectComposer(renderer);
  const ao = new GTAOPass(scene, new T.PerspectiveCamera(), 512, 512);
  ao.updateGtaoMaterial({ radius: 260, thickness: 115, distanceFallOff: 1, samples: 12 });
  ao.blendIntensity = 0.55;
  composer.addPass(pass);
  composer.addPass(ao);
  composer.addPass(output);
  composer.addPass(fx);
  const size = new T.Vector2();
  let width = 0,
    height = 0;
  function draw(camera: T.Camera, l: Lens, layers: readonly ZoneTileLayer[], o: LabOptions) {
    if (!tiles || last !== layers) {
      const replacement = installed(layers, plan, d);
      last = layers;
      tiles?.dispose();
      tiles = replacement;
      const active = tiles;
      active.ready
        .then(() => {
          if (!dead && active === tiles && active.root.children.some((c) => c.userData.face)) refresh();
        })
        .catch(() => {
          if (!dead && active === tiles) error('砖面载入失败');
        });
    }
    const optimized = !o.progressive && o.stage !== 'B',
      indoor = l.mode === '室内';
    const originalSun = sun.intensity;
    const originalVisibility = sun.visible;
    const ambient = hemi.intensity,
      light = eye.intensity,
      windowLight = fill.intensity,
      shadow = sun.shadow.intensity;
    const tiledRooms = new Set(tiles.root.children.map((m) => m.userData.room));
    const floors = new Map<string, T.MeshStandardMaterial>();
    const ceilingMeshes: T.Mesh[] = [];
    const hiddenLines: T.LineSegments[] = [];
    const originals = new Map<T.Mesh, [T.Material, T.BufferGeometry]>();
    const room = plan.rooms.find((r) => r.id === l.room);
    const pane = plan.windows?.find((w) => room?.wallBoundary?.wallIds.includes(w.wallId));
    const wall = plan.walls.find((w) => w.id === pane?.wallId);
    scene.updateMatrixWorld();
    try {
      scene.traverse((m) => {
        if (
          !o.progressive &&
          m instanceof T.LineSegments &&
          !m.userData.selection &&
          m.visible &&
          tiles?.root.children.length
        ) {
          hiddenLines.push(m);
          m.visible = false;
        }
        if (!(m instanceof T.Mesh) || !m.userData.slot) return;
        const slot: Slot = m.userData.slot;
        if (indoor && optimized && slot.part === '天花板' && !m.castShadow) {
          m.castShadow = true;
          ceilingMeshes.push(m);
        }
        const index = m.material.userData.appearance;
        // Undefined is the original white-model surface, including after undo.
        if (index === undefined) return;
        const custom = typeof index === 'object' ? index : undefined;

        const id = custom?.asset ?? quickAssets[index];
        if (!cache.available(id)) return;
        const key = custom ? JSON.stringify([id, custom.scale, custom.rotation, custom.offset]) : id;
        const previous = objects.get(m);
        if (previous?.id !== key) {
          previous?.material.dispose();
          previous?.geometry.dispose();
          if (previous) timeline.record('material:dispose', { key: previous.id, slot: slot.key });
          const material = cache.create(id);
          material.userData.nativeColor = material.color.clone();
          material.side = id === 'Glass' ? T.DoubleSide : m.material.side;
          const geometry = mapped(
            m,
            custom ?? {
              asset: id,
              baseColor: material.color.getHexString(),
              rotation: 0,
              scale: 1,
              offset: [0, 0],
            },
          );
          objects.set(m, { id: key, geometry, material });
          timeline.record('material:create', { id, key, slot: slot.key, type: material.type });
        }
        const obj = objects.get(m)!;

        setSwatchMode(obj.material, usesSwatch(custom));
        obj.material.color.copy(
          custom && !usesSwatch(custom) ? obj.material.userData.nativeColor : m.material.color,
        );
        // Local IBL keeps the white shell and unedited furniture under their original lights.
        obj.material.envMap = o.progressive ? (cache.environment() ?? null) : null;
        obj.material.envMapIntensity = o.progressive ? 0.32 : 1;
        obj.material.envMapRotation.x = Math.PI / 2;
        if (slot.part === '地面') floors.set(slot.room, m.material);
        originals.set(m, [m.material, m.geometry]);
        obj.material.emissive.copy(m.material.emissive);
        obj.material.clippingPlanes = m.material.clippingPlanes;
        obj.material.clipShadows = true;
        m.material = obj.material;
        m.geometry = obj.geometry;
      });
      for (const tile of tiles.root.children) {
        if (!(tile instanceof T.Mesh)) continue;
        const floor = floors.get(tile.userData.room);

        tile.visible = !o.progressive || !!floor;
        if (!tile.visible) continue;
        setSwatchMode(tile.material, usesSwatch(floor?.userData.appearance));
        tile.material.color.setHex(tile.material.map ? 0xffffff : 0xe1ddd5);
        tile.material.emissive.setHex(0);
        if (floor) {
          tile.material.emissive.copy(floor.emissive);
          if (floor.userData.appearance !== undefined) tile.material.color.copy(floor.color);
        }
      }
      scene.add(tiles.root);
      if (optimized) {
        scene.environment = cache.environment();
        scene.environmentRotation.x = Math.PI / 2;

        scene.environmentIntensity = indoor ? (pane ? 0.23 : 0.12) : 0.55;
        hemi.intensity = indoor ? (pane?.id ? 0.58 : 0.72) : 1.35;
        if (indoor) sun.visible = false;
        eye.intensity = indoor ? (pane ? 8000 : 72000) : 0;
        fill.intensity = 0;
        sun.shadow.intensity = 0.85;
        if (indoor && room && pane && wall) {
          const { base } = level(room, d);
          if (shadowRoom !== room.id) {
            daylight.shadow.needsUpdate = true;
            shadowRoom = room.id;
          }
          const { point } = axis(wall),
            [a, b] = pane.spanMm,
            t = (a + b) / 2;
          const dist = wall.thickness / 2 + 12;
          const sign = inside(point(t, dist), room.boundary) ? 1 : -1;
          const [x, y] = point(t, sign * dist),
            [u, v] = point(t, sign * (dist + 500));
          area.width = b - a;
          area.height = pane.heightMm;
          area.position.set(x, y, base + pane.sillMm + pane.heightMm * 0.5);
          area.up.set(0, 0, 1);
          area.lookAt(u, v, area.position.z);
          area.intensity = o.light === '明亮日间' ? 6.2 : o.light === '柔和日光' ? 3.8 : 1.2;
          const [nx, ny] = [(u - x) / 500, (v - y) / 500];
          const depth = Math.max(1000, ...room.boundary.outer.map(([a, b]) => (a - x) * nx + (b - y) * ny));
          const mid = area.position.clone();
          // Window-local daylight study. Aperture and obstructions come from the live shell shadow map.
          const ray = new T.Vector3(nx - 0.48 * ny, ny + 0.48 * nx, -0.48).normalize();
          daylight.target.position.copy(mid).addScaledVector(ray, depth * 0.45);
          daylight.position.copy(mid).addScaledVector(ray, -depth * 1.8);
          const extent = Math.max(3000, depth * 0.84, area.width);
          Object.assign(daylight.shadow.camera, {
            left: -extent,
            right: extent,
            bottom: -extent,
            top: extent,
            near: 10,
            far: depth * 4,
          });
          daylight.shadow.camera.updateProjectionMatrix();
          daylight.intensity = o.light === '明亮日间' ? 4.1 : o.light === '柔和日光' ? 2.65 : 0;
          area.intensity *= 1.35;
          bounce.position.set(x + nx * depth * 0.4, y + ny * depth * 0.4, base + 60);
          bounce.width = area.width * 1.4;
          bounce.height = depth * 0.58;
          bounce.lookAt(bounce.position.x, bounce.position.y, base + 1800);
          bounce.intensity = area.intensity * 0.12;
          scene.add(area, bounce, daylight, daylight.target);
        }
        if (['暖光', '中性', '冷光'].includes(o.light) && indoor) {
          eye.color.setHex(o.light === '暖光' ? 0xffce9d : o.light === '冷光' ? 0xc8ddff : 0xffffff);
          eye.intensity = 82000;
        }
      }
      renderer.toneMapping = o.tone === 'ACES' ? T.ACESFilmicToneMapping : T.NeutralToneMapping;
      renderer.toneMappingExposure = o.exposure;
      // Reflector disables shadowMap.autoUpdate; avoid sampling an unallocated daylight shadow map (GL_INVALID_OPERATION 1282).
      const hadDaylightShadowMap = !!daylight.shadow.map;
      const prevDaylightCast = daylight.castShadow;
      if (daylight.parent && !hadDaylightShadowMap) daylight.castShadow = false;
      try {
        reflector.draw(
          renderer,
          scene,
          camera,
          tiles.root,
          l.room,
          optimized && indoor && o.stage === 'D' && o.reflection
            ? JSON.stringify([
                l,
                renderer.domElement.width,
                renderer.domElement.height,
                hadDaylightShadowMap,
                daylight.shadow.needsUpdate,
                o.light,
                [...originals.values()].map(([m]) => m.userData.appearance),
              ])
            : '',
        );
      } finally {
        daylight.castShadow = prevDaylightCast;
      }
      if (!o.progressive && o.stage === 'D') {
        renderer.getDrawingBufferSize(size);
        if (width !== size.x || height !== size.y) {
          width = size.x;
          height = size.y;
          composer.setPixelRatio(1);
          composer.setSize(width, height);
          fx.uniforms.resolution.value.set(1 / width, 1 / height);
        }
        ao.camera = camera;
        ao.enabled = o.ao && camera instanceof T.PerspectiveCamera;
        pass.camera = camera;
        composer.render();
        if (daylight.parent && !hadDaylightShadowMap && daylight.shadow.map) {
          requestAnimationFrame(() => {
            if (!dead) refresh();
          });
        }
      } else renderer.render(scene, camera);
      if (isMaterialDebugEnabled()) {
        lastDebugSnapshot = captureRenderDiagnostics({
          renderer,
          scene,
          lens: l,
          options: o,
          originals,
          objects,
          lights: [
            { name: 'sun', light: sun },
            { name: 'hemi', light: hemi },
            { name: 'fill', light: fill },
            { name: 'eye', light: eye },
            { name: 'daylight', light: daylight },
            { name: 'area', light: area },
            { name: 'bounce', light: bounce },
          ],
          events: timeline.snapshot(),
        });
      }
      if (new URLSearchParams(location.search).has('lab'))
        renderer.domElement.dataset.audit = JSON.stringify({
          stage: o.stage,
          progressive: o.progressive,
          assigned: [...new Set([...originals.keys()].map((m) => m.userData.slot.key))],
          window: pane?.id,
          sun: daylight.parent ? daylight.intensity : sun.intensity,
          area: area.parent ? area.intensity : 0,
          hemi: hemi.intensity,
          eye: eye.intensity,
          environment: scene.environmentIntensity,
          exposure: renderer.toneMappingExposure,
          reflection: optimized && indoor && o.stage === 'D' && o.reflection && tiledRooms.has(l.room),
          drawCalls: renderer.info.render.calls,
          materials: [
            ...new Set(
              [...originals.keys()]
                .map((mesh) => objects.get(mesh)!)
                .map(({ material: m, id }) =>
                  [
                    id,
                    m.type,
                    m.map?.colorSpace,
                    !!m.normalMap,
                    !!m.roughnessMap,
                    !!m.aoMap,
                    !!m.metalnessMap,
                  ].join('|'),
                ),
            ),
          ],
        });
      renderer.domElement.dataset.tiles = String(tiles.root.children.length);
    } finally {
      scene.remove(area, bounce, daylight, daylight.target, tiles.root);
      sun.intensity = originalSun;
      sun.visible = originalVisibility;
      ceilingMeshes.forEach((m) => (m.castShadow = false));
      hiddenLines.forEach((m) => (m.visible = true));
      originals.forEach(([mat, g], m) => {
        m.material = mat;
        m.geometry = g;
      });
      hemi.intensity = ambient;
      eye.intensity = light;
      eye.color.setHex(0xffffff);
      fill.intensity = windowLight;
      sun.shadow.intensity = shadow;
      scene.environment = null;
      scene.environmentIntensity = 1;
      scene.environmentRotation.set(0, 0, 0);
      renderer.toneMapping = T.NeutralToneMapping;
      renderer.toneMappingExposure = 1.08;
    }
  }
  return {
    init: cache.init,
    prepare: async (o: LabOptions) => {
      await Promise.all(o.assets.map(cache.ensure));
    },
    draw,
    debugSnapshot: () => lastDebugSnapshot,
    dispose() {
      dead = true;
      tiles?.dispose();
      objects.forEach((o) => {
        o.geometry.dispose();
        o.material.dispose();
      });
      reflector.dispose();
      ao.dispose();
      ao.gtaoMaterial.dispose();
      ao.blendMaterial.dispose();
      cache.dispose();
      daylight.shadow.dispose();
      bounce.dispose();
      area.dispose();
      pass.dispose();
      output.dispose();
      fx.dispose();
      composer.dispose();
    },
  };
}
