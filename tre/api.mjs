import { runtime, flags, home, version, workerEnv } from './runtime.mjs';
import { detect, reportPath } from './hardware.mjs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, writeFile, readFile, readdir, rm, stat, rename } from 'node:fs/promises';
import { createWriteStream, createReadStream } from 'node:fs';

const worker = fileURLToPath(new URL('./worker.py', import.meta.url));
const base = join(home, 'jobs');
const jobs = new Map(),
  running = new Map();
const terminal = (j) => ['COMPLETED', 'FAILED', 'CANCELLED'].includes(j.state);
const extensions = { PNG: 'png', JPEG: 'jpg', OPEN_EXR: 'exr' };
const ext = (j) => extensions[j.settings.format ?? 'PNG'];
let chain = Promise.resolve(),
  checking,
  initialized;
const read = async (file) => JSON.parse(await readFile(file, 'utf8'));
const directory = (j) => join(base, j.id);
const file = (j, name) => join(directory(j), name);
async function restore() {
  await mkdir(base, { recursive: true });
  for (const id of await readdir(base)) {
    if (!/^[0-9a-f-]{36}$/.test(id)) continue;
    const j = await read(join(base, id, 'state.json')).catch(() => null);
    if (j?.id !== id) continue;
    jobs.set(id, j);
    if (!terminal(j)) {
      j.error = '服务已中断，请重试';
      await state(j, 'FAILED');
    }
  }
}
async function state(j, value) {
  j.state = value;
  if (terminal(j)) j.end = Date.now();
  await writeFile(file(j, 'state.tmp'), JSON.stringify(j));
  await rename(file(j, 'state.tmp'), file(j, 'state.json'));
}
function validate({ settings: s, version, unit, axis, meshes, camera }) {
  if (
    version !== 1 ||
    unit !== 'mm' ||
    axis !== 'Z_UP' ||
    !Array.isArray(meshes) ||
    !meshes.length ||
    !['PerspectiveCamera', 'OrthographicCamera'].includes(camera?.type)
  )
    throw Error('无效场景');
  if (
    !s ||
    !['CYCLES', 'EEVEE'].includes(s.engine) ||
    ![s.width, s.height, s.engine === 'EEVEE' ? s.taa : s.samples].every(
      (n) => Number.isInteger(n) && n > 0 && n <= 8192,
    ) ||
    s.samples > 1024 ||
    (s.bounces !== undefined && !Number.isInteger(s.bounces)) ||
    (s.fineDetail !== undefined && typeof s.fineDetail !== 'boolean') ||
    !['Khronos PBR Neutral', 'AgX', 'Standard', 'Filmic'].includes(s.tone ?? 'AgX') ||
    !['CPU', 'AUTO', 'CUDA', 'OPTIX', 'HIP', 'METAL', 'ONEAPI'].includes(s.device ?? 'AUTO') ||
    !Object.hasOwn(extensions, s.format ?? 'PNG') ||
    typeof (s.format ?? 'PNG') !== 'string' ||
    (s.transparent && s.format === 'JPEG')
  )
    throw Error('无效输出参数');
  for (const [key, min, max] of [
    ['threshold', 0, 1],
    ['bounces', 0, 64],
    ['taa', 1, 256],
    ['exposure', -10, 10],
    ['whiteBalance', 1800, 10000],
    ['sunAzimuth', 0, 360],
    ['sunAltitude', 0, 90],
    ['sunStrength', 0, 100],
    ['lighting', 0, 100],
    ['environment', 0, 100],
    ['focus', 0, 1000],
    ['kelvin', 0, 20000],
    ['sensor', 5, 100],
    ['fstop', 0.5, 64],
    ['rotation', -360, 360],
  ]) {
    if (key in s && (!Number.isFinite(s[key]) || s[key] < min || s[key] > max)) throw Error(key);
  }
  const solarFields = ['sunAzimuth', 'sunAltitude', 'sunStrength'];
  if (solarFields.some(key => key in s) && !solarFields.every(key => key in s))
    throw Error('太阳参数不完整');
  for (const m of meshes) {
    if (
      !m.material?.id ||
      !Array.isArray(m.position) ||
      !m.position.length ||
      m.position.length % 3 ||
      !m.position.every(Number.isFinite) ||
      !Array.isArray(m.indices) ||
      !m.indices.length ||
      m.indices.length % 3 ||
      !Array.isArray(m.matrix) ||
      m.matrix.length !== 16 ||
      !m.matrix.every(Number.isFinite)
    )
      throw Error('网格无效 ' + m.id);
  }
}
function launch(j, exe) {
  return new Promise((resolve, reject) => {
    const dir = directory(j);
    const log = createWriteStream(file(j, 'worker.log'), { flags: 'a' });
    const child = spawn(exe, [...flags, '--python', worker, '--', j.device, dir], {
      cwd: dir,
      windowsHide: true,
      env: {
        ...workerEnv(),
        TMP: dir,
        TEMP: dir,
        BLENDER_USER_CONFIG: join(dir, 'config'),
        BLENDER_USER_SCRIPTS: join(dir, 'scripts'),
      },
    });
    running.set(j.id, child);
    const timer = setTimeout(() => {
      j.error = '任务超时';
      child.kill();
    }, 4 * 3600000);
    log.on('error', (e) => {
      j.error = e.message;
      child.kill();
    });
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', (data) => {
        log.write(data);
        j.log = (j.log + data).slice(-4096);
        j.sample = [...j.log.matchAll(/Sample (\d+\/\d+)/g)].at(-1)?.[1] ?? j.sample;
        if (j.log.includes('TRE POST_PROCESSING')) j.state = 'POST_PROCESSING';
      });
    child.once('error', (e) => {
      j.error = e.message;
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      running.delete(j.id);
      log.end();
      if (code === 0 && !j.error) resolve();
      else reject(Error(j.error || 'Blender exit ' + code));
    });
  });
}
async function execute(j) {
  if (terminal(j)) return;
  try {
    if (j.cancel) return;
    await state(j, 'PREPARING');
    const exe = await runtime();
    if (j.cancel) return;
    const report = (await read(reportPath).catch(() => null)) ?? (await detect(exe));
    const available = report.available;
    const choice = j.settings.device ?? 'AUTO';
    const gpu = ['OPTIX', 'CUDA', 'HIP', 'ONEAPI', 'METAL'].filter((k) => available[k]);
    if (j.settings.engine === 'EEVEE') {
      if (!available.EEVEE) throw Error('Eevee 未通过后台试渲染，请切换 Cycles');
      j.device = 'EEVEE';
    } else {
      j.device = choice === 'AUTO' ? (gpu[0] ?? 'CPU') : gpu.includes(choice) ? choice : 'CPU';
      if (j.device === 'CPU' && choice !== 'CPU') j.notice = 'GPU 不可用，已切换 CPU，耗时可能增加';
    }
    if (j.cancel) return;
    await state(j, 'RENDERING');
    if (j.cancel) return;
    try {
      await launch(j, exe);
    } catch (e) {
      if (
        j.cancel ||
        j.error ||
        ['CPU', 'EEVEE'].includes(j.device) ||
        (/Traceback/.test(j.log) && !/CUDA|OptiX|GPU|HIP|out of memory/i.test(j.log))
      )
        throw e;
      j.notice =
        j.device + (/out of memory/i.test(j.log) ? ' 显存不足' : ' 渲染失败') + '，改用 CPU，耗时可能增加';
      j.log = '';
      j.sample = null;
      j.device = 'CPU';
      await launch(j, exe);
    }
    if (j.cancel) return;
    await state(j, 'POST_PROCESSING');
    for (const name of ['result.' + ext(j), 'result.png', 'thumb.png']) {
      if (!(await stat(file(j, name))).size) throw Error('缺少输出 ' + name);
    }
  } catch (e) {
    if (!j.cancel) j.error = e.message;
  } finally {
    for (const item of await readdir(directory(j))) {
      if (/^tex\d+\.png$/.test(item) || ['scripts', 'config'].includes(item))
        await rm(file(j, item), { force: true, recursive: true }).catch(() => {});
    }
    await state(j, j.cancel ? 'CANCELLED' : j.error ? 'FAILED' : 'COMPLETED');
  }
}
async function create(body) {
  if ([...jobs.values()].filter((j) => !terminal(j)).length >= 8) throw Error('队列已满');
  const data = JSON.parse(body);
  const j = {
    id: randomUUID(),
    state: 'CREATED',
    project: data.project,
    sceneId: data.sceneId,
    settings: data.settings,
    start: Date.now(),
    log: '',
  };
  await mkdir(directory(j));
  await state(j, 'VALIDATING');
  try {
    validate(data);
    await writeFile(file(j, 'job.json'), body);
    await state(j, 'QUEUED');
    jobs.set(j.id, j);
    chain = chain
      .then(() => execute(j))
      .catch((e) => {
        j.state = 'FAILED';
        j.error = e.message;
      });
    return j;
  } catch (e) {
    await rm(directory(j), { recursive: true, force: true });
    throw e;
  }
}
export async function tre(req, res, next) {
  if (!req.url.startsWith('/tre/')) return next();
  const host = req.headers.host;
  res.setHeader('Cache-Control', 'no-store');
  if (
    !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
    !/^(127\.0\.0\.1|localhost):\d+$/.test(host) ||
    (req.headers.origin && req.headers.origin !== 'http://' + host) ||
    req.headers['x-tre'] !== '1' ||
    !['GET', 'POST', 'DELETE'].includes(req.method)
  ) {
    res.writeHead(403).end();
    return;
  }
  try {
    initialized ??= restore();
    await initialized;
    const [, , id, action] = req.url.split('/');
    const reply = (v) => res.end(JSON.stringify(v));
    if (id === 'status') {
      if (req.method === 'POST' && !checking) {
        if ([...jobs.values()].some((j) => !terminal(j))) throw Error('渲染中，稍后检测');
        checking = detect().finally(() => {
          checking = null;
        });
        await checking;
      }
      return reply({ version, checking: !!checking, report: await read(reportPath).catch(() => null) });
    }
    if (id === 'jobs') {
      if (req.method === 'GET') return reply([...jobs.values()].sort((a, b) => b.start - a.start));
      if (req.method !== 'POST' || checking) throw Error('请等待设备检测完成');
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        if ((size += chunk.length) > 256 * 1024 * 1024) throw Error('场景超过 256 MiB');
        chunks.push(chunk);
      }
      return reply(await create(Buffer.concat(chunks)));
    }
    const j = jobs.get(id);
    if (!j) throw Error('任务不存在');
    if (req.method === 'DELETE' || (req.method === 'POST' && action === 'cancel')) {
      if (!terminal(j)) {
        j.cancel = true;
        if (j.state === 'QUEUED') await state(j, 'CANCELLED');
        running.get(id)?.kill();
      } else if (req.method === 'DELETE') {
        await rm(directory(j), { recursive: true, force: true });
        jobs.delete(id);
      }
    } else if (req.method === 'POST' && action === 'retry') {
      return reply(await create(await readFile(file(j, 'job.json'))));
    } else if (action && j.state === 'COMPLETED') {
      const name =
        action === 'image'
          ? 'result.png'
          : action === 'thumb'
            ? 'thumb.png'
            : action === 'export'
              ? 'result.' + ext(j)
              : null;
      if (!name) throw Error('无效文件');
      res.setHeader('Content-Type', name.endsWith('png') ? 'image/png' : 'application/octet-stream');
      createReadStream(file(j, name))
        .on('error', () => res.destroy())
        .pipe(res);
      return;
    }
    reply(j);
  } catch (e) {
    res.writeHead(400).end(e.message);
  }
}
