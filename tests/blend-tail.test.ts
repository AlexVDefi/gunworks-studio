import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { _internal, blendTailToPose, clipTickSpan, type Quat } from '@core/anim/xedit';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const BOB = path.join(INSTALL, 'media/anims_X/Bob');
const haveInstall = fs.existsSync(path.join(BOB, 'Bob_IdleAimRifle.x'));
const read = (name: string) => fs.readFileSync(path.join(BOB, `${name}.x`), 'latin1');

const rotAt = (text: string, bone: string, tick: number): Quat => {
  const { iterBoneKeyBlocks, parseBodyKeys, sampleKeys, findSetSpan, slerpVals, R_KEY_FULL_SRC } = _internal;
  const [bs, be] = iterBoneKeyBlocks(text, findSetSpan(text, null), bone, 'R').next().value as [number, number];
  return sampleKeys(parseBodyKeys(text.slice(bs, be), R_KEY_FULL_SRC), tick, slerpVals) as Quat;
};
const deg = (a: Quat, b: Quat) => 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))) * 57.2958;
const ARM = ['Bip01_L_UpperArm', 'Bip01_L_Forearm', 'Bip01_L_Hand', 'Bip01_R_UpperArm', 'Bip01_R_Forearm', 'Bip01_R_Hand', 'Bip01_Prop1'];

describe.skipIf(!haveInstall)('easing a clip into a pose', () => {
  const rack = read('Bob_Reload_DBShotgun_Rack'), aim = read('Bob_IdleAimRifle');
  const out = blendTailToPose(rack, aim, 0.5).text;
  const [, end] = clipTickSpan(rack);

  it('ends on the pose it eases into', () => {
    for (const bone of ARM) expect(deg(rotAt(out, bone, end), rotAt(aim, bone, 0))).toBeLessThan(0.5);
    expect(ARM.some((bone) => deg(rotAt(rack, bone, end), rotAt(aim, bone, 0)) > 30)).toBe(true);
  });

  it('leaves the clip alone before the eased part', () => {
    const before = end - 0.5 * 4800 - 160;
    for (const bone of ARM) expect(deg(rotAt(out, bone, before), rotAt(rack, bone, before))).toBeLessThan(0.01);
    expect(clipTickSpan(out)).toEqual(clipTickSpan(rack));
  });
});
