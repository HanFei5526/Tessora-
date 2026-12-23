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

it('accepts only known inference keys and rejects arbitrary provider notes or sensitive source text', async () => {
  const program = {buildingType:'detached',areaM2:150,bedrooms:4,bathrooms:2,
    traits:['work-from-home','courtyard'],assumptions:['bedrooms','bathrooms']};
  const floorplanProgram = vi.fn(async () => program);
  const base = await serve({adapter:{floorplanProgram}});
  const post = text => fetch(base+'/api/copilot/floorplan-program',{
    method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({text}),
  });
  for (const text of ['DEEPSEEK_API_KEY=local','项目编号 123','底图','(45,22)'])
    expect((await post(text)).status).toBe(400);
  expect(floorplanProgram).not.toHaveBeenCalled();
  const text = '一家四口在家办公，150平带院';
  expect(await (await post(text)).json()).toEqual({program});
  for (const assumptions of [null,{},['walls'],['bedrooms','bedrooms'],['<script>'],[42]]) {
    floorplanProgram.mockResolvedValueOnce({...program,assumptions});
    expect(await (await post(text)).json()).toEqual({code:'invalid-response'});
  }
});

it('injects matched public precedents into DeepSeek floorplan prompt and validates design guidance', async () => {
  const fetcher = vi.fn(async () => Response.json({
    choices: [{ finish_reason: 'stop', message: { content: '{"status":"clarification"}' } }],
  }));
  const adapter = createDeepSeekAdapter('key', fetcher);
  await adapter.floorplanProgram(
    { text: '一家四口带父母偶住，喜欢聚餐做饭，居家办公，155平带院独栋' },
    new AbortController().signal,
  );
  const request = JSON.parse(fetcher.mock.calls[0][1].body);
  expect(request.model).toBe('deepseek-chat');
  expect(request.thinking).toEqual({ type: 'enabled' });
  expect(request.max_tokens).toBe(16000);
  expect(JSON.parse(request.messages[1].content)).toEqual({
    text: '一家四口带父母偶住，喜欢聚餐做饭，居家办公，155平带院独栋',
  });
  expect(request.messages[0].content).toContain('公共案例附录');
  expect(request.messages[0].content).toContain('planDiagram');
  expect(request.messages[0].content).toContain('spatialSimulation');

  const valid = {
    buildingType: 'detached', areaM2: 155, bedrooms: 4, bathrooms: 2,
    planShape: 'l-shape',
    footprintM: { widthM: 14, depthM: 13 },
    traits: ['courtyard', 'frequent-hosting', 'work-from-home'],
    assumptions: ['bedrooms', 'bathrooms'],
    preferredStrategy: 'detached-l-garden',
    designReasoning: {
      spatialSimulation: [
        '参考 Villa Mairea 的 L 形围园组织，将公共客餐厅沿南侧庭院展开。',
        '北侧门厅直连开放客餐厅，厨房贴邻门厅与餐厅，主卧套间衣帽间与主卫仅向主卧开放。',
      ],
      summary: '公私分翼，南向起居餐厨连花园，主卧南向套间。',
      circulationPlan: '归家经北玄关入餐厨；家务北厨直连餐桌；私密卧室均单门进出。',
      referencedPrecedents: ['Villa Mairea · L形半围南园与连续客餐厅', '二分宅 (Split House) · 双翼隔院分流'],
      roomBudgetsM2: { master: 19, living: 28, dining: 20, kitchen: 11, secondaryBedroom: 12, study: 11, bathroom: 5 },
    },
  };
  const floorplanProgram = vi.fn(async () => valid);
  let base = await serve({ adapter: { floorplanProgram } });
  const post = (text) => fetch(base + '/api/copilot/floorplan-program', {
    method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
  });
  expect(await (await post('155平带院独栋')).json()).toEqual({ program: valid });
  const invalidPatches = [
    { planShape: 'triangle' },
    { footprintM: { widthM: 100, depthM: 10 } },
    { footprintM: { widthM: 25, depthM: 5 } },
    { preferredStrategy: 'unknown-seed' },
    { designReasoning: { ...valid.designReasoning, extra: 1 } },
    { designReasoning: { ...valid.designReasoning, spatialSimulation: [] } },
    { designReasoning: { ...valid.designReasoning, referencedPrecedents: [] } },
    { designReasoning: { ...valid.designReasoning, roomBudgetsM2: {} } },
    { designReasoning: { ...valid.designReasoning, roomBudgetsM2: { master: 2 } } },
    { designReasoning: { ...valid.designReasoning, roomBudgetsM2: { garage: 20 } } },
  ];
  for (const [i, patch] of invalidPatches.entries()) {
    if (i === 5) {
      await new Promise((resolve) => server.close(resolve));
      base = await serve({ adapter: { floorplanProgram } });
    }
    floorplanProgram.mockResolvedValueOnce({ ...valid, ...patch });
    expect(await (await post('155平带院独栋')).json()).toEqual({ code: 'invalid-response' });
  }
});

