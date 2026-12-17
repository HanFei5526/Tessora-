import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { runtime, home, flags, version, workerEnv } from './runtime.mjs';

export const reportPath = join(home, 'devices-' + version + '.json');
const probe = fileURLToPath(new URL('./device.py', import.meta.url));
export async function detect(verified) {
  const exe = verified ?? (await runtime());
  const report = { version, at: new Date(), available: {}, failed: {} };
  for (const type of ['CPU', 'OPTIX', 'CUDA', 'HIP', 'METAL', 'ONEAPI', 'EEVEE']) {
    try {
      const { stdout } = await promisify(execFile)(exe, [...flags, '--python', probe, '--', type], {
        timeout: 150000,
        windowsHide: true,
        env: workerEnv(),
      });
      const names = JSON.parse(stdout.match(/TRE_OK (\[.*\])/)[1]);
      report.available[type] = names;
    } catch (e) {
      report.failed[type] = [e.stdout, e.stderr, e.message].filter(Boolean).join(' ').slice(-500);
    }
  }
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  return report;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(await detect());
