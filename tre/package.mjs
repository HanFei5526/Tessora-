import { copyFile, mkdir, cp, readFile, writeFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { home, runtime, version } from './runtime.mjs';
const dest = resolve('dist', 'Tessora-TRE');
await runtime();
for (const entry of JSON.parse(await readFile('scripts/local-assets-lock.json', 'utf8'))) {
  const data = await readFile(join('apps/web/dist/local', entry.path));
  if (createHash('sha256').update(data).digest('hex') !== entry.sha256) throw Error(entry.path);
}
for (const sub of ['tre', 'apps/api', 'licenses']) await mkdir(join(dest, sub), { recursive: true });
const blender = join(home, 'blender-' + version + '-windows-x64');
await cp(join(blender, 'license'), join(dest, 'licenses', 'Blender'), { recursive: true });
await copyFile(join(blender, 'copyright.txt'), join(dest, 'licenses', 'Blender-copyright.txt'));
await copyFile('tre/README.md', join(dest, 'TRE.md'));
await cp('apps/web/dist', join(dest, 'apps/web/dist'), { recursive: true });
for (const path of [
  'tre/api.mjs',
  'tre/runtime.mjs',
  'tre/host.mjs',
  'tre/hardware.mjs',
  'tre/device.py',
  'tre/worker.py',
  'apps/api/copilot-gateway.mjs',
  'apps/api/deepseek.mjs',
]) {
  await copyFile(path, join(dest, path));
}
const archive = 'blender-' + version + '.zip';
await copyFile(join(home, archive), join(dest, 'tre', archive));
await copyFile(process.execPath, join(dest, 'node.exe'));
const curl = join(process.env.SystemRoot, 'System32', 'curl.exe');
execFileSync(curl, [
  '-q',
  '-fsSL',
  '--proto',
  '=https',
  '--retry',
  '2',
  '-o',
  join(dest, 'licenses', 'NODE-LICENSE'),
  'https://raw.githubusercontent.com/nodejs/node/' + process.version + '/LICENSE',
]);
const packages = JSON.parse(await readFile('package-lock.json', 'utf8')).packages;
const inventory = [];
for (const [path, info] of Object.entries(packages)) {
  if (!path.startsWith('node_modules/') || info.dev || info.link) continue;
  inventory.push([path, info.version, info.license]);
  for (const name of await readdir(path).catch(() => [])) {
    if (/^(LICENSE|COPYING|NOTICE)(\..*)?$/i.test(name))
      await copyFile(join(path, name), join(dest, 'licenses', path.replaceAll('/', '-') + '-' + name));
  }
}
await writeFile(join(dest, 'licenses', 'inventory.json'), JSON.stringify(inventory, null, 2));
await writeFile(
  join(dest, 'Tessora.cmd'),
  [
    '@echo off',
    'cd /d "%~dp0"',
    'start "" /b "%~dp0node.exe" "%~dp0tre\\host.mjs"',
    'timeout /t 2 /nobreak >nul',
    'start "" http://127.0.0.1:5628/',
    '',
  ].join('\r\n'),
);
console.log(dest);
