import { validDesignGuidance, validFacade, validSpatialGrid, validSpatialIntent, validTopologyShape } from '@tessora/floorplan-gen/precedents';
import { createDeepSeekAdapter, ProviderError } from './deepseek.mjs';

const address = '/api/copilot';
const isLoopback = value => ['localhost', '127.0.0.1', '::1', '[::1]', '::ffff:127.0.0.1'].includes(value);

function sameLocalOrigin(req) {
  try {
    const host = new URL('http://' + req.headers.host);
    const origin = req.headers.origin && new URL(req.headers.origin);
    return isLoopback(host.hostname) && isLoopback(req.socket.remoteAddress)
      && (!origin || (origin.protocol === 'http:' && origin.host === host.host));
  } catch {
    return false;
  }
}

function inputData(body, floorplan) {
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  const angle = body?.lockedDirection;
  if (!text || text.length > 1800 || /\bsk-[a-zA-Z0-9_-]{16,}/i.test(text)) return;
  if (floorplan) {
    if (/deepseek[_ -]?api[_ -]?key|api[_ -]?key|密钥|bearer\s+|project[_ -]?id|(?:项目|工程)\s*(?:编号|ID)|底图|underlay|coordinates|坐标|data:image|\b[xy]\s*[:=]\s*-?\d|(?:墙体|墙轴)\s*[:：]|["'](?:walls|geometry|axis|underlay)["']\s*:|[\[(]\s*-?\d+(\.\d+)?\s*[,，]\s*-?\d+(\.\d+)?\s*[\])]/i.test(text)) return;
    return { text };
  }
  if (angle !== null && (typeof angle !== 'number' || !Number.isFinite(angle) || Math.abs(angle) > 360)) return;
  // Build a new payload from the explicitly supported fields instead of forwarding the request.
  return { text, lockedDirection: angle };
}

function programResponse(p) {
  if (p?.status === 'clarification' && Object.keys(p).length === 1) return p;
  if (p && typeof p === 'object' && p.designReasoning && typeof p.designReasoning === 'object'
    && p.designReasoning.roomBudgetsM2 && typeof p.designReasoning.roomBudgetsM2 === 'object'
    && Object.getPrototypeOf(p.designReasoning.roomBudgetsM2) === Object.prototype) {
    const auxKeys = new Set(['utility', 'stair', 'hall', 'closet', 'corridor']);
    const entries = Object.entries(p.designReasoning.roomBudgetsM2);
    if (entries.some(([k]) => auxKeys.has(k))) {
      p = {
        ...p,
        designReasoning: {
          ...p.designReasoning,
          roomBudgetsM2: Object.fromEntries(entries.filter(([k]) => !auxKeys.has(k))),
        },
      };
    }
  }
  const traits = ['open-kitchen','heavy-cooking','elderly-accessible','work-from-home','frequent-hosting','courtyard','multi-generational','sightline-order'];
  const fields = ['areaM2','bedrooms','bathrooms','traits','buildingType'];
  if (!p || typeof p !== 'object' || !validDesignGuidance(p) || ('entryFacade' in p && !validFacade(p.entryFacade))
    || Object.keys(p).some(k => !fields.includes(k) && !['assumptions','preferredStrategy','designReasoning','planShape','footprintM','entryFacade','topologyGraph','spatialGrid','spatialIntent'].includes(k))
    || (p.assumptions !== undefined && (!Array.isArray(p.assumptions)
      || !p.assumptions.every(k => fields.includes(k)) || new Set(p.assumptions).size !== p.assumptions.length))
    || !Number.isFinite(p.areaM2) || p.areaM2 < 50 || p.areaM2 > 240 || p.bedrooms > 4 || p.bathrooms > 3
    || ![p.bedrooms,p.bathrooms].every(n => Number.isSafeInteger(n) && n > 0)
    || !['detached','apartment'].includes(p.buildingType)
    || !Array.isArray(p.traits) || !p.traits.every(t => traits.includes(t))
    || new Set(p.traits).size !== p.traits.length) throw new ProviderError('invalid-response');
  if ('spatialGrid' in p && !validSpatialGrid(p.spatialGrid)) {
    const { spatialGrid, ...safe } = p;
    p = safe;
  }
  if ('spatialIntent' in p && !validSpatialIntent(p.spatialIntent)) {
    const { spatialIntent, ...safe } = p;
    p = safe;
  }
  if ('topologyGraph' in p && !validTopologyShape(p.topologyGraph)) {
    const { topologyGraph, ...safe } = p;
    return safe;
  }
  return p;
}

async function readBody(req, floorplan) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 12000) {
      req.resume();
      throw new Error('body too large');
    }
    chunks.push(chunk);
  }
  return inputData(JSON.parse(Buffer.concat(chunks).toString('utf8')), floorplan);
}

export function createCopilotGateway({ apiKey, adapter = apiKey ? createDeepSeekAdapter(apiKey) : undefined } = {}) {
  let inFlight = 0;
  let recent = [];
  return async (req, res, next) => {
    const path = req.url?.split('?')[0];
    const floorplan = path === address + '/floorplan-program';
    if (!floorplan && path !== address + '/status' && path !== address + '/interpret') return next();

    function send(status, data) {
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    }

    if (!sameLocalOrigin(req)) return send(403, { code: 'local-only' });
    if (path === address + '/status' && req.method === 'GET') return send(200, { configured: Boolean(adapter) });
    if ((!floorplan && path !== address + '/interpret') || req.method !== 'POST') return send(405, { code: 'method' });
    if (!req.headers.origin || req.headers['content-type']?.split(';')[0] !== 'application/json') {
      return send(415, { code: 'invalid-request' });
    }
    if (!adapter) return send(503, { code: 'not-configured' });

    const now = Date.now();
    recent = recent.filter(time => now - time < 60000);
    if (inFlight >= 2 || recent.length >= 10) return send(429, { code: 'rate-limited' });

    const controller = new AbortController();
    const disconnect = () => controller.abort();
    const timer = setTimeout(disconnect, floorplan ? 55000 : 12000);
    res.once('close', disconnect);
    inFlight++;
    try {
      let input;
      try {
        input = await readBody(req, floorplan);
      } catch {
        return send(400, { code: 'invalid-request' });
      }
      if (!input) return send(400, { code: 'invalid-request' });
      recent.push(now);
      if (floorplan) {
        const program = programResponse(await adapter.floorplanProgram(input, controller.signal));
        return send(200, { program });
      }
      const intent = await adapter.interpret(input, controller.signal);
      return send(200, { intent });
    } catch (error) {
      const code = controller.signal.aborted ? 'timeout'
        : error instanceof ProviderError ? error.code : 'provider-unavailable';
      return send(code === 'rate-limited' ? 429 : 502, { code });
    } finally {
      inFlight--;
      clearTimeout(timer);
      res.off('close', disconnect);
    }
  };
}
