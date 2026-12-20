import { createServer } from 'node:http';
import { afterEach, expect, it, vi } from 'vitest';
import { createCopilotGateway } from '../../apps/api/copilot-gateway.mjs';
import { createDeepSeekAdapter } from '../../apps/api/deepseek.mjs';

let server;
afterEach(async () => {
  if (!server) return;
  await new Promise(resolve => server.close(resolve));
  server = undefined;
});

async function serve(options) {
  const middleware = createCopilotGateway(options);
  server = createServer((request, response) => {
    void middleware(request, response, () => response.writeHead(404).end());
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return 'http://127.0.0.1:' + server.address().port;
}

const input = { text: '尽量节省材料', lockedDirection: null };
const route = '/api/copilot/interpret';
const submit = (base, body, origin = base) => fetch(base + route, {
  method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

it('accepts loopback same-origin JSON and strips unapproved input before contacting the model', async () => {
  const interpret = vi.fn(async () => ({ status: 'clarification', reason: 'missing-goal' }));
  const base = await serve({ adapter: { interpret } });
  const crossOrigin = await submit(base, input, 'https://outside.example');
  expect(crossOrigin.status).toBe(403);
  const accepted = await submit(base, { ...input, projectId: 'private', plan: { geometry: [1, 2] } });
  expect(accepted.status).toBe(200);
  expect(interpret).toHaveBeenCalledTimes(1);
  expect(interpret).toHaveBeenCalledWith(input, expect.any(AbortSignal));
  expect((await submit(base, { ...input, text: 'x'.repeat(1801) })).status).toBe(400);
});

it('disables only the API when no credential is configured', async () => {
  const base = await serve();
  const status = await fetch(base + '/api/copilot/status');
  expect(await status.json()).toEqual({ configured: false });
  expect((await submit(base, input)).status).toBe(503);
  expect((await fetch(base + '/outside-api')).status).toBe(404);
});

it('keeps the credential in the provider header and rejects empty model responses', async () => {
  const fetcher = vi.fn(async () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: ' ' } }] }));
  const adapter = createDeepSeekAdapter('server-test-key', fetcher);
  await expect(adapter.interpret(input, new AbortController().signal)).rejects.toMatchObject({ code: 'invalid-response' });
  const [url, request] = fetcher.mock.calls[0];
  expect(url).toBe('https://api.deepseek.com/chat/completions');
  expect(request.headers.Authorization).toBe('Bearer server-test-key');
  expect(request.body).not.toContain('server-test-key');
});

it('isolates floorplan program requests, validates provider output and shares the rate budget', async () => {
  const program = { buildingType: 'detached', areaM2: 100, bedrooms: 3, bathrooms: 2, traits: [] };
  const floorplanProgram = vi.fn(async () => program);
  const base = await serve({ adapter: { floorplanProgram, interpret: async () => ({}) } });
  const post = (body, origin = base) => fetch(base + '/api/copilot/floorplan-program', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const text = '100平三室两卫';
  expect((await post({ text }, 'https://outside.example')).status).toBe(403);
  for (const invalid of ['', 'x'.repeat(1801), 'sk-'+'x'.repeat(20), '坐标：[0, 300]', '工程 ID 123', '底图 data:image/png', 'X=30 Y=45'])
    expect((await post({ text:invalid })).status).toBe(400);
  expect(floorplanProgram).not.toHaveBeenCalled();
  const res = await post({ text, projectId:'private', walls:[], underlay:'private' });
  expect(await res.json()).toEqual({ program });
  expect(floorplanProgram).toHaveBeenCalledWith({ text },expect.any(AbortSignal));
  floorplanProgram.mockResolvedValueOnce({ ...program, walls:[] });
  expect((await post({ text })).status).toBe(502);
  for (const patch of [{buildingType:'other'}, {areaM2:261}, {bedrooms:5}, {bathrooms:4}, {traits:['unknown']}]) {
    floorplanProgram.mockResolvedValueOnce({ ...program, ...patch });
    expect((await post({text})).status).toBe(502);
  }
  floorplanProgram.mockResolvedValueOnce({ ...program, traits:['courtyard','sightline-order','multi-generational'] });
  expect((await post({text})).status).toBe(200);
  for (let i=0;i<2;i++) expect((await submit(base,input)).status).toBe(200);
  expect((await post({ text })).status).toBe(429);
});

it('sends only the requirements in the floorplan provider user message', async () => {
  const fetcher = vi.fn(async () => Response.json({choices:[{finish_reason:'stop',message:{content:'{"status":"clarification"}'}}]}));
  const adapter=createDeepSeekAdapter('key',fetcher);
  await adapter.floorplanProgram({text:'三居',projectId:'private',geometry:{}},new AbortController().signal);
  const request=JSON.parse(fetcher.mock.calls[0][1].body);
  expect(JSON.parse(request.messages[1].content)).toEqual({text:'三居'});
  expect(request.messages[0].content).toContain('bedrooms');
});
