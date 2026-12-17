import * as T from 'three';

export type SkyPreset = '明亮日间' | '柔和日光' | '暖光' | '中性' | '冷光';

export type ArchEnvironment = {
  equirect: T.DataTexture;
  pmrem: T.WebGLRenderTarget;
  dispose: () => void;
};

/**
 * Generates a physically-motivated HDR equirectangular daylight sky (Y-up, mapped to
 * Z-up via rotation.x = PI/2) plus its PMREM counterpart for real-time IBL.
 * Provides natural zenith-to-horizon scattering, a soft solar glow lobe, and a warm
 * architectural ground bounce so metallic/glossy surfaces and windows look authentic.
 */
export function createArchEnvironment(
  renderer: T.WebGLRenderer,
  sunDirection = new T.Vector3(0.55, 0.52, -0.65).normalize(),
): ArchEnvironment {
  const width = 512;
  const height = 256;
  const data = new Float32Array(width * height * 4);

  const zenith = new T.Color(0.52, 0.74, 1.05);
  const horizon = new T.Color(1.32, 1.28, 1.22);
  const warmHaze = new T.Color(1.65, 1.46, 1.24);
  const groundNear = new T.Color(0.76, 0.72, 0.66);
  const groundNadir = new T.Color(0.48, 0.45, 0.41);
  const sunTint = new T.Color(1.0, 0.93, 0.82);
  const dir = new T.Vector3();
  const c = new T.Color();

  for (let y = 0; y < height; y++) {
    // v=0 is bottom (-Y nadir), v=1 is top (+Y zenith)
    const v = (y + 0.5) / height;
    const phi = (1 - v) * Math.PI; // 0 at +Y zenith, PI at -Y nadir
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);

    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const theta = u * Math.PI * 2;
      dir.set(sinPhi * Math.sin(theta), cosPhi, sinPhi * Math.cos(theta));

      if (cosPhi >= 0) {
        const elev = Math.pow(cosPhi, 0.52);
        c.copy(horizon).lerp(zenith, elev);
        // Subtle horizon atmospheric glow
        const hGlow = Math.pow(1 - cosPhi, 5.0);
        c.lerp(warmHaze, hGlow * 0.45);
        // Solar circumsolar halo + compact bright solar disk (clamped to avoid fireflies)
        const sunDot = Math.max(0, dir.dot(sunDirection));
        const halo = Math.pow(sunDot, 10) * 1.45 + Math.pow(sunDot, 120) * 6.5;
        c.r += sunTint.r * halo;
        c.g += sunTint.g * halo;
        c.b += sunTint.b * halo;
        // Overall daylight radiance multiplier for natural interior bounce
        c.multiplyScalar(1.35);
      } else {
        const down = Math.pow(-cosPhi, 0.65);
        c.copy(groundNear).lerp(groundNadir, down);
      }

      const idx = (y * width + x) * 4;
      data[idx] = c.r;
      data[idx + 1] = c.g;
      data[idx + 2] = c.b;
      data[idx + 3] = 1.0;
    }
  }

  const equirect = new T.DataTexture(data, width, height, T.RGBAFormat, T.FloatType);
  equirect.mapping = T.EquirectangularReflectionMapping;
  equirect.colorSpace = T.LinearSRGBColorSpace;
  equirect.magFilter = T.LinearFilter;
  equirect.minFilter = T.LinearFilter;
  equirect.generateMipmaps = false;
  equirect.needsUpdate = true;

  const pmremGen = new T.PMREMGenerator(renderer);
  let pmrem: T.WebGLRenderTarget;
  try {
    pmrem = pmremGen.fromEquirectangular(equirect);
  } finally {
    pmremGen.dispose();
  }

  return {
    equirect,
    pmrem,
    dispose() {
      pmrem.dispose();
      equirect.dispose();
    },
  };
}
