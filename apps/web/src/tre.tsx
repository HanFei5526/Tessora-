import { useEffect, useState } from 'react';
import './tre.css';
import { groups, indoorLights, moods, sceneMood } from './indoor-lights';
import type { FloorPlan } from '@tessora/contracts';
import type { Details } from './building';
import type { Item } from './lens';

type Project = { id: string; name: string };
type Job = {
  id: string;
  project?: Project;
  state: string;
  device?: string;
  start: number;
  end?: number;
  notice?: string;
  error?: string;
  log: string;
  sample?: string;
  settings: { indoorPreset?: number; width: number; height: number; format: string; engine: string };
};
type Status = { version: string; checking: boolean; report?: { available: Record<string, string[]> } };
type Props = {
  roomId: string;
  plan: FloorPlan;
  details: Details;
  items: Item[];
  sunDirection?: number;
  project: Project;
  capture: () => Promise<{ lights: unknown[] }>;
  ready: boolean;
  preview: () => string;
  back: () => void;
  save: () => void;
};
const presets = [
  ['草稿', 1280, 720, 32, 8],
  ['标准', 1920, 1080, 128, 16],
  ['高清', 2560, 1440, 256, 32],
  ['超高清', 3840, 2160, 512, 64],
  ['极致', 7680, 4320, 1024, 128],
] as const;
const states: Record<string, string> = {
  CREATED: '已创建',
  VALIDATING: '校验场景',
  PREPARING: '校验运行环境',
  QUEUED: '排队中',
  RENDERING: '渲染中',
  POST_PROCESSING: '保存图像',
  COMPLETED: '已完成',
  FAILED: '失败',
  CANCELLED: '已取消',
};
async function request(path: string, method = 'GET', body?: string | Blob) {
  const r = await fetch('/tre/' + path, { method, body, headers: { 'X-TRE': '1' } });
  if (!r.ok) throw Error((await r.text()).slice(0, 300));
  return r;
}
const message = (error: unknown) =>
  error instanceof SyntaxError ? '请使用 Tessora 本地渲染服务启动工作台' : String(error);
