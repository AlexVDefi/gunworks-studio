import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { cleanBaseClip } from '../core/anim/clean-base';
import { bakeClip } from '../core/anim/bake';
import type { ClipDef } from '../core/model/project';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const have = fs.existsSync(ANIMS);
const read = (n: string) => fs.readFileSync(path.join(ANIMS, `${n}.x`), 'latin1');

function animatedBones(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/Animation\s*\w*\s*\{\s*\{\s*([A-Za-z0-9_]+)\s*\}/g)) out.push(m[1]);
  return out;
}

function clipDef(animName: string, baseClip: string): ClipDef {
  return {
    id: 'x', animName, lengthSeconds: 1, events: [],
    source: { kind: 'baseDelta', baseClip, baseFrom: 'cleanBase', deltas: {}, order: 'XYZ', mode: 'post' },
  } as unknown as ClipDef;
}

const RELOAD = 'Bob_Reload_Rifle_Load';
const HOLD = 'Bob_IdleRifle';

describe.skipIf(!have)('bake: grip family vs reload family', () => {
  it.each([RELOAD, HOLD])('%s: the stock clip animates a whole skeleton', (name) => {
    const bones = animatedBones(read(name));
    expect(bones.length, `${name} should animate a whole skeleton`).toBeGreaterThanOrEqual(40);
    expect(bones, `${name} should animate the arms`).toContain('Bip01_R_UpperArm');
    expect(bones).toContain('Bip01_L_UpperArm');
  });

  it.each([
    [RELOAD, 'Bob_Pack_load'],
    [HOLD, 'Bob_PackGrip_IdleRifle'],
  ])('%s: survives clean-base and bake with its body tracks intact', (stock, animName) => {
    const cleaned = cleanBaseClip(stock, read(stock));
    const baked = bakeClip(clipDef(animName, cleaned.cleanClip), cleaned.text);

    const before = animatedBones(read(stock));
    const after = animatedBones(baked.text);
    expect(after.length, `${stock}: bake dropped bones (${before.length} -> ${after.length})`).toBe(before.length);
    expect(after).toContain('Bip01_R_UpperArm');
    expect(after).toContain('Bip01_L_UpperArm');
  });

  it('both bakes name their AnimationSet what the ClipDef asked for', () => {
    for (const [stock, animName] of [[RELOAD, 'Bob_Pack_load'], [HOLD, 'Bob_PackGrip_IdleRifle']] as const) {
      const cleaned = cleanBaseClip(stock, read(stock));
      const baked = bakeClip(clipDef(animName, cleaned.cleanClip), cleaned.text);
      const sets = [...baked.text.matchAll(/AnimationSet\s+([A-Za-z0-9_]+)/g)].map((m) => m[1]);
      expect(sets, `${stock}: expected exactly one set, got ${sets.join(', ')}`).toEqual([animName]);
    }
  });
});
