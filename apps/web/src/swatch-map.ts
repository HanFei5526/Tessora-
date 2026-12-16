import type { MeshStandardMaterial } from 'three';

// The coarsest mip is the average linear albedo. Retain local luminance
// variation about that reference, without carrying over any source hue.
const mapFragment = `
#if defined(USE_MAP) && defined(TESSORA_SWATCH)
  vec4 texel = texture2D(map, vMapUv);
  vec3 average = textureLod(map, vec2(0.5), 16.0).rgb;
  const vec3 weights = vec3(0.2126, 0.7152, 0.0722);
  float reference = dot(average, weights);
  float detail = dot(texel.rgb - average, weights) / max(reference, 0.004);
  diffuseColor.rgb *= 1.0 + clamp(detail, -0.85, 1.0);
  diffuseColor.a *= texel.a;
#else
  #include <map_fragment>
#endif`;

const prepared = new WeakSet<MeshStandardMaterial>();
export function setSwatchMode(material: MeshStandardMaterial, enabled: boolean) {
  if (!prepared.has(material)) {
    const prevCompile = material.onBeforeCompile;
    const prevKey = material.customProgramCacheKey.bind(material);
    material.onBeforeCompile = (shader, renderer) => {
      prevCompile.call(material, shader, renderer);
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', mapFragment);
    };
    material.customProgramCacheKey = () => prevKey() + '|tessora-swatch-v1';
    prepared.add(material);
    material.needsUpdate = true;
  }
  material.defines ??= {};
  if (enabled === !!material.defines.TESSORA_SWATCH) return;
  if (enabled) material.defines.TESSORA_SWATCH = 1;
  else delete material.defines.TESSORA_SWATCH;
  material.needsUpdate = true;
}
