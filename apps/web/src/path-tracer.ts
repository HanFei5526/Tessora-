import * as T from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { DenoiseMaterial, WebGLPathTracer } from 'three-gpu-pathtracer';

declare module 'three-gpu-pathtracer' {
  interface WebGLPathTracer { readonly isCompiling: boolean }
}

export type PathTraceStatus = {
  supported: boolean;
  active: boolean;
  compiling?: boolean;
  converged: boolean;
  samples: number;
  target: number;
};

export function createArchPathTracer(
  renderer: T.WebGLRenderer,
  onStatus?: (status: PathTraceStatus) => void,
) {
  const gl = renderer.getContext();
  const supported =
    typeof WebGL2RenderingContext !== 'undefined' &&
    gl instanceof WebGL2RenderingContext &&
    !!gl.getExtension('EXT_color_buffer_float');

  let tracer: WebGLPathTracer | undefined;
  let denoiseMat: DenoiseMaterial | undefined;
  let denoiseQuad: FullScreenQuad | undefined;
  let failed = !supported;
  let disposed = false;
  let rafId = 0;
  let activeKey = '';
  let targetSamples = 64;
  let currentExposure = 1.02;
  let currentSamples = 0;
  let running = false;

  function emit() {
    onStatus?.({
      supported: !failed,
      active: running,
      compiling: !!tracer?.isCompiling,
      converged: !failed && currentSamples >= targetSamples && activeKey !== '',
      samples: currentSamples,
      target: targetSamples,
    });
  }

  function ensureInitialized() {
    if (failed || disposed) return false;
    if (tracer) return true;
    try {
      tracer = new WebGLPathTracer(renderer);
      tracer.bounces = 5;
      tracer.transmissiveBounces = 4;
      tracer.multipleImportanceSampling = true;
      tracer.filterGlossyFactor = 0.5;
      tracer.renderDelay = 0;
      tracer.minSamples = 2;
      tracer.fadeDuration = 0;
      tracer.dynamicLowRes = false;
      tracer.rasterizeScene = false;
      tracer.synchronizeRenderSize = true;
      tracer.textureSize.set(512, 512);
      tracer.tiles.set(1, 1);

      denoiseMat = new DenoiseMaterial({
        sigma: 3.0,
        kSigma: 1.0,
        threshold: 0.045,
      });
      denoiseQuad = new FullScreenQuad(denoiseMat);

      tracer.renderToCanvasCallback = (target, r) => {
        if (!denoiseMat || !denoiseQuad) return;
        const s = tracer?.samples ?? 1;
        const progress = Math.min(1, s / Math.max(1, targetSamples));
        // Stronger noise filtering at low samples, tightening for crisp textures as samples converge.
        denoiseMat.uniforms.sigma.value = 3.2 - 1.7 * progress;
        denoiseMat.uniforms.threshold.value = 0.052 - 0.032 * progress;
        denoiseMat.uniforms.map.value = target.texture;
        denoiseMat.uniforms.opacity.value = 1;

        const prevAutoClear = r.autoClear;
        const prevTone = r.toneMapping;
        const prevExp = r.toneMappingExposure;
        r.autoClear = false;
        r.toneMapping = T.AgXToneMapping;
        r.toneMappingExposure = currentExposure;
        r.setRenderTarget(null);
        denoiseQuad.render(r);
        r.autoClear = prevAutoClear;
        r.toneMapping = prevTone;
        r.toneMappingExposure = prevExp;
      };
      return true;
    } catch {
      failed = true;
      emit();
      return false;
    }
  }

  function stop(clearKey = true) {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    running = false;
    if (clearKey) {
      activeKey = '';
      currentSamples = 0;
    }
    emit();
  }

  function step() {
    if (disposed || failed || !running || !tracer) return;
    if (gl.isContextLost()) {
      stop(true);
      return;
    }
    try {
      const size = renderer.getDrawingBufferSize(new T.Vector2());
      const maxDim = Math.max(size.x, size.y, 1);
      // Cap internal path-trace resolution around 1280px longest edge for crisp ~20 samples/s on mid-range GPUs.
      tracer.renderScale = Math.min(1, 1280 / maxDim);

      const prevTone = renderer.toneMapping;
      const prevExp = renderer.toneMappingExposure;
      const prevSamples = currentSamples;
      const prevCompiling = !!tracer.isCompiling;
      renderer.toneMapping = T.AgXToneMapping;
      renderer.toneMappingExposure = currentExposure;
      tracer.renderSample();
      renderer.toneMapping = prevTone;
      renderer.toneMappingExposure = prevExp;

      currentSamples = Math.floor(tracer.samples);
      if (currentSamples >= targetSamples) {
        running = false;
        rafId = 0;
        emit();
        return;
      }
      if (
        prevCompiling !== !!tracer.isCompiling ||
        (currentSamples !== prevSamples && (currentSamples <= 4 || currentSamples % 4 === 0))
      )
        emit();
      rafId = requestAnimationFrame(step);
    } catch (e) {
      console.error('[Tessora PathTracer step error]', e);
      failed = true;
      stop(true);
    }
  }

  function start(scene: T.Scene, camera: T.Camera, key: string, exposure = 1.02, samples = 64) {
    if (disposed || failed) return false;
    if (!ensureInitialized() || !tracer) return false;
    stop(false);
    targetSamples = samples;
    currentExposure = exposure;
    try {
      tracer.setScene(scene, camera);
      activeKey = key;
      currentSamples = 0;
      running = true;
      emit();
      rafId = requestAnimationFrame(step);
      return true;
    } catch (e) {
      console.error('[Tessora PathTracer start error]', e);
      failed = true;
      stop(true);
      return false;
    }
  }

  return {
    supported: () => !failed,
    isActiveFor: (key: string) => !failed && activeKey === key && (running || currentSamples >= targetSamples),
    start,
    stop,
    dispose() {
      disposed = true;
      stop(true);
      denoiseQuad?.dispose();
      denoiseMat?.dispose();
      tracer?.dispose();
      tracer = undefined;
    },
  };
}