it('forwards bounded topology data only and strips unsafe graphs before local fallback', async () => {
  const { precedentCorpus } = await import('@tessora/floorplan-gen/precedents');
  const topologyGraph = precedentCorpus.find(p=>p.id==='justk').topology;
  const program = {buildingType:'detached',areaM2:100,bedrooms:2,bathrooms:1,traits:[],entryFacade:'north'};
  const floorplanProgram = vi.fn(async () => ({...program,topologyGraph}));
  const base = await serve({adapter:{floorplanProgram}});
  const request = () => fetch(base+'/api/copilot/floorplan-program',{
    method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({text:'北向入户两卧一卫'}),
  });
  expect((await (await request()).json()).program).toEqual({...program,topologyGraph});
  for (const patch of [{axis:[]},{tool:'L4-apply'},{edges:[{from:'B',to:'B',kind:'door'}]},
    {nodes:topologyGraph.nodes.map(n=>({...n,coordinates:[1,2]}))},{nodes:Array(15).fill(topologyGraph.nodes[0])}]) {
    floorplanProgram.mockResolvedValueOnce({...program,topologyGraph:{...topologyGraph,...patch}});
    expect((await (await request()).json()).program).toEqual(program);
  }
  floorplanProgram.mockResolvedValueOnce({...program,entryFacade:'up'});
  expect((await request()).status).toBe(502);
});

it('repairs malformed model hints once within one signal and never replays unsafe fields',async()=>{
  const p={buildingType:'detached',areaM2:120,bedrooms:2,bathrooms:2,traits:[]};
  const spatialGrid={cells:[['L','K'],['G','A']]};
  const floorplanProgram=vi.fn(async()=>({...p,spatialGrid:{walls:[123],underlay:'private'}}));
  const repairFloorplanProgram=vi.fn(async()=>({...p,spatialGrid}));
  const base=await serve({adapter:{floorplanProgram,repairFloorplanProgram}});
  const request=()=>fetch(base+'/api/copilot/floorplan-program',{method:'POST',
    headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({text:'120平独栋'})});
  expect(await (await request()).json()).toEqual({program:{...p,spatialGrid},shapeRepair:'passed'});
  const [payload,signal]=repairFloorplanProgram.mock.calls[0];
  expect(signal).toBe(floorplanProgram.mock.calls[0][1]);
  expect(payload.previousProgram).toEqual(p);
  expect(payload.diagnostics.failed_rules[0].rule).toBe('spatialGrid');
  repairFloorplanProgram.mockResolvedValueOnce({...p,spatialGrid:{walls:[]}});
  expect(await (await request()).json()).toEqual({program:p,shapeRepair:'fallback'});
  expect(repairFloorplanProgram).toHaveBeenCalledTimes(2);
});

it('guards repair origin, shape, nested privacy, attempts and shared budget',async()=>{
  const p={buildingType:'detached',areaM2:120,bedrooms:2,bathrooms:2,traits:[]};
  const repairFloorplanProgram=vi.fn(async()=>p);
  const base=await serve({adapter:{repairFloorplanProgram,interpret:async()=>({})}});
  const body={text:'120平独栋',previousProgram:p,attempt:1,diagnostics:{failed_rules:[{rule:'doors',hint:'untrusted'}]}};
  const post=(patch={},origin=base)=>fetch(base+'/api/copilot/floorplan-repair',{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({...body,...patch})});
  expect((await post({},'https://remote.example')).status).toBe(403);
  for(const patch of [{attempt:3},{attempt:0},{text:'坐标(0,1)'},{projectId:'a'},
    {previousProgram:{...p,underlay:'private'}},{previousProgram:{...p,topologyGraph:{x:0}}},
    {diagnostics:{failed_rules:[{rule:'doors',hint:'sk-1234567890'}]}},
    {diagnostics:{failed_rules:[{rule:'doors',axis:[]}]}},{diagnostics:{failed_rules:[{rule:'unknown'}]}}])
    expect((await post(patch)).status).toBe(400);
  expect(repairFloorplanProgram).not.toHaveBeenCalled();
  expect((await post()).status).toBe(200);
  expect(JSON.stringify(repairFloorplanProgram.mock.calls[0][0])).not.toContain('untrusted');
  for(let i=0;i<9;i++) expect((await submit(base,input)).status).toBe(200);
  expect((await post()).status).toBe(429);
});

it('bounds pattern injection to three cards and sends a targeted repair message',async()=>{
  const fetcher=vi.fn(async()=>Response.json({choices:[{finish_reason:'stop',message:{content:'{}'}}]}));
  const adapter=createDeepSeekAdapter('key',fetcher);
  await adapter.floorplanProgram({text:'轮椅 三代同堂 居家办公'});
  const prompt=JSON.parse(fetcher.mock.calls[0][1].body).messages[0].content;
  const cards=JSON.parse(prompt.split('空间模式建议\n')[1].split('\n公共案例附录')[0]);
  expect(cards).toHaveLength(3);
  expect(cards.map(c=>c.id)).toContain('Card-12');
  await adapter.repairFloorplanProgram({text:'住宅',previousProgram:{bedrooms:2},attempt:1,
    diagnostics:{failed_rules:[{rule:'doors'}]},projectId:'secret'});
  const request=JSON.parse(fetcher.mock.calls[1][1].body);
  expect(JSON.parse(request.messages[1].content)).toEqual({text:'住宅',previousProgram:{bedrooms:2},attempt:1,failed_rules:[{rule:'doors'}]});
});
