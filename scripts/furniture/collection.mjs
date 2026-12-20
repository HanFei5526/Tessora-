// Geometry, slot order and dimensions come from the Blender collection (install.py).
// Rebuild arrangements only, preserving all previously assigned piece IDs.
import { readFileSync, writeFileSync } from 'node:fs';
import { arrange } from './sets.mjs';

const src = 'apps/web/src';
const pieces = JSON.parse(readFileSync(src + '/furniture-pieces.json', 'utf8'));
const styles = { bau: '包豪斯', creme: '法式奶油风', line: '现代简约', ming: '中国古典' };
const sets = Object.entries(styles).flatMap(([suffix, style]) => {
  const members = pieces.filter(p => p.style === style && p.id.endsWith('_' + suffix));
  if (new Set(members.map(p => p.id)).size !== 32) throw new Error(style);
  const groups = arrange(suffix, style, members);
  if (groups.length !== 30) throw new Error(style);
  return groups;
});
writeFileSync(src + '/furniture-sets.json', '[\n' + sets.map(s => '  ' + JSON.stringify(s)).join(',\n') + '\n]\n');
