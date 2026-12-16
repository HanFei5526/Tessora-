import { quickAssets } from './material-catalog';
import * as T from 'three';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import type { FloorPlan } from '@tessora/contracts';
import { axis, inside, type Details } from './building';
import { resources, mapped, defaultAsset } from './lab-assets';
import { installed } from './lab-tiles';
import type { ZoneTileLayer } from './plan-preview';
import type { Lens } from './lens';
import type { Slot } from './finishes';
export type LabOptions = {
  assets: string[];
  stage: string;
  tone: string;
  light: string;
  sample: string;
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
  const cache = resources(renderer),
    objects = new Map<T.Mesh, { id: string; material: T.MeshStandardMaterial; geometry: T.BufferGeometry }>();
  let dead = false,
    tiles: ReturnType<typeof installed> | undefined,
    last: readonly ZoneTileLayer[] = [];
  const area = new T.RectAreaLight();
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
  const studio = new T.Scene(),
    view = new T.OrthographicCamera(-1, 1, 1, -1, 1, 5000);
  view.position.z = 2000;
  studio.background = new T.Color(0xeeeeee);
  const key = new T.DirectionalLight(0xffffff, 1.6);
  key.position.set(-1, 2, 3);
  const sphere = new T.Mesh(new T.SphereGeometry(290, 96, 64), new T.MeshStandardMaterial());
  const panel = new T.Mesh(new T.PlaneGeometry(580, 580), sphere.material);
  sphere.position.x = 350;
  panel.position.x = -350;
  studio.add(key, new T.HemisphereLight(0xffffff, 0xffffff, 0.9), sphere, panel);
  studio.environmentIntensity = 0.38;
  let sample = '';
  const size = new T.Vector2();
  let width = 0,
    height = 0;
  function draw(camera: T.Camera, l: Lens, layers: readonly ZoneTileLayer[], o: LabOptions) {
    if (o.sample) {
      if (o.sample !== sample) {
        sample = o.sample;
        panel.material.dispose();
        sphere.material = panel.material = cache.create(sample);
      }
      studio.environment = cache.environment();
      const ratio = renderer.domElement.width / renderer.domElement.height;
      view.top = Math.max(405, 730 / ratio);
      view.bottom = -view.top;
      view.right = view.top * ratio;
      view.left = -view.right;
      view.updateProjectionMatrix();
      renderer.render(studio, view);
      return;
    }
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
    const optimized = o.stage !== 'B' && o.stage !== 'P',
      indoor = l.mode === '室内';
    const ambient = hemi.intensity,
      light = eye.intensity,
      windowLight = fill.intensity,
      shadow = sun.shadow.intensity;
    const floors = new Map<string, T.MeshStandardMaterial>();
    const originals = new Map<T.Mesh, [T.Material, T.BufferGeometry]>();
    const room = plan.rooms.find((r) => r.id === l.room);
    const pane = plan.windows?.find((w) => room?.wallBoundary?.wallIds.includes(w.wallId));
    const wall = plan.walls.find((w) => w.id === pane?.wallId);
    scene.updateMatrixWorld();
    try {
      scene.traverse((m) => {
        if (!(m instanceof T.Mesh) || !m.userData.slot) return;
        const slot: Slot = m.userData.slot;
        const index = m.material.userData.appearance;
        const custom = typeof index === 'object' ? index : undefined;
        if (o.stage === 'P' && typeof index !== 'object') return;
        const id = custom?.asset ?? quickAssets[index] ?? defaultAsset(slot);
        if (!cache.available(id)) return;
        const key = custom ? JSON.stringify([id, custom.scale, custom.rotation, custom.offset]) : id;
        const previous = objects.get(m);
        if (previous?.id !== key) {
          previous?.material.dispose();
          previous?.geometry.dispose();
          const material = cache.create(id);
          material.userData.originalColor = material.color.getHex();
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
        }
        const obj = objects.get(m)!;
        obj.material.envMap = o.stage === 'P' ? cache.environment() : null;
        obj.material.envMapIntensity = o.stage === 'P' ? 0.36 : 1;
        if (index !== undefined) obj.material.color.copy(m.material.color);
        else obj.material.color.set(obj.material.userData.originalColor);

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
        tile.visible = o.stage !== 'P' || !!floor;
        tile.material.color.setHex(tile.material.map ? 0xffffff : 0xe1ddd5);
        tile.material.emissive.setHex(0);
        if (floor) {
          tile.material.emissive.copy(floor.emissive);
          if (floor.userData.appearance !== undefined) tile.material.color.copy(floor.color);
        }
      }
      if (o.stage !== 'P' || floors.size) scene.add(tiles.root);
      if (optimized) {
        scene.environment = cache.environment();
        scene.environmentRotation.x = Math.PI / 2;

        scene.environmentIntensity = indoor ? (pane ? 0.31 : 0.14) : 0.55;
        hemi.intensity = indoor ? 0.83 : 1.35;
        eye.intensity = indoor ? 30000 : 0;
        fill.intensity = 0;
        sun.shadow.intensity = 0.85;
        if (indoor && room && pane && wall) {
          const { point } = axis(wall),
            [a, b] = pane.spanMm,
            t = (a + b) / 2;
          const dist = wall.thickness / 2 + 12;
          const sign = inside(point(t, dist), room.boundary) ? 1 : -1;
          const [x, y] = point(t, sign * dist),
            [u, v] = point(t, sign * (dist + 500));
          area.width = b - a;
          area.height = pane.heightMm;
          area.position.set(x, y, pane.sillMm + pane.heightMm * 0.5);
          area.up.set(0, 0, 1);
          area.lookAt(u, v, area.position.z);
          area.intensity = o.light === '明亮日间' ? 6.2 : o.light === '柔和日光' ? 3.8 : 1.2;
          scene.add(area);
        }
        if (['暖光', '中性', '冷光'].includes(o.light) && indoor) {
          eye.color.setHex(o.light === '暖光' ? 0xffce9d : o.light === '冷光' ? 0xc8ddff : 0xffffff);
          eye.intensity = 82000;
        }
      }
      renderer.toneMapping = o.tone === 'ACES' ? T.ACESFilmicToneMapping : T.NeutralToneMapping;
      renderer.toneMappingExposure = o.exposure;
      if (o.stage === 'D') {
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
      } else renderer.render(scene, camera);
      renderer.domElement.dataset.tiles = String(tiles.root.children.length);
    } finally {
      scene.remove(area, tiles.root);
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
      const ids = new Set(o.sample ? [o.sample] : o.assets);
      if (!o.sample && o.stage !== 'P')
        scene.traverse((m) => {
          if (m.userData.slot) ids.add(defaultAsset(m.userData.slot));
        });
      await Promise.all([...ids].map(cache.ensure));
    },
    draw,
    dispose() {
      dead = true;
      panel.material.dispose();
      sphere.geometry.dispose();
      panel.geometry.dispose();
      tiles?.dispose();
      objects.forEach((o) => {
        o.geometry.dispose();
        o.material.dispose();
      });
      ao.dispose();
      ao.gtaoMaterial.dispose();
      ao.blendMaterial.dispose();
      cache.dispose();
      area.dispose();
      pass.dispose();
      output.dispose();
      fx.dispose();
      composer.dispose();
    },
  };
}
