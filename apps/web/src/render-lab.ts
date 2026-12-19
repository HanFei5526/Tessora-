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
import { axis, bounds, inside, level, type Details } from './building';
import { resources, mapped } from './lab-assets';
import { installed } from './lab-tiles';
import type { ZoneTileLayer } from './plan-preview';
import type { Lens } from './lens';
import type { Slot } from './finishes';
import { captureRenderDiagnostics, createDebugTimeline, isMaterialDebugEnabled } from './material-debug';
import { createArchPathTracer, type PathTraceStatus } from './path-tracer';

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

export type { PathTraceStatus };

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
  onPathTrace?: (status: PathTraceStatus) => void,
) {
  const timeline = createDebugTimeline(),
    cache = resources(renderer, timeline),
    objects = new Map<T.Mesh, { id: string; material: T.MeshStandardMaterial; geometry: T.BufferGeometry }>();
  const tracer = createArchPathTracer(renderer, onPathTrace);
  let lastDebugSnapshot: ReturnType<typeof captureRenderDiagnostics> | null = null;
  let dead = false,
    tiles: ReturnType<typeof installed> | undefined,
    last: readonly ZoneTileLayer[] = [];
  let ptTimer: ReturnType<typeof setTimeout> | undefined;

  const reflector = floorReflection();
  const windowLights: T.RectAreaLight[] = [];
  const bounce = new T.RectAreaLight(0xffe6cc);
  const ceilingFill = new T.RectAreaLight(0xfff5e8);
  const daylight = new T.DirectionalLight(0xfff1dc);
  let shadowRoom = '';
  daylight.shadow.autoUpdate = false;
  daylight.castShadow = true;
  daylight.shadow.mapSize.set(2048, 2048);
  daylight.shadow.normalBias = 4;
  daylight.shadow.bias = -0.00014;
  daylight.shadow.radius = 3.5;
  daylight.shadow.intensity = 1;

  const archWindowGlass = new T.MeshPhysicalMaterial({
    color: 0xf4f9fc,
    roughness: 0.03,
    metalness: 0,
    ior: 1.5,
    transmission: 0.94,
    thickness: 8,
    transparent: false,
  });

  RectAreaLightUniformsLib.init();
  const pass = new RenderPass(scene, new T.Camera()),
    output = new OutputPass(),
    fx = new ShaderPass(FXAAShader);
  const composer = new EffectComposer(renderer);
  const ao = new GTAOPass(scene, new T.PerspectiveCamera(), 512, 512);
  ao.updateGtaoMaterial({ radius: 320, thickness: 130, distanceFallOff: 1, samples: 16 });
  ao.blendIntensity = 0.68;
  composer.addPass(pass);
  composer.addPass(ao);
  composer.addPass(output);
  composer.addPass(fx);
  const size = new T.Vector2();
  let width = 0,
    height = 0;

  function ensureWindowLight(index: number) {
    while (windowLights.length <= index) windowLights.push(new T.RectAreaLight(0xf8fbff));
    return windowLights[index];
  }

  function stopPathTracing() {
    if (ptTimer !== undefined) {
      clearTimeout(ptTimer);
      ptTimer = undefined;
    }
    tracer.stop(true);
  }

  function configureRoomWindows(
    room: FloorPlan['rooms'][number] | undefined,
    o: LabOptions,
    forPathTracing: boolean,
  ) {
    const addedLights: T.Object3D[] = [];
    if (!room) return { addedLights, hasWindow: false, firstPaneId: undefined as string | undefined };
    const panes = (plan.windows ?? []).filter((w) => room.wallBoundary?.wallIds.includes(w.wallId));
    const { base, height: roomHeight } = level(room, d);
    if (!panes.length) {
      // Windowless room: soft overhead architectural diffuser panel.
      const rb = bounds(room.boundary.outer);
      ceilingFill.position.set(rb.x + rb.w / 2, rb.y + rb.h / 2, base + roomHeight - 40);
      ceilingFill.width = Math.max(800, rb.w * 0.45);
      ceilingFill.height = Math.max(800, rb.h * 0.45);
      ceilingFill.up.set(0, 1, 0);
      ceilingFill.lookAt(ceilingFill.position.x, ceilingFill.position.y, base);
      ceilingFill.intensity = forPathTracing ? 3.8 : 2.6;
      scene.add(ceilingFill);
      addedLights.push(ceilingFill);
      return { addedLights, hasWindow: false, firstPaneId: undefined };
    }

    panes.forEach((pane, idx) => {
      const wall = plan.walls.find((w) => w.id === pane.wallId);
      if (!wall) return;
      const { point } = axis(wall),
        [a, b] = pane.spanMm,
        t = (a + b) / 2;
      const dist = wall.thickness / 2 + 16;
      const sign = inside(point(t, dist), room.boundary) ? 1 : -1;
      const [x, y] = point(t, sign * dist),
        [u, v] = point(t, sign * (dist + 500));
      const area = ensureWindowLight(idx);
      area.width = Math.max(200, b - a - 80);
      area.height = Math.max(200, pane.heightMm - 80);
      area.position.set(x, y, base + pane.sillMm + pane.heightMm * 0.5);
      area.up.set(0, 0, 1);
      area.lookAt(u, v, area.position.z);
      const baseIntensity = o.light === '明亮日间' ? 6.8 : o.light === '柔和日光' ? 5.2 : 2.0;
      area.intensity = forPathTracing ? baseIntensity * 1.15 : baseIntensity * 1.35;
      area.color.setHex(o.light === '暖光' ? 0xfff0dc : o.light === '冷光' ? 0xeaf2ff : 0xfcf9f4);
      scene.add(area);
      addedLights.push(area);

      if (idx === 0) {
        const [nx, ny] = [(u - x) / 500, (v - y) / 500];
        const depth = Math.max(1200, ...room.boundary.outer.map(([px, py]) => (px - x) * nx + (py - y) * ny));
        const mid = area.position.clone();
        // Diagonal architectural sunlight shaft entering through the window aperture.
        const ray = new T.Vector3(nx - 0.42 * ny, ny + 0.42 * nx, -0.46).normalize();
        daylight.target.position.copy(mid).addScaledVector(ray, depth * 0.45);
        daylight.position.copy(mid).addScaledVector(ray, -depth * 1.8);
        const extent = Math.max(3200, depth * 0.9, area.width * 1.2);
        Object.assign(daylight.shadow.camera, {
          left: -extent,
          right: extent,
          bottom: -extent,
          top: extent,
          near: 10,
          far: depth * 4.5,
        });
        daylight.shadow.camera.updateProjectionMatrix();
        if (shadowRoom !== room.id) {
          daylight.shadow.needsUpdate = true;
          shadowRoom = room.id;
        }
        daylight.intensity =
          o.light === '明亮日间'
            ? forPathTracing
              ? 9.5
              : 5.4
            : o.light === '柔和日光'
              ? forPathTracing
                ? 7.5
                : 3.8
              : 0;
        daylight.color.setHex(0xffefd6);
        scene.add(daylight, daylight.target);
        addedLights.push(daylight, daylight.target);

        if (!forPathTracing) {
          bounce.position.set(x + nx * depth * 0.42, y + ny * depth * 0.42, base + 60);
          bounce.width = area.width * 1.5;
          bounce.height = depth * 0.6;
          bounce.lookAt(bounce.position.x, bounce.position.y, base + 1800);
          bounce.intensity = area.intensity * 0.16;
          scene.add(bounce);
          addedLights.push(bounce);
        }
      }
    });

    return { addedLights, hasWindow: addedLights.length > 0, firstPaneId: panes[0]?.id };
  }

  function runPathTrace(
    camera: T.Camera,
    l: Lens,
    o: LabOptions,
    ptKey: string,
    samples = 64,
  ) {
    if (dead || !tiles || !tracer.supported() || !(camera instanceof T.PerspectiveCamera)) return;
    const room = plan.rooms.find((r) => r.id === l.room);
    const originals = new Map<T.Mesh, [T.Material, T.BufferGeometry]>();
    const swatchOverrides: { mat: T.MeshStandardMaterial; map: T.Texture | null; color: T.Color }[] = [];
    const whiteCalibrated: { mat: T.MeshStandardMaterial; color: T.Color; roughness: number }[] = [];
    const hiddenObjects: T.Object3D[] = [];
    const prevSunVisible = sun.visible;
    const prevHemiVisible = hemi.visible;
    const prevFillVisible = fill.visible;
    const prevEyeVisible = eye.visible;
    const prevBg = scene.background;
    const prevBgRot = scene.backgroundRotation.clone();
    const prevBgInt = scene.backgroundIntensity;
    const prevBgBlur = scene.backgroundBlurriness;
    const prevEnv = scene.environment;
    const prevEnvRot = scene.environmentRotation.clone();
    const prevEnvInt = scene.environmentIntensity;
    let addedLights: T.Object3D[] = [];

    scene.updateMatrixWorld(true);
    try {
      const floors = new Map<string, T.MeshStandardMaterial>();
      scene.traverse((obj) => {
        if (obj instanceof T.LineSegments || obj.userData.helper) {
          if (obj.visible) {
            hiddenObjects.push(obj);
            obj.visible = false;
          }
          return;
        }
        if (!(obj instanceof T.Mesh) || !obj.userData.slot) return;
        const slot: Slot = obj.userData.slot;
        const index = obj.material.userData.appearance;

        // Unmodified window glass: hide thin placeholder pane during path tracing so sky & sun enter cleanly without fireflies.
        if (index === undefined && slot.part === '玻璃') {
          if (obj.visible) {
            hiddenObjects.push(obj);
            obj.visible = false;
          }
          return;
        }

        if (index === undefined) {
          // Calibrate unedited white architectural surfaces to physical matte reflectance (~80% sRGB) for natural GI bounce.
          const mat = obj.material as T.MeshStandardMaterial;
          if (mat.isMeshStandardMaterial) {
            whiteCalibrated.push({ mat, color: mat.color.clone(), roughness: mat.roughness });
            if (slot.part === '天花板') mat.color.setHex(0xeeedea);
            else if (slot.part === '墙面' || slot.part === '柱面') mat.color.setHex(0xe9e7e2);
            else if (slot.part === '地面') mat.color.setHex(0xe2e0db);
            else mat.color.setHex(0xebeae7);
            mat.roughness = Math.max(mat.roughness, 0.86);
          }
          return;
        }

        const custom = typeof index === 'object' ? index : undefined;
        const id = custom?.asset ?? quickAssets[index];
        if (!cache.available(id)) return;
        const cached = objects.get(obj);
        if (!cached) return;

        const swatchActive = usesSwatch(custom);
        if (swatchActive && cached.material.map) {
          swatchOverrides.push({
            mat: cached.material,
            map: cached.material.map,
            color: cached.material.color.clone(),
          });
          cached.material.map = cache.swatchTexture(cached.material.map, cached.material.color);
          cached.material.color.setHex(0xffffff);
        }

        if (slot.part === '地面') floors.set(slot.room, obj.material);
        originals.set(obj, [obj.material, obj.geometry]);
        obj.material = cached.material;
        obj.geometry = cached.geometry;
      });

      for (const tile of tiles.root.children) {
        if (!(tile instanceof T.Mesh)) continue;
        const floor = floors.get(tile.userData.room);
        tile.visible = true;
        const tileMat = tile.material as T.MeshStandardMaterial;
        if (usesSwatch(floor?.userData.appearance) && tileMat.map && floor) {
          swatchOverrides.push({ mat: tileMat, map: tileMat.map, color: tileMat.color.clone() });
          tileMat.map = cache.swatchTexture(tileMat.map, floor.color);
          tileMat.color.setHex(0xffffff);
        }
      }
      scene.add(tiles.root);

      sun.visible = false;
      hemi.visible = false;
      fill.visible = false;
      eye.visible = false;
      const win = configureRoomWindows(room, o, true);
      addedLights = win.addedLights;

      const equirect = cache.equirectEnvironment();
      scene.environment = equirect;
      scene.environmentRotation.set(Math.PI / 2, 0, 0);
      scene.environmentIntensity = win.hasWindow ? 1.45 : 0.45;
      scene.background = equirect;
      scene.backgroundRotation.set(Math.PI / 2, 0, 0);
      scene.backgroundIntensity = 1.95;
      scene.backgroundBlurriness = 0.04;

      // Build BVH & upload materials/lights into GPU path tracer, then start progressive accumulation.
      tracer.start(scene, camera, ptKey, o.exposure * 1.06, samples);
    } finally {
      scene.remove(...addedLights, tiles.root);
      sun.visible = prevSunVisible;
      hemi.visible = prevHemiVisible;
      fill.visible = prevFillVisible;
      eye.visible = prevEyeVisible;
      scene.background = prevBg;
      scene.backgroundRotation.copy(prevBgRot);
      scene.backgroundIntensity = prevBgInt;
      scene.backgroundBlurriness = prevBgBlur;
      scene.environment = prevEnv;
      scene.environmentRotation.copy(prevEnvRot);
      scene.environmentIntensity = prevEnvInt;
      swatchOverrides.forEach(({ mat, map, color }) => {
        mat.map = map;
        mat.color.copy(color);
      });
      whiteCalibrated.forEach(({ mat, color, roughness }) => {
        mat.color.copy(color);
        mat.roughness = roughness;
      });
      originals.forEach(([mat, g], m) => {
        m.material = mat;
        m.geometry = g;
      });
      hiddenObjects.forEach((obj) => (obj.visible = true));
    }
  }

  function draw(camera: T.Camera, l: Lens, layers: readonly ZoneTileLayer[], o: LabOptions, capture?:()=>void) {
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

    renderer.getDrawingBufferSize(size);
    const ptAppearances: unknown[] = [];
    if (optimized && indoor && o.stage === 'D') {
      scene.traverse((m) => {
        if (m instanceof T.Mesh && m.userData.slot && m.material.userData.appearance !== undefined) {
          ptAppearances.push([m.userData.slot.key, m.material.userData.appearance]);
        }
      });
    }
    const ptKey =
      optimized && indoor && o.stage === 'D'
        ? JSON.stringify([l, size.x, size.y, o.light, o.tone, o.exposure, tiles.root.children.length, ptAppearances])
        : '';

    // Keep converged / converging path-traced frame intact on mere mouse-hover redraws.
    if (!capture && ptKey && tracer.isActiveFor(ptKey)) {
      return;
    }
    if(!capture) stopPathTracing();

    const originalSun = sun.intensity;
    const originalVisibility = sun.visible;
    const ambient = hemi.intensity,
      originalHemiSky = hemi.color.clone(),
      originalHemiGround = hemi.groundColor.clone(),
      light = eye.intensity,
      windowLight = fill.intensity,
      shadow = sun.shadow.intensity;
    const prevBg = scene.background;
    const prevBgRot = scene.backgroundRotation.clone();
    const prevBgBlur = scene.backgroundBlurriness;
    const prevBgInt = scene.backgroundIntensity;
    const tiledRooms = new Set(tiles.root.children.map((m) => m.userData.room));
    const floors = new Map<string, T.MeshStandardMaterial>();
    const ceilingMeshes: T.Mesh[] = [];
    const hiddenLines: T.LineSegments[] = [];
    const originals = new Map<T.Mesh, [T.Material, T.BufferGeometry]>();
    const whiteCalibrated: { mat: T.MeshStandardMaterial; color: T.Color; roughness: number }[] = [];
    const room = plan.rooms.find((r) => r.id === l.room);
    let addedLights: T.Object3D[] = [];
    let firstPaneId: string | undefined;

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
        if (index === undefined) {
          if (optimized && slot.part === '玻璃' && !m.userData.authored) {
            originals.set(m, [m.material, m.geometry]);
            m.material = archWindowGlass;
          } else if (optimized && !m.userData.authored && (m.material as T.MeshStandardMaterial).isMeshStandardMaterial) {
            const mat = m.material as T.MeshStandardMaterial;
            whiteCalibrated.push({ mat, color: mat.color.clone(), roughness: mat.roughness });
            if (slot.part === '天花板') mat.color.setHex(0xefeeeb);
            else if (slot.part === '墙面' || slot.part === '柱面') mat.color.setHex(0xebe9e4);
            else if (slot.part === '地面') mat.color.setHex(0xe5e3de);
            mat.roughness = Math.max(mat.roughness, 0.86);
          }
          return;
        }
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
        // Progressive mode gives edited PBR materials full daylight IBL while preserving the clean white shell.
        obj.material.envMap = o.progressive ? (cache.environment() ?? null) : null;
        obj.material.envMapIntensity = o.progressive ? 0.85 : 1;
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

        tile.visible = capture ? l.tiles : !o.progressive || !!floor;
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
        scene.background = indoor ? (cache.equirectEnvironment() ?? prevBg) : prevBg;
        scene.backgroundRotation.set(Math.PI / 2, 0, 0);
        scene.backgroundBlurriness = 0.06;
        scene.backgroundIntensity = 1.25;

        const win = indoor ? configureRoomWindows(room, o, false) : { addedLights: [], hasWindow: false, firstPaneId: undefined };
        addedLights = win.addedLights;
        firstPaneId = win.firstPaneId;

        scene.environmentIntensity = indoor ? (win.hasWindow ? 0.65 : 0.45) : 0.85;
        hemi.color.setHex(0xf4f8ff);
        hemi.groundColor.setHex(0xcbc4ba);
        hemi.intensity = indoor ? (win.hasWindow ? 0.36 : 0.62) : 0.95;
        if (indoor) sun.visible = false;
        eye.intensity = indoor ? (win.hasWindow ? 0 : 28000) : 0;
        fill.intensity = 0;
        sun.shadow.intensity = 0.85;

        if (['暖光', '中性', '冷光'].includes(o.light) && indoor) {
          eye.color.setHex(o.light === '暖光' ? 0xffce9d : o.light === '冷光' ? 0xc8ddff : 0xffffff);
          eye.intensity = 42000;
        }
      } else if (o.progressive && o.stage === 'D') {
        // Upgraded progressive lighting: airy warm architectural bounce, soft shadows, no grey fog or flashlamp glare.
        hemi.color.setHex(0xffffff);
        hemi.groundColor.setHex(0xe8e2d8);
        hemi.intensity = indoor ? 1.58 : 1.75;
        eye.intensity = indoor ? 18000 : 0;
        fill.intensity = indoor ? Math.min(windowLight, 16000) : 0;
        sun.intensity = 1.85;
        sun.shadow.intensity = 0.65;
      }

      if(capture){capture();return}
      renderer.toneMapping =
        o.tone === 'ACES'
          ? T.ACESFilmicToneMapping
          : o.tone === 'Neutral'
            ? T.NeutralToneMapping
            : T.AgXToneMapping;
      renderer.toneMappingExposure = o.progressive ? Math.max(o.exposure, 1.16) : o.exposure * 1.08;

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

      const useComposer = o.stage === 'D' && (!o.progressive || indoor);
      if (useComposer) {
        if (width !== size.x || height !== size.y) {
          width = size.x;
          height = size.y;
          composer.setPixelRatio(1);
          composer.setSize(width, height);
          fx.uniforms.resolution.value.set(1 / width, 1 / height);
        }
        ao.camera = camera;
        ao.blendIntensity = o.progressive ? 0.48 : 0.72;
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
            { name: 'windowPortal0', light: windowLights[0] ?? bounce },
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
          window: firstPaneId,
          sun: daylight.parent ? daylight.intensity : sun.intensity,
          area: windowLights[0]?.parent ? windowLights[0].intensity : 0,
          hemi: hemi.intensity,
          eye: eye.intensity,
          environment: scene.environmentIntensity,
          exposure: renderer.toneMappingExposure,
          reflection: optimized && indoor && o.stage === 'D' && o.reflection && tiledRooms.has(l.room),
          drawCalls: renderer.info.render.calls,
          materials: [
            ...new Set(
              [...originals.keys()]
                .map((mesh) => objects.get(mesh))
                .filter((v): v is NonNullable<typeof v> => !!v)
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
      scene.remove(...addedLights, tiles.root);
      sun.intensity = originalSun;
      sun.visible = originalVisibility;
      ceilingMeshes.forEach((m) => (m.castShadow = false));
      hiddenLines.forEach((m) => (m.visible = true));
      whiteCalibrated.forEach(({ mat, color, roughness }) => {
        mat.color.copy(color);
        mat.roughness = roughness;
      });
      originals.forEach(([mat, g], m) => {
        m.material = mat;
        m.geometry = g;
      });
      hemi.intensity = ambient;
      hemi.color.copy(originalHemiSky);
      hemi.groundColor.copy(originalHemiGround);
      eye.intensity = light;
      eye.color.setHex(0xffffff);
      fill.intensity = windowLight;
      sun.shadow.intensity = shadow;
      scene.background = prevBg;
      scene.backgroundRotation.copy(prevBgRot);
      scene.backgroundBlurriness = prevBgBlur;
      scene.backgroundIntensity = prevBgInt;
      scene.environment = null;
      scene.environmentIntensity = 1;
      scene.environmentRotation.set(0, 0, 0);
      renderer.toneMapping = T.NeutralToneMapping;
      renderer.toneMappingExposure = 1.08;
    }

    // Schedule Layer 2 GPU Monte Carlo path tracing once the user settles in 材质效果 mode.
    if (ptKey && tracer.supported() && camera instanceof T.PerspectiveCamera) {
      ptTimer = setTimeout(() => {
        ptTimer = undefined;
        runPathTrace(camera, l, o, ptKey, 64);
      }, 240);
    }
  }

  return {
    init: cache.init,
    prepare: async (o: LabOptions) => {
      await Promise.all(o.assets.map(cache.ensure));
    },
    draw,
    captureReady: () => tiles?.ready,
    sky: cache.equirectEnvironment,
    stopPathTracing,
    debugSnapshot: () => lastDebugSnapshot,
    dispose() {
      dead = true;
      stopPathTracing();
      tracer.dispose();
      tiles?.dispose();
      objects.forEach((o) => {
        o.geometry.dispose();
        o.material.dispose();
      });
      archWindowGlass.dispose();
      reflector.dispose();
      ao.dispose();
      ao.gtaoMaterial.dispose();
      ao.blendMaterial.dispose();
      cache.dispose();
      daylight.shadow.dispose();
      bounce.dispose();
      ceilingFill.dispose();
      windowLights.forEach((w) => w.dispose());
      pass.dispose();
      output.dispose();
      fx.dispose();
      composer.dispose();
    },
  };
}
