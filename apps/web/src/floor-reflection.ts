import * as T from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';

// A single reflected view per visible floor level, sampled on the installed
// pieces only. It never contributes geometry or identifiers to the scene.
export function floorReflection() {
  const mirror = new Reflector(new T.PlaneGeometry(1, 1), {
    textureWidth: 640,
    textureHeight: 360,
    multisample: 0,
  });
  const texture = mirror.getRenderTarget().texture;
  texture.generateMipmaps = true;
  texture.minFilter = T.LinearMipmapLinearFilter;
  const matrix = (mirror.material as T.ShaderMaterial).uniforms.textureMatrix;

  const patched = new WeakMap<T.Material, { value: number }>();
  let previous = '';
  let previousFloor: T.Group | undefined;
  const drawGroup = new T.Group();
  function draw(
    renderer: T.WebGLRenderer,
    scene: T.Scene,
    camera: T.Camera,
    root: T.Group,
    room: string,
    key: string,
  ) {
    for (const m of root.children) {
      if (m instanceof T.Mesh) {
        const flag = patched.get(m.material);
        if (flag) flag.value = 0;
      }
    }
    const piece = root.children.find((v) => v.userData.room === room);
    if (!piece || !key || !(camera instanceof T.PerspectiveCamera)) return;
    mirror.position.z = piece.position.z;
    mirror.updateMatrixWorld();
    camera.updateMatrixWorld();
    if (previous !== key || previousFloor !== root) {
      // Selection feedback must never be baked into a cached reflected view.
      const highlights = new Map<T.MeshStandardMaterial, T.Color>();
      scene.traverse((m) => {
        if (m instanceof T.Mesh && m.userData.slot && m.material.emissive && !highlights.has(m.material)) {
          highlights.set(m.material, m.material.emissive.clone());
          m.material.emissive.setHex(0);
        }
      });
      root.visible = false;
      try {
        mirror.onBeforeRender(
          renderer,
          scene,
          camera,
          mirror.geometry,
          mirror.material as T.Material,
          drawGroup,
        );
        previous = key;
        previousFloor = root;
      } finally {
        highlights.forEach((color, material) => material.emissive.copy(color));
        root.visible = true;
      }
    }
    for (const m of root.children) {
      if (
        !(m instanceof T.Mesh) ||
        m.userData.room !== room ||
        Math.abs(m.position.z - mirror.position.z) > 0.01
      )
        continue;
      const mat = m.material as T.MeshStandardMaterial;
      const existing = patched.get(mat);
      if (existing) {
        existing.value = 1;
        continue;
      }
      const enabled = { value: 1 };
      const prepareMap = mat.onBeforeCompile;
      const prevKey = mat.customProgramCacheKey.bind(mat);
      mat.onBeforeCompile = (shader, renderer) => {
        prepareMap.call(mat, shader, renderer);
        shader.uniforms.floorMatrix = matrix;
        shader.uniforms.floorView = { value: texture };
        shader.uniforms.floorStrength = enabled;
        shader.vertexShader =
          'uniform mat4 floorMatrix; varying vec4 projectedFloor;\n' +
          shader.vertexShader.replace(
            '#include <project_vertex>',
            '#include <project_vertex>\nprojectedFloor=floorMatrix*vec4(transformed,1.);',
          );
        shader.fragmentShader =
          'uniform sampler2D floorView; uniform float floorStrength; varying vec4 projectedFloor;\n' +
          shader.fragmentShader.replace(
            '#include <opaque_fragment>',
            `
 vec2 screenFloor=projectedFloor.xy/max(projectedFloor.w,.00001);
 float grazing=1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.);
 float specularWeight=(.04+.96*pow(grazing,5.))*pow(1.-roughnessFactor,1.4);
 vec3 localReflection=textureLod(floorView,clamp(screenFloor,0.,1.),roughnessFactor*7.).rgb;
 outgoingLight=mix(outgoingLight,localReflection,floorStrength*specularWeight);
 #include <opaque_fragment>`,
          );
      };
      mat.customProgramCacheKey = () => prevKey() + '|tessora-floor-reflection-v1';
      mat.needsUpdate = true;
      patched.set(mat, enabled);
    }
  }
  return {
    draw,
    dispose() {
      mirror.geometry.dispose();
      mirror.dispose();
    },
  };
}
