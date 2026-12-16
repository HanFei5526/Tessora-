import * as T from 'three';
import type { Lens } from './lens';
import type { Slot } from './finishes';

export type MaterialDebugEvent = {
  at: string;
  kind: string;
  detail: Record<string, unknown>;
};

export function isMaterialDebugEnabled() {
  return typeof location !== 'undefined' && new URLSearchParams(location.search).get('debugMaterial') === '1';
}

export function createDebugTimeline(limit = 80) {
  const events: MaterialDebugEvent[] = [];
  return {
    record(kind: string, detail: Record<string, unknown> = {}) {
      if (!isMaterialDebugEnabled()) return;
      events.push({ at: new Date().toISOString(), kind, detail });
      if (events.length > limit) events.splice(0, events.length - limit);
    },
    snapshot() {
      return events.slice();
    },
  };
}

function summarizeTexture(tex: T.Texture | null | undefined) {
  if (!tex) return null;
  const img = tex.image as { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number } | null;
  return {
    uuid: tex.uuid,
    width: img?.naturalWidth ?? img?.width ?? 0,
    height: img?.naturalHeight ?? img?.height ?? 0,
    colorSpace: tex.colorSpace,
    format: tex.format,
    type: tex.type,
    mapping: tex.mapping,
    wrapS: tex.wrapS,
    wrapT: tex.wrapT,
    minFilter: tex.minFilter,
    magFilter: tex.magFilter,
    generateMipmaps: tex.generateMipmaps,
    flipY: tex.flipY,
    version: tex.version,
  };
}

function auditGeometry(g: T.BufferGeometry) {
  const pos = g.getAttribute('position');
  const norm = g.getAttribute('normal');
  const uv = g.getAttribute('uv');
  const tan = g.getAttribute('tangent');
  let invalidNormals = 0;
  let zeroNormals = 0;
  if (norm) {
    for (let i = 0; i < norm.count; i++) {
      const x = norm.getX(i),
        y = norm.getY(i),
        z = norm.getZ(i);
      const len = Math.hypot(x, y, z);
      if (!Number.isFinite(len)) invalidNormals++;
      else if (len < 1e-6) zeroNormals++;
    }
  }
  let invalidUvs = 0;
  if (uv) {
    for (let i = 0; i < uv.count; i++) {
      if (!Number.isFinite(uv.getX(i)) || !Number.isFinite(uv.getY(i))) invalidUvs++;
    }
  }
  return {
    vertexCount: pos?.count ?? 0,
    indexed: !!g.index,
    hasPosition: !!pos,
    hasNormal: !!norm,
    hasUv: !!uv,
    hasTangent: !!tan,
    invalidNormals,
    zeroNormals,
    invalidUvs,
  };
}

export function captureRenderDiagnostics(params: {
  renderer: T.WebGLRenderer;
  scene: T.Scene;
  lens: Lens;
  options: { stage: string; progressive: boolean };
  originals: Map<T.Mesh, [T.Material, T.BufferGeometry]>;
  objects: Map<T.Mesh, { id: string; material: T.MeshStandardMaterial; geometry: T.BufferGeometry }>;
  lights: { name: string; light: T.Light }[];
  events: MaterialDebugEvent[];
}) {
  const { renderer, scene, lens, options, originals, objects, lights, events } = params;
  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const glError = gl.getError();
  const meshes = [...originals.entries()].map(([mesh, [origMat]]) => {
    const active = objects.get(mesh);
    const mat = (mesh.material as T.MeshPhysicalMaterial) ?? active?.material;
    const slot = mesh.userData.slot as Slot | undefined;
    return {
      key: active?.id ?? null,
      meshName: mesh.name,
      slot,
      binding: origMat.userData.appearance ?? null,
      material: mat
        ? {
            type: mat.type,
            colorLinear: [mat.color.r, mat.color.g, mat.color.b],
            colorHex: '#' + mat.color.getHexString(),
            metalness: mat.metalness,
            roughness: mat.roughness,
            flatShading: mat.flatShading,
            side: mat.side,
            vertexColors: mat.vertexColors,
            normalScale: mat.normalScale ? [mat.normalScale.x, mat.normalScale.y] : null,
            transmission: 'transmission' in mat ? mat.transmission : 0,
            ior: 'ior' in mat ? mat.ior : null,
            sheen: 'sheen' in mat ? mat.sheen : 0,
            envMapIntensity: mat.envMapIntensity,
            envMap: summarizeTexture(mat.envMap),
            map: summarizeTexture(mat.map),
            normalMap: summarizeTexture(mat.normalMap),
            roughnessMap: summarizeTexture(mat.roughnessMap),
            aoMap: summarizeTexture(mat.aoMap),
            metalnessMap: summarizeTexture(mat.metalnessMap),
            defines: mat.defines ?? null,
            version: mat.version,
          }
        : null,
      geometry: auditGeometry(mesh.geometry),
    };
  });

  type ProgramWithDiagnostics = {
    name?: string;
    usedTimes?: number;
    diagnostics?: {
      runnable?: boolean;
      programLog?: string;
      vertexShader?: { log?: string };
      fragmentShader?: { log?: string };
    };
  };
  const programs = ((renderer.info.programs ?? []) as unknown as ProgramWithDiagnostics[]).map((p) => ({
    name: p.name ?? '',
    usedTimes: p.usedTimes ?? 0,
    diagnostics: p.diagnostics
      ? {
          runnable: !!p.diagnostics.runnable,
          programLog: p.diagnostics.programLog ?? '',
          vertexLog: p.diagnostics.vertexShader?.log ?? '',
          fragmentLog: p.diagnostics.fragmentShader?.log ?? '',
        }
      : null,
  }));

  return {
    capturedAt: new Date().toISOString(),
    browser: {
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      devicePixelRatio: typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1,
    },
    webgl: {
      vendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
      renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      version: gl.getParameter(gl.VERSION),
      shadingLanguageVersion: gl.getParameter(gl.SHADING_LANGUAGE_VERSION),
      contextLost: gl.isContextLost(),
      glError,
      maxTextureSize: renderer.capabilities.maxTextureSize,
      maxAnisotropy: renderer.capabilities.getMaxAnisotropy(),
      extensions: gl.getSupportedExtensions() ?? [],
    },
    render: {
      stage: options.stage,
      progressive: options.progressive,
      exposure: renderer.toneMappingExposure,
      toneMapping: renderer.toneMapping,
      outputColorSpace: renderer.outputColorSpace,
      lens,
      environment: summarizeTexture(scene.environment),
      environmentIntensity: scene.environmentIntensity,
      drawCalls: renderer.info.render.calls,
      frames: renderer.info.render.frame,
      memory: { ...renderer.info.memory },
    },
    lights: lights.map(({ name, light }) => ({
      name,
      type: light.type,
      inScene: !!light.parent,
      visible: light.visible,
      intensity: light.intensity,
      castShadow: light.castShadow,
      hasShadowMap: !!(light as T.DirectionalLight).shadow?.map,
    })),
    meshes,
    shaders: programs.filter((p) => p.diagnostics && (!p.diagnostics.runnable || p.diagnostics.programLog)),
    shaderCount: programs.length,
    events,
  };
}
