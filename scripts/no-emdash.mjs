import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const ROOTS = ['src', 'core', 'tests', 'scripts', 'src-tauri/src'];
const FILES = ['README.md', 'index.html', 'package.json', 'vite.config.ts'];
const EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts', '.css', '.md', '.json', '.rs', '.html']);
const BAD = new RegExp(`[${String.fromCharCode(0x2014, 0x2015)}]`, 'g');

const hits = [];
function scan(p) {
  let st;
  try { st = statSync(p); } catch { return; }
  if (st.isDirectory()) { for (const n of readdirSync(p)) scan(join(p, n)); return; }
  if (!EXTS.has(extname(p))) return;
  const lines = readFileSync(p, 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    let m;
    BAD.lastIndex = 0;
    while ((m = BAD.exec(line))) hits.push(`${p}:${i + 1}:${m.index + 1}`);
  });
}
for (const r of [...ROOTS, ...FILES]) scan(r);

if (hits.length) {
  console.error(`Found ${hits.length} em dash(es):`);
  for (const h of hits) console.error('  ' + h);
  process.exit(1);
}
console.log('no em dashes');
