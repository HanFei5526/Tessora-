import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createReadStream } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { tre } from './api.mjs';
import { createCopilotGateway } from '../apps/api/copilot-gateway.mjs';
const gateway = createCopilotGateway({ apiKey: process.env.DEEPSEEK_API_KEY?.trim() });
const root = fileURLToPath(new URL('../apps/web/dist/', import.meta.url));
const files = new Set(
  (await readdir(root, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(root.length).replaceAll('\\', '/')),
);
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json',
  '.glb': 'model/gltf-binary',
};
const server = createServer((req, res) => {
  if (!['127.0.0.1:5628', 'localhost:5628'].includes(req.headers.host)) return res.writeHead(403).end();
  tre(req, res, () =>
    gateway(req, res, () => {
      let key;
      try {
        key = decodeURIComponent(new URL(req.url, 'http://localhost').pathname.slice(1)) || 'index.html';
      } catch {
        return res.writeHead(400).end();
      }
      if (!files.has(key) || req.method !== 'GET') return res.writeHead(404).end();
      res.setHeader('Content-Type', mime[extname(key)] || 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      createReadStream(join(root, key))
        .on('error', () => res.destroy())
        .pipe(res);
    }),
  );
});
server.listen(5628, '127.0.0.1', () => console.log('Tessora http://127.0.0.1:5628/'));
