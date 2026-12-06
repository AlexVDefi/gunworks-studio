import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { cleanBaseClip } from '../core/anim/clean-base';
import { gripClips } from '../core/anim/grip-catalog';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const have = fs.existsSync(ANIMS);

const read = (name: string): string | null => {
  const p = path.join(ANIMS, `${name}.x`);
  return fs.existsSync(p) ? fs.readFileSync(p, 'latin1') : null;
};

function despikedFor(name: string): number | null {
  const text = read(name);
  if (!text) return null;
  return cleanBaseClip(name, text).despiked;
}

const RELOADS = ['Bob_Reload_Rifle', 'Bob_Reload_Rifle_Load', 'Bob_Reload_Rifle_Rack'];
const HOLDS = gripClips('Rifle').filter((c) => !/reload/i.test(c));

describe.skipIf(!have)('cleanBaseClip across the two clip families', () => {
  it('finds the vanilla clips both editors build from', () => {
    for (const n of [...RELOADS, ...HOLDS]) {
      expect(read(n), `${n} should exist in the install`).not.toBeNull();
    }
  });

  it('reports what it changes on reload clips, which is what it was written for', () => {
    const counts = RELOADS.map((n) => [n, despikedFor(n)] as const);
    for (const [n, c] of counts) console.log(`  reload ${n}: ${c} prop keys despiked`);
    expect(counts.every(([, c]) => c !== null)).toBe(true);
  });

  it('leaves the hold clips ALONE, so it is not why the gun sits wrong in the grip editor', () => {
    const counts = HOLDS.map((n) => [n, despikedFor(n)] as const).filter(([, c]) => c !== null);
    expect(counts.length, 'the hold clips should be readable').toBeGreaterThan(10);
    for (const [n, c] of counts) {
      expect(c, `${n} carries the gun on Bip01_Prop1 and must not be despiked`).toBe(0);
    }
  });
});
