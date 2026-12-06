import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { _internal, clipFrameTicks, clipTickSpan, reverseSetTicks, type Quat } from '@core/anim/xedit';
import { reverseEvents, reversedText } from '@core/anim/reverse-clip';
import { bakeClip } from '@core/anim/bake';
import type { ClipDef } from '@core/model/project';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const BOB = path.join(INSTALL, 'media/anims_X/Bob');
const haveInstall = fs.existsSync(path.join(BOB, 'Bob_Reload_Rifle_Load.x'));

const rotAt = (text: string, bone: string, tick: number): Quat => {
  const { iterBoneKeyBlocks, parseBodyKeys, sampleKeys, findSetSpan, slerpVals, R_KEY_FULL_SRC } = _internal;
  const [bs, be] = iterBoneKeyBlocks(text, findSetSpan(text, null), bone, 'R').next().value as [number, number];
  return sampleKeys(parseBodyKeys(text.slice(bs, be), R_KEY_FULL_SRC), tick, slerpVals) as Quat;
};
const deg = (a: Quat, b: Quat) => 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))) * 57.2958;

describe.skipIf(!haveInstall)('playing a clip backwards', () => {
  const load = fs.readFileSync(path.join(BOB, 'Bob_Reload_Rifle_Load.x'), 'latin1');
  const back = reverseSetTicks(load).text;
  const [lo, hi] = clipTickSpan(load);

  it('keeps the span and mirrors each pose across it', () => {
    expect(clipTickSpan(back)).toEqual([lo, hi]);
    for (const bone of ['Bip01_L_Hand', 'Bip01_R_Forearm', 'Bip01_Spine1', 'Bip01_Prop2']) {
      for (const f of [0, 0.2, 0.5, 0.83, 1]) {
        const t = Math.round(lo + (hi - lo) * f);
        expect(deg(rotAt(back, bone, t), rotAt(load, bone, lo + hi - t))).toBeLessThan(0.05);
      }
    }
  });

  it('reverses the reload as edited, not the clip it started from', () => {
    const clip: ClipDef = {
      id: 'c', animName: 'Bob_T_load', lengthSeconds: 1, events: [],
      source: { kind: 'baseDelta', baseClip: 'Bob_Reload_Rifle_Load', baseFrom: 'vanilla', deltas: { Bip01_L_Hand: { rot: [30, 0, 0], pos: [0, 0, 0] } }, order: 'XYZ', mode: 'post' },
    };
    const read = (n: string) => (n === 'Bob_Reload_Rifle_Load' ? load : null);
    const edited = bakeClip(clip, load).text, rev = reversedText(clip, read, 'Bob_T_unload_fromreload')!;
    expect(rev).toContain('AnimationSet Bob_T_unload_fromreload');
    const t = Math.round(lo + (hi - lo) * 0.3);
    expect(deg(rotAt(rev, 'Bip01_L_Hand', t), rotAt(edited, 'Bip01_L_Hand', lo + hi - t))).toBeLessThan(0.05);
    expect(deg(rotAt(rev, 'Bip01_L_Hand', t), rotAt(load, 'Bip01_L_Hand', lo + hi - t))).toBeGreaterThan(20);
  });

  it('gives back the original when reversed twice', () => {
    const twice = reverseSetTicks(back).text;
    for (const t of clipFrameTicks(load)) expect(deg(rotAt(twice, 'Bip01_L_Hand', t), rotAt(load, 'Bip01_L_Hand', t))).toBeLessThan(0.01);
  });
});

describe('events played backwards', () => {
  it('takes the magazine off where the reload puts it on, and hands back what was held before', () => {
    const out = reverseEvents([
      { event: 'gwPartToHand', timePc: 0.2, value: 'M.Old' },
      { event: 'gwSetProp', timePc: 0.3, value: '' },
      { event: 'gwSetProp', timePc: 0.5, value: 'M.New' },
      { event: 'gwPartToGun', timePc: 0.7, value: 'M.New' },
      { event: 'changeWeaponSprite', timePc: 0.1, value: 'M.Open' },
    ]);
    expect(out).toEqual([
      { event: 'gwPartToHand', timePc: 0.3, value: 'M.New' },
      { event: 'gwSetProp', timePc: 0.5, value: '' },
      { event: 'gwSetProp', timePc: 0.7, value: 'M.Old' },
      { event: 'gwPartToGun', timePc: 0.8, value: 'M.Old' },
      { event: 'changeWeaponSprite', timePc: 0.9, value: 'original' },
    ]);
  });

  it('moves an event at the end to the start', () => {
    expect(reverseEvents([{ event: 'playReloadSound', time: 'End', value: 'load' }])).toEqual([{ event: 'playReloadSound', timePc: 0, value: 'load' }]);
  });
});
