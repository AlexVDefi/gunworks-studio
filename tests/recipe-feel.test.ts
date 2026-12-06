import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { GUN_TYPE_RECIPES, vanillaFeel } from '@core/model/recipes';
import { emptyProject, gunFromRecipe } from '@core/model/defaults';
import { emitItemBlock } from '@core/emit/script-emit';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const WEAPONS = path.join(INSTALL, 'media/scripts/generated/items/weapon.txt');
const have = fs.existsSync(WEAPONS);

function vanillaItem(fullType: string): Record<string, string> {
  const name = fullType.split('.').pop()!;
  const text = fs.readFileSync(WEAPONS, 'latin1');
  const start = text.search(new RegExp(`item ${name}\\s*\\r?\\n`));
  const body = text.slice(start, text.indexOf('}', start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/^\s*(\w+)\s*=\s*([^,\r\n]*),?/gm)) out[m[1]] = m[2].trim();
  return out;
}

describe.skipIf(!have)('a recipe gun is held, carried and heard like its reference', () => {
  it.each(GUN_TYPE_RECIPES.map((r) => [r.id, r] as const))('%s', (_id, r) => {
    const ref = vanillaItem(r.reference);
    const feel = vanillaFeel(r);
    const lines = emitItemBlock(gunFromRecipe(r, emptyProject({ modId: 'T', name: 'T', author: 'me' }), { displayName: 'G' }).weapon);
    const emitted: Record<string, string> = {};
    for (const l of lines) { const m = /^\s*(\w+) = (.*),$/.exec(l); if (m) emitted[m[1]] = m[2]; }

    expect(ref.SwingSound, `${r.reference} parsed`).toBeTruthy();
    expect(emitted.SwingAnim).toBe(ref.SwingAnim ?? 'Rifle');
    for (const key of [...Object.keys(feel.raw), 'SwingSound', 'ClickSound', 'BreakSound', 'ShellFallSound', 'RackSound']) {
      if (key === 'SwingAnim' || !(key in ref)) continue;
      const numeric = ref[key] !== '' && Number.isFinite(Number(ref[key])) && Number.isFinite(Number(emitted[key]));
      if (numeric) expect(Number(emitted[key]), `${r.id} ${key}`).toBe(Number(ref[key]));
      else expect(emitted[key], `${r.id} ${key}`).toBe(ref[key]);
    }
  });
});
