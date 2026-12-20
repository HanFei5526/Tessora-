import {snapshot} from './tre-export'
import { editor, tag, expandInstances } from './finishes';
import { catalog, authoredFurniture } from './catalog';
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { FloorPlan } from '@tessora/contracts';
import type { GeometryAdapter } from '@tessora/geometry-adapter';
import { axis, bounds, inside, level, type Details } from './building';
import { joints, release, shell } from './shell';
import type { ZoneTileLayer } from './plan-preview';
import { dimensions, type Lens, type Item } from './lens';

export function viewport(
  canvas: HTMLCanvasElement,
  p: FloorPlan,
  d: Details,
  geo: GeometryAdapter,
  layers: readonly ZoneTileLayer[],
  error: (s: string) => void,
  onPathTrace?: (status: import('./render-lab').PathTraceStatus) => void,
) {
  const start = performance.now();
  const { group, ceiling, caps } = shell(p, d, geo);
  let lines = joints(layers, p, d),
    current = layers;
  const scene = new T.Scene(),
    renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      preserveDrawingBuffer: true,
    });
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.NeutralToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.localClippingEnabled = true;
  const plane = new T.Plane(new T.Vector3(0, 0, -1), 1050);
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  scene.background = new T.Color(0xffffff);
  const b = bounds(p.rooms.flatMap((r) => r.boundary.outer)),
    cx = b.x + b.w / 2,
    cy = b.y + b.h / 2,
    size = Math.max(3400, b.w, b.h);
  const sun = new T.DirectionalLight(0xfffefa, 1.48);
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
  sun.shadow.radius = 5;
  sun.shadow.intensity = 0.68;
  const ambient = new T.HemisphereLight(0xffffff, 0xe2e4e7, 1.65);
  ambient.position.set(0, 0, 1);
  const windowFill = new T.PointLight(0xfffcf8, 0, 0, 1.35);
  scene.add(windowFill);
  const light = new T.PointLight(0xffffff, 0, 0, 1.5);
  scene.add(group, lines, sun, sun.target, ambient, light);
  // r184 caches transmission targets by camera.id. Keep two identities for this viewport.
  const orthoCamera = new T.OrthographicCamera(),
    perspectiveCamera = new T.PerspectiveCamera();
  let camera: T.Camera,
    lens: Lens,
    dead = false;
  let pipeline: ReturnType<typeof import('./render-lab').lab> | undefined;
  let options: import('./render-lab').LabOptions | undefined;
  let version = 0;
  let initializing: Promise<void> | undefined;
  async function initialize() {
    const { lab } = await import('./render-lab');
    if (dead) return;
    const next = lab(renderer, scene, p, d, sun, ambient, windowFill, light, render, error, onPathTrace);
    try {
      await next.init();
      if (dead) next.dispose();
      else pipeline = next;
    } catch (e) {
      next.dispose();
      throw e;
    }
  }
  async function configure(o: import('./render-lab').LabOptions, prepareOnly = false) {
    const token = ++version;
    // Rapid selections share a single HDR load and PMREM allocation.
    if (!pipeline && o.stage !== 'A') {
      initializing ??= initialize().finally(() => {
        initializing = undefined;
      });
      await initializing;
      if (dead || token !== version) return false;
    }
    if (pipeline && o.stage !== 'A') await pipeline.prepare(o);
    if (dead || token !== version) return false;
    if (renderer.getContext().isContextLost()) throw Error('渲染上下文已中断');
    // Pending edits prepare textures without drawing an intermediate frame.
    if (prepareOnly) return true;
    options = o;
    const pixelRatio = Math.min(devicePixelRatio, o.stage === 'A' ? 2 : o.quality);
    if (renderer.getPixelRatio() !== pixelRatio) renderer.setPixelRatio(pixelRatio);
    if (lens) update(lens);
    return true;
  }
  const render = () => {
    if (camera && !dead) {
      const t = performance.now();
      if (pipeline && options && options.stage !== 'A') {
        try {
          pipeline.draw(camera, lens, current, options);
        } catch (e) {
          error(String(e));
          options = undefined;
          pipeline.stopPathTracing();
          renderer.render(scene, camera);
        }
      } else {
        pipeline?.stopPathTracing();
        renderer.render(scene, camera);
      }
      if (options?.stage === 'A') delete canvas.dataset.audit;
      if (options) {
        canvas.dataset.lens = JSON.stringify(lens);
      }
      canvas.dataset.ms = String(performance.now() - t);
      canvas.dataset.stage = options?.stage ?? 'A';
      canvas.dataset.frames = String(renderer.info.render.frame);
      canvas.dataset.memory = JSON.stringify(renderer.info.memory);
    }
  };
  canvas.dataset.build = String(performance.now() - start);
  function update(l: Lens, width?: number, heightPx?: number) {
    lens = l;
    const w = width ?? canvas.clientWidth,
      h = heightPx ?? canvas.clientHeight;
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
    if (ortho) {
      Object.assign(orthoCamera, {
        left: (-span * ratio) / 2,
        right: (span * ratio) / 2,
        top: span / 2,
        bottom: -span / 2,
        near: 1,
        far: size * 12,
      });
      orthoCamera.updateProjectionMatrix();
      camera = orthoCamera;
    } else {
      Object.assign(perspectiveCamera, { fov: l.fov, aspect: ratio, near: l.near ?? 12, far: size * 12 });
      perspectiveCamera.clearViewOffset();
      perspectiveCamera.updateProjectionMatrix();
      camera = perspectiveCamera;
    }
    camera.up.set(0, 0, 1);
    if (indoor) {
      if (camera instanceof T.PerspectiveCamera && l.shift) camera.setViewOffset(w, h, 0, -h * l.shift, w, h);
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
    const pane = p.windows?.find((o) => r.wallBoundary?.wallIds.includes(o.wallId));
    const host = p.walls.find((w) => w.id === pane?.wallId);
    windowFill.intensity = 0;
    if (indoor && pane && host) {
      const [x, y] = axis(host).point((pane.spanMm[0] + pane.spanMm[1]) / 2, 0);
      windowFill.position.set(x, y, base + pane.sillMm + pane.heightMm * 0.65);
      windowFill.intensity = 12500;
    }
    light.position.set(l.x, l.y, base + Math.min(height - 150, l.height + 500));
    light.intensity = indoor ? 74000 : 0;
    ambient.intensity = indoor ? (pane ? 2.12 : 2.24) : 2.14;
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
  const finish = editor(scene, canvas, () => camera, render);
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
          catalog.find((a) => a.id === i.asset)?.url ?? '/studio/' + i.asset + '.glb',
          (g) => {
            if (dead || !holder.parent) {
              release(g.scene);
              return;
            }
            g.scene.rotation.x = Math.PI / 2;
            expandInstances(g.scene);
            const normalized = new Set<T.BufferGeometry>();
            g.scene.traverse((m) => {
              if (m instanceof T.Mesh) {
                if (!m.geometry.getAttribute('normal') && !normalized.has(m.geometry)) {
                  m.geometry.computeVertexNormals();
                  normalized.add(m.geometry);
                }
                const idx = g.parser.associations.get(m.material)?.materials;
                if (idx !== undefined)
                  tag(
                    m,
                    m.userData.instanceKey ? JSON.stringify([i.id, m.userData.instanceKey]) : i.id,
                    room?.id ?? '',
                    catalog.find((a) => a.id === i.asset)?.name ?? i.asset,
                    (
                      {
                        frame: '框架',
                        trim: '装饰',
                        upholstery: '主体',
                        cushion: '软垫',
                      } as Record<string, string>
                    )[m.material.name] ??
                      (
                        {
                          trim: '饰边',
                          cushion: '软垫',
                          accent: '装饰',
                          artwork: '画面',
                          artwork_dark: '深色画面',
                          bed_frame: '床架',
                          blade: '刀身',
                          case: '柜体',
                          dark: '深色部件',
                          duvet: '被褥',
                          front_0_red: '红色柜门一',
                          front_0_white: '白色柜门一',
                          front_1_red: '红色柜门二',
                          front_1_white: '白色柜门二',
                          handle: '手柄',
                          handles: '把手',
                          head: '灯头',
                          headboard: '床头',
                          mount: '安装件',
                          panel: '面板',
                          rail: '横杆',
                          rug: '毯面',
                          screen: '屏幕',
                          shelf: '层板',
                          shelves: '层板',
                          stand: '支架',
                          stem: '立杆',
                          tines: '叉齿',
                          track: '轨道',
                          base: '底座',
                          seat: '坐垫',
                          back: '靠背',
                          arms: '扶手',
                          frame: '框架',
                          armrest: '扶手',
                          top: '桌面',
                          legs: '支脚',
                          fabric: '织物',
                          glass: '玻璃',
                          shade: '灯罩',
                          emitter: '发光部件',
                          body: '主体',
                          pillow: '枕头',
                          mattress: '床垫',
                          blanket: '搭毯',
                          curtain: '床幔',
                          wood: '木饰件',
                          cane: '藤编',
                        } as Record<string, string>
                      )[m.material.name.split('__').at(-1)!] ??
                      '区域 ' + idx,
                    i.asset + ':' + idx,
                  );
                m.userData.original = m.material;
                m.userData.authored = authoredFurniture.has(i.asset);
                m.material = m.userData.authored ? m.material.clone() : new T.MeshStandardMaterial({
                  color:
                    m.material.name === 'trim' ? 0xd7d9dc : m.material.name === 'frame' ? 0xeeeeef : 0xfcfcfc,
                  side: m.material.side,
                });
                m.castShadow = m.receiveShadow = true;
              }
            });
            finish.scan(g.scene);
            holder.add(g.scene);
            const { w, d } = dimensions({ ...i, scale: 1, factors: undefined });
            const shade = new T.Mesh(
              new T.PlaneGeometry(w * 0.00135, d * 0.00135),
              new T.ShaderMaterial({
                transparent: true,
                depthWrite: false,
                vertexShader:
                  'varying vec2 pos;void main(){pos=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
                fragmentShader:
                  'varying vec2 pos;void main(){float k=length(max(abs(pos)-vec2(.42),vec2(0.)));gl_FragColor=vec4(.15,.16,.17,.17*(1.-smoothstep(.0,.58,k)));}',
              }),
            );
            shade.position.z = 0.002;
            shade.userData.helper = true;
            holder.add(shade);
            holder.traverse((m) => {
              if (m instanceof T.Mesh) m.material.emissive?.setHex(holder.userData.selected ? 0x102433 : 0);
            });
            canvas.dataset.load = String(performance.now() - t);
            render();
          },
          undefined,
          () => {
            if (!dead && holder.parent) {
              holder.userData.loadFailure = i.asset; holder.add(new T.Group());
              error('家具加载失败 ' + i.asset);
            }
          },
        );
      }
      const room = p.rooms.find((r) => inside([i.x, i.y], r.boundary));
      node.position.set(i.x, i.y, (room ? level(room, d).base : 0) + (i.elevation ?? 0));
      node.rotation.z = (i.angle * Math.PI) / 180;
      const [x, y, z] = i.factors ?? [1, 1, 1];
      node.scale.set(x, y, z).multiplyScalar(1000 * i.scale);
      node.userData.instance = {id:i.id,asset:i.asset}; node.userData.selected = selected.includes(i.id);
      node.traverse((m) => {
        if (m instanceof T.Mesh) m.material.emissive?.setHex(selected.includes(i.id) ? 0x102433 : 0);
      });
    }
    render();
  }
  function thumbnail(l: Lens) {
    const previous = lens;
    update(l, 320, 180);
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 180;
    c.getContext('2d')!.drawImage(canvas, 0, 0, 320, 180);
    update(previous);
    return c.toDataURL('image/jpeg', 0.85);
  }
  function tileUpdate(next: readonly ZoneTileLayer[]) {
    if (
      next.length === current.length &&
      next.every(
        (v, i) =>
          v.tiles === current[i].tiles &&
          v.assignments === current[i].assignments &&
          v.tile === current[i].tile &&
          v.materialEstimate === current[i].materialEstimate &&
          v.surfaces === current[i].surfaces,
      )
    )
      return;
    scene.remove(lines);
    release(lines);
    current = next;
    lines = joints(next, p, d);
    scene.add(lines);
    lines.visible = lens.tiles;
    render();
  }
  return {
    async capture() {
      if([...nodes.values()].some(n=>!n.children.length)||!camera)throw Error('场景资源尚未就绪')
      const before=version
      const layer=current
      const white=!pipeline||!options||options.stage==='A'
      if(white&&lens.tiles&&layer.length){
        const {installed}=await import('./lab-tiles')
        const extra=installed(layer,p,d)
        try{
          await extra.ready
          if(dead||before!==version||layer!==current)throw Error('场景已变化，请重试')
          scene.add(extra.root)
          return {...snapshot(scene,camera),tiles:layer.map(v=>({zoneId:v.zoneId,spec:v.tile})),lens}
        }finally{scene.remove(extra.root);extra.dispose()}
      }
      await pipeline?.captureReady()
      if(dead||before!==version||layer!==current)throw Error('场景已变化，请重试')
      let data:ReturnType<typeof snapshot>|undefined
      if(pipeline&&options&&options.stage!=='A') pipeline.draw(camera,lens,current,options,()=>{data=snapshot(scene,camera)})
      const env=pipeline?.sky()
      const sky=env?.image.data
      return {...(data??snapshot(scene,camera)),sky,tiles:current.map(v=>({zoneId:v.zoneId,spec:v.tile})),lens}
    },
    configure,
    finish,
    update,
    sync,
    thumbnail,
    ready: () => [...nodes.values()].every((n) => n.children.length > 0),
    tileUpdate,
    debugSnapshot: () => pipeline?.debugSnapshot() ?? null,
    dispose() {
      dead = true;
      pipeline?.dispose();
      observer.disconnect();
      finish.releaseBases();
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
