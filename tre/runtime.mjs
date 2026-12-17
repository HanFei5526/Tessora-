import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { copyFile, mkdir, rename, rm, readdir, readFile, writeFile, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
const run = promisify(execFile);
export const version = '4.5.3';
const name = 'blender-' + version + '-windows-x64';
const expected = '6b657c8bdd3a7b65b07b9e1ae17eb4be7dd4aa23121da7f3d3354fc2551330a7';
export const home = join(process.env.LOCALAPPDATA || '.', 'Tessora', 'TRE');
const folder = join(home, name),
  archive = join(home, 'blender-' + version + '.zip');
export const flags = ['--background', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1'];
export function workerEnv() {
  const keys = [
    'SystemRoot',
    'WINDIR',
    'USERPROFILE',
    'LOCALAPPDATA',
    'APPDATA',
    'TEMP',
    'TMP',
    'PROGRAMDATA',
    'PROGRAMFILES',
    'PROCESSOR_ARCHITECTURE',
    'NUMBER_OF_PROCESSORS',
    'COMSPEC',
  ];
  const env = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  return { ...env, PATH: join(process.env.SystemRoot, 'System32') };
}
async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
// Same complete extracted inventory on two independent installs. Excludes generated Python bytecode.
const manifestHash = 'e5232779226128dc53d80bc6420c01f409c3aa65d6b1a8d3eba859ad9794759a';
const verified = (data) => createHash('sha256').update(data).digest('hex') === manifestHash;
async function inventory(root) {
  const files = {};
  const paths = (await readdir(root, { recursive: true })).sort();
  for (let i = 0; i < paths.length; i += 24) {
    await Promise.all(
      paths.slice(i, i + 24).map(async (path) => {
        const file = join(root, path),
          stat = await lstat(file);
        if (stat.isSymbolicLink()) throw Error(path);
        if (stat.isFile()) {
          if (path.endsWith('.pyc') && path.includes('__pycache__')) await rm(file);
          else files[path] = await digest(file);
        }
      }),
    );
  }
  return JSON.stringify(files, Object.keys(files).sort());
}
async function locate() {
  if (process.platform !== 'win32' || process.arch !== 'x64' || !process.env.LOCALAPPDATA)
    throw Error('TRE 目前仅支持 Windows x64');
  await mkdir(home, { recursive: true });
  const manifest = folder + '.json';
  const valid = await readFile(manifest, 'utf8')
    .then(async (data) => verified(data) && data === (await inventory(folder)))
    .catch(() => false);
  if (!valid) {
    const temp = join(home, randomUUID());
    await mkdir(temp);
    try {
      if ((await digest(archive).catch(() => '')) !== expected) {
        const zip = join(temp, 'download.zip');
        const bundled = fileURLToPath(new URL('./blender-4.5.3.zip', import.meta.url));
        if (
          await lstat(bundled)
            .then((s) => s.isFile())
            .catch(() => false)
        )
          await copyFile(bundled, zip);
        else
          await run(join(process.env.SystemRoot, 'System32', 'curl.exe'), [
            '-q',
            '-fsSL',
            '--proto',
            '=https',
            '--retry',
            '2',
            '--max-time',
            '1800',
            '-o',
            zip,
            'https://download.blender.org/release/Blender4.5/' + name + '.zip',
          ]);
        if ((await digest(zip)) !== expected) throw Error('Runtime SHA256 校验失败');
        await rename(zip, archive);
      }
      await run(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', archive, '-C', temp]);
      const contents = await inventory(join(temp, name));
      if (!verified(contents)) throw Error('Runtime 文件清单或依赖不完整');
      await rename(folder, join(temp, 'old')).catch((e) => {
        if (e.code !== 'ENOENT') throw e;
      });
      await rename(join(temp, name), folder);
      await writeFile(manifest, contents);
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }
  const exe = join(folder, 'blender.exe');
  const { stdout } = await run(exe, ['--version'], { timeout: 30000, env: workerEnv() });
  if (
    !stdout.startsWith('Blender ' + version + ' ') &&
    !stdout.startsWith('Blender ' + version + '\n') &&
    !stdout.startsWith('Blender ' + version + '\r')
  )
    throw Error(stdout);
  return exe;
}
let pending;
export function runtime() {
  return (pending ??= locate().finally(() => {
    pending = undefined;
  }));
}