function Picture({ path, alt }: { path: string; alt: string }) {
  const [url, set] = useState<string | null>('');
  useEffect(() => {
    let active = true,
      src = '';
    request(path)
      .then((r) => r.blob())
      .then((blob) => {
        if (active) {
          src = URL.createObjectURL(blob);
          set(src);
        }
      })
      .catch(() => { if (active) set(null); });
    return () => {
      active = false;
      URL.revokeObjectURL(src);
    };
  }, [path]);
  return url ? <img src={url} alt={alt} /> : <span>{url===null?'图像不可用':'读取图像…'}</span>;
}
async function encode(input: object) {
  const { images, ...rest } = input as { images: Record<string, { image: HTMLImageElement; source: string }> };
  const maps: Record<string, { bitmap: ImageBitmap; source: string }> = {};
  const worker = new Worker(new URL('./tre-encode.ts', import.meta.url), { type: 'module' });
  try {
    for (const [key, { image, source }] of Object.entries(images)) {
      try {
        maps[key] = { bitmap: await createImageBitmap(image), source };
      } catch (e) {
        throw Error(source + ' ' + String(e));
      }
    }
    return await new Promise<Blob>((resolve, reject) => {
      worker.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(data.body));
      worker.onerror = (e) => reject(Error(e.message));
      worker.postMessage(
        { ...rest, images: maps },
        Object.values(maps).map((m) => m.bitmap),
      );
    });
  } finally {
    worker.terminate();
    for (const { bitmap } of Object.values(maps)) bitmap.close();
  }
}
export function Tre({ roomId, plan, details, items, sunDirection, project, capture, ready, preview, back, save }: Props) {
  const diagnostics = new URLSearchParams(location.search).get('debugRender') === '1';
  const [mode, setMode] = useState(sunDirection === undefined ? 'mixed' : 'day');
  const daylight = mode === 'day' || mode === 'mixed';
  const [presetIndex, chooseMood] = useState(1);
  const [enabled, setEnabled] = useState(groups.map(() => true));
  const [brightness, setBrightness] = useState(100);
  const [temperature, setTemperature] = useState(3000);
  const useIndoor = (mode === 'mixed' || mode === 'lamps') && presetIndex >= 0;
  const fixtures = useIndoor ? indoorLights(plan, details, items, presetIndex, enabled) : [];
  const [jobs, list] = useState<Job[]>([]),
    [id, select] = useState(''),
    [status, update] = useState<Status>();
  const [busy, setBusy] = useState(''),
    [error, fail] = useState(''),
    [engine, switchEngine] = useState('CYCLES');
  const [camera, setCamera] = useState(''),
    [detecting, check] = useState(false);
  const [tone, setTone] = useState('Khronos PBR Neutral');
  const neutral = tone === 'Khronos PBR Neutral';
  const [customSize, setCustomSize] = useState(false);
  const [sizeRevision, resetSize] = useState(0);
  const [preset, quality] = useState(1),
    [revision, refresh] = useState(0);
  const chosen = jobs.find((j) => j.id === id);
  const devices = status?.report?.available;
  useEffect(() => {
    if (ready) setCamera(preview());
  }, [ready]);
  useEffect(() => {
    let active = true,
      timer = 0;
    async function poll() {
      try {
        const all: Job[] = await (await request('jobs')).json();
        const service: Status = await (await request('status')).json();
        if (active) {
          list(all.filter((j) => j.project?.id === project.id));
          update(service);
        }
      } catch (e) {
        if (active) { update(undefined); fail(message(e)); }
      }
      if (active) timer = window.setTimeout(poll, 1200);
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [project.id, revision]);
  async function run(path: string, method: string, body?: string | Blob) {
    try {
      fail('');
      setBusy('正在提交');
      const result = await (await request(path, method, body)).json();
      if (result.id) select(method === 'DELETE' && result.end ? '' : result.id);
      refresh((n) => n + 1);
    } catch (e) {
      fail(message(e));
    } finally {
      setBusy('');
    }
  }
  async function submit(form: HTMLFormElement) {
    try {
      setBusy('提取场景');
      fail('');
      const data = new FormData(form),
        settings: Record<string, unknown> = { engine };
      data.forEach((value, key) => {
        settings[key] = ['format', 'device', 'tone'].includes(key) ? value : Number(value);
      });
      for (const key of ['denoise', 'transparent', 'debug', 'fineDetail']) settings[key] = data.has(key);
      if (mode === 'day') settings.lighting = 0;
      if (mode === 'lamps') {
        Object.assign(settings, { environment: 0, sunStrength: 0, sunAltitude: 0, sunAzimuth: 0 });
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const scene = await capture();
      if (useIndoor) {
        scene.lights = sceneMood(scene.lights, fixtures, roomId);
        // Compensate for the daylight exposure preset in mixed mode.
        settings.lighting = brightness / 100 * (mode === 'mixed' ? 2 ** -1.5 : 1);
        settings.kelvin = temperature;
        settings.indoorPreset = presetIndex;
      }
      setBusy('编码场景');
      await run('jobs', 'POST', await encode({ ...scene, project, settings }));
    } catch (e) {
      fail(message(e));
      setBusy('');
    }
  }
  async function download() {
    if (!chosen) return;
    try {
      const url = URL.createObjectURL(await (await request(chosen.id + '/export')).blob());
      const a = document.createElement('a');
      a.href = url;
      a.download =
        project.name +
        '-' +
        chosen.id.slice(0, 8) +
        '.' +
        ({ OPEN_EXR: 'exr', JPEG: 'jpg', PNG: 'png' }[chosen.settings.format] ?? 'png');
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 15000);
    } catch (e) {
      fail(message(e));
    }
  }
  const num = (name: string, label: string, value: number, min: number, max: number, step = 1) => (
    <label>
      {label}
      <input type="number" name={name} required defaultValue={value} min={min} max={max} step={step} />
    </label>
  );
  const [, width, height, samples, taa] = presets[preset];
  return (
    <form
      className="tre"
      onInvalidCapture={event => {
        const field = event.target as HTMLElement;
        for (let parent = field.parentElement; parent; parent = parent.parentElement) {
          if (parent instanceof HTMLDetailsElement) parent.open = true;
        }
      }}
      onSubmit={(e) => {
        e.preventDefault();
        void submit(e.currentTarget);
      }}
    >
      <div className="treLeft">
        <h3>视角</h3>

        <button type="button" onClick={back}>
          调整视角
        </button>
        <details><summary>镜头参数</summary>
        {num('focus', '对焦距离 m', 0, 0, 1000, 0.1)}
        {num('fstop', '光圈 ƒ', 4, 0.5, 64, 0.1)}
        {num('sensor', '传感器高 mm', 24, 5, 100)}
        </details>
        <h3>光照</h3>
        <label>照明模式
          <select value={mode} onChange={event => setMode(event.target.value)}>
            <option value="day">日光</option>
            <option value="mixed">日光与室内灯</option>
            <option value="lamps">仅室内灯</option>
            <option value="original">原始光照</option>
          </select>
        </label>
        <div key={mode}>
          {(mode === 'mixed' || mode === 'lamps') && <>
            <label>氛围预设
              <select value={presetIndex} onChange={event => {
                const next = Number(event.target.value);
                chooseMood(next);
                if (next >= 0) {
                  setTemperature(moods[next].kelvin);
                  setEnabled(groups.map(() => true));
                }
              }}>
                {moods.map((mood, i) => <option key={mood.name} value={i}>{mood.name}</option>)}
                <option value={-1}>沿用场景灯</option>
              </select>
            </label>
            {useIndoor && <>
              <label>亮度 %<input type="number" min="0" max="300" required value={brightness}
                onChange={event => setBrightness(Number(event.target.value))}/></label>
              {mode === 'lamps' && (!brightness || !fixtures.length) &&
                <p role="status">请启用至少一组可用灯光，并将亮度设为正值。</p>}
            </>}
          </>}
          <details>
            <summary>光照微调</summary>
          {daylight && <>
            <small>{sunDirection === undefined ? '手动设置太阳方位' : '按最大外窗推荐方位'} · 0° 向右，90° 向上</small>
            {num('sunAzimuth', '太阳方位 °', sunDirection ?? 12, 0, 360)}
            {num('sunAltitude', '太阳高度 °', 27, 0, 90)}
            {num('sunStrength', '直射强度', mode === 'mixed' ? 1.2 : 6, 0, 100, 0.1)}
            {num('rotation', '天空旋转 °', 0, -360, 360)}
          </>}
          {mode === 'original' && num('rotation', '天空旋转 °', 0, -360, 360)}
          {mode !== 'lamps' && num('environment', '天空亮度', mode === 'mixed' ? 4 : daylight ? 8 : 1, 0, 100, 0.1)}
            {useIndoor && <>
              <label>色温 K<input type="number" min="1800" max="8000" required value={temperature}
                onChange={event => setTemperature(Number(event.target.value))}/></label>
              {groups.map((name,i) => <label key={name}>{name}
                <input type="checkbox" checked={enabled[i] && moods[presetIndex].watts[i] > 0}
                  disabled={!moods[presetIndex].watts[i]}
                  onChange={() => setEnabled(enabled.map((on,j) => i === j ? !on : on))}/>
              </label>)}
              <small>全屋自动布灯 · {fixtures.length} 个光源</small>
            </>}
          {mode !== 'day' && !useIndoor && <>
            {num('lighting', '光强倍率', 1, 0, 100, 0.1)}
            {num('kelvin', '色温 K · 0 原色', 0, 0, 20000, 100)}
          </>}
          <div key={tone}>
            {num('exposure', '曝光 EV', (daylight ? 1.5 : 0) - (neutral ? 0.7 : 0), -10, 10, 0.1)}

          </div>
          </details>
        </div>

      </div>
      <div className="treCenter">
        <div>
          <b>{chosen?.state === 'COMPLETED'
            ? `渲染结果 · ${chosen.settings.width} × ${chosen.settings.height}`
            : '当前相机预览'}</b>
          {!chosen && <button type="button" onClick={save}>保存项目</button>}
          {chosen && (
            <button type="button" onClick={() => select('')}>
              当前相机
            </button>
          )}
          {chosen?.end && (
            <button type="button" onClick={() => run(chosen.id + '/retry', 'POST')} title="沿用此记录的场景和参数">
              重新渲染快照
            </button>
          )}
          {chosen?.state === 'COMPLETED' && (
            <button type="button" onClick={download}>
              保存图像 · {chosen.settings.format}
            </button>
          )}
          {chosen?.end && (
            <button
              type="button"
              onClick={() => {
                if (confirm('永久删除这条任务及图像？')) void run(chosen.id, 'DELETE');
              }}
            >
              删除
            </button>
          )}
        </div>
        <figure>
          {chosen?.state === 'COMPLETED' ? (
            <Picture key={chosen.id} path={chosen.id + '/image'} alt="渲染结果" />
          ) : camera ? (
            <img src={camera} alt="当前相机" />
          ) : (
            '等待场景加载'
          )}
        </figure>
        {chosen?.notice && <p>{chosen.notice}</p>}
        {diagnostics && chosen?.log && (
          <details open={chosen.state === 'FAILED'}>
            <summary>运行日志</summary>
            <pre>{chosen.log}</pre>
          </details>
        )}
        {(error || chosen?.error) && <p role="alert">{error || chosen?.error}</p>}
      </div>
      <div className="treRight">
        <h3>出图</h3>
        <label>
          质量
          <select value={customSize ? 'custom' : preset} onChange={event => {
            setCustomSize(false);
            resetSize(value => value + 1);
            quality(Number(event.target.value));
          }}>
            {customSize && <option disabled value="custom">自定义尺寸</option>}
            {presets.map(([name], i) => (
              <option key={name} value={i}>
                {name} · {presets[i][1]} × {presets[i][2]}
              </option>
            ))}
          </select>
        </label>
        <label>
          格式
          <select name="format">
            <option>PNG</option>
            <option>JPEG</option>
            <option>OPEN_EXR</option>
          </select>
        </label>
        <details><summary>高级设置</summary>
        <label>
          透明背景
          <input name="transparent" type="checkbox" />
        </label>
        <label>
          引擎
          <select value={engine} onChange={(e) => switchEngine(e.target.value)}>
            <option value="CYCLES">Cycles</option>
            <option disabled={!devices?.EEVEE} value="EEVEE">
              Eevee
            </option>
          </select>
        </label>
        <div key={sizeRevision} onChange={event => {
          const input = event.target;
          if (input instanceof HTMLInputElement && ['width', 'height'].includes(input.name)) {
            setCustomSize(true);
          }
        }}>
          {num('width', '宽度 px', width, 16, 8192)}
          {num('height', '高度 px', height, 16, 8192)}
          {engine === 'CYCLES' ? (
            <>
              {num('samples', '最大采样', samples, 1, 1024)}
              {num('threshold', '噪点阈值', preset ? 0.01 : 0.02, 0, 1, 0.001)}
              {num('bounces', '反弹次数', 8, 0, 64)}
              <label>
                降噪
                <input name="denoise" type="checkbox" defaultChecked />
              </label>
              <label title="缩小像素滤波范围，降噪时使用材质颜色和法线辅助保留纹理">
                保留材质细节
                <input name="fineDetail" type="checkbox" defaultChecked />
              </label>
            </>
          ) : (
            num('taa', '抗锯齿采样', taa, 1, 256)
          )}
        </div>
        {engine === 'CYCLES' && (
          <label>
            设备
            <select name="device">
              <option value="AUTO">自动</option>
              <option>CPU</option>
              {Object.keys(devices ?? {})
                .filter((k) => !['CPU', 'EEVEE'].includes(k))
                .map((k) => (
                  <option key={k}>{k}</option>
                ))}
            </select>
          </label>
        )}
        <label>
          色彩管理
          <select name="tone" value={tone} onChange={event => setTone(event.target.value)}>
            <option value="Khronos PBR Neutral">PBR 中性</option>
            <option>AgX</option>
            <option>Standard</option>
            <option>Filmic</option>
          </select>
        </label>
        {neutral && <div key={mode}>
          {num('whiteBalance', '白平衡 K', mode === 'mixed' ? 5400 : 6500, 1800, 10000, 50)}
        </div>}
        {diagnostics && <>
        <label>
          调试 .blend
          <input name="debug" type="checkbox" />
        </label>
        <h3>Runtime · {status?.version ?? '连接中'}</h3>
        <small>
          {devices ? Object.keys(devices).join(' · ') : '首次使用自动安装并检测'}
          {devices && !devices.EEVEE ? ' · Eevee 不可用，请用 Cycles' : ''}
        </small>
        <button
          type="button"
          disabled={detecting || status?.checking}
          onClick={async () => {
            check(true);
            await run('status', 'POST');
            check(false);
          }}
        >
          {detecting || status?.checking ? '正在检测…' : '校验并检测设备'}
        </button>
        </>}
        </details>
        <button className="treStart" disabled={(mode === 'lamps' && useIndoor && (!fixtures.length || !brightness)) || !ready || !!busy || !status || detecting || status.checking}>
          开始渲染
        </button>
        {jobs.length > 0 && <details className="tre-history"><summary>渲染记录 · {jobs.length}</summary>
        {jobs.map((j) => (
          <button
            type="button"
            key={j.id}
            aria-pressed={j.id === id}
            onClick={() => {
              select(j.id);
              fail('');
            }}
          >
            {j.state === 'COMPLETED' && <Picture path={j.id + '/thumb'} alt="缩略图" />}
            {j.settings.indoorPreset !== undefined && <small>{moods[j.settings.indoorPreset]?.name}</small>}
            {states[j.state]} · {j.settings.width} × {j.settings.height}
            <small>{new Date(j.start).toLocaleString()}</small>
          </button>
        ))}
        </details>}

      </div>
      <div className="treBottom">
        <output>{busy || (status?.checking ? '正在准备渲染' : chosen ? states[chosen.state] : status ? '就绪' : '正在连接')}</output>
        {chosen && (
          <>
            {!chosen.end && chosen.sample}　
            {Math.floor(((chosen.end ?? Date.now()) - chosen.start) / 1000)} 秒
            {!chosen.end && (
              <button type="button" onClick={() => run(chosen.id + '/cancel', 'POST')}>
                取消渲染
              </button>
            )}
          </>
        )}
      </div>
    </form>
  );
}

export function RenderGallery() {
  const [jobs,setJobs] = useState<Job[]>([]);
  const [notice,setNotice] = useState('正在读取作品…');
  useEffect(()=>{
    let active = true;
    request('jobs').then(r=>r.json()).then((all:Job[])=>{
      if (!active) return;
      setJobs(all.filter(job=>job.state==='COMPLETED'));
      setNotice('暂无已完成的渲染作品。');
    }).catch(()=>{if(active) setNotice('无法读取作品，请检查本地 TRE 渲染服务。')});
    return ()=>{active=false};
  },[]);
  return jobs.length ? <div className="asset-grid">{jobs.map(job=>
    <figure key={job.id}><Picture path={job.id+'/thumb'} alt="渲染缩略图"/>
      <figcaption>{job.project?.name} · {job.settings.width} × {job.settings.height}</figcaption>
    </figure>)}</div> : <p role="status">{notice}</p>;
}
