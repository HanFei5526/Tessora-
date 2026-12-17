import {tre} from './tre/api.mjs';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import { createCopilotGateway } from './apps/api/copilot-gateway.mjs';

export default defineConfig(({ mode }) => {
  const directory = fileURLToPath(new URL('.', import.meta.url));
  const env = loadEnv(mode, directory, 'DEEPSEEK_');
  const gateway = createCopilotGateway({ apiKey: env.DEEPSEEK_API_KEY?.trim() });
  return {
    optimizeDeps: { include: ['three', 'three/addons/loaders/GLTFLoader.js', 'three-gpu-pathtracer', 'three-mesh-bvh'] },
    plugins: [{
      name: 'tessora-local-copilot',
      configureServer(server) { server.middlewares.use(tre); server.middlewares.use(gateway); },
      configurePreviewServer(server) { server.middlewares.use(tre); server.middlewares.use(gateway); },
    }],
  };
});
