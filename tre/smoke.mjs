import { runtime, flags, home } from './runtime.mjs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
const file = join(home, 'cube.png');
execFileSync(
  await runtime(),
  [
    ...flags,
    '--python-expr',
    `import bpy
s=bpy.context.scene
s.render.engine="CYCLES"
s.cycles.device="CPU"
s.cycles.samples=4
s.render.resolution_percentage=10
s.render.filepath=r"${file}"
bpy.ops.render.render(write_still=True)`,
  ],
  { stdio: 'inherit', timeout: 120000 },
);
if (readFileSync(file).subarray(1, 4).toString() !== 'PNG') throw Error(file);
