import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  boneLanes, clearBone, clearBoneKey, editedBones, isIdentityKey, keyAt, pcOfTick, setBoneKey,
  tickOfPc, type Keyframes,
} from '@core/anim/pose-edit';
import { BONE_GROUPS, boneLabel, EDITABLE_BONES } from '@core/anim/bones';
import { DEFAULT_TICKS_PER_SECOND, _internal } from '@core/anim/xedit';
import type { Vec3 } from '@core/model/project';

const END = 4800;
const opts = { endTick: END };

describe('setBoneKey', () => {
  it('writes the edit at the frame you are on', () => {
    const kf = setBoneKey({}, 'Bip01_R_Hand', 2400, { rot: [10, 0, 0] }, opts);
    expect(keyAt(kf, 'Bip01_R_Hand', 2400).rot).toEqual([10, 0, 0]);
  });

  it('drops identity keys at BOTH ends on the first edit', () => {
    const kf = setBoneKey({}, 'Bip01_R_Hand', 2400, { rot: [10, 0, 0] }, opts);
    const ticks = kf.Bip01_R_Hand.map((k) => k.tick);
    expect(ticks).toEqual([0, 2400, END]);
    expect(isIdentityKey(kf.Bip01_R_Hand[0])).toBe(true);
    expect(isIdentityKey(kf.Bip01_R_Hand[2])).toBe(true);
  });

  it('does not add endpoints again on later edits', () => {
    let kf = setBoneKey({}, 'Bip01_R_Hand', 2400, { rot: [10, 0, 0] }, opts);
    kf = setBoneKey(kf, 'Bip01_R_Hand', 1200, { rot: [4, 0, 0] }, opts);
    expect(kf.Bip01_R_Hand.map((k) => k.tick)).toEqual([0, 1200, 2400, END]);
  });

  it('updates a key already at that tick rather than adding a second one', () => {
    let kf = setBoneKey({}, 'Bip01_R_Hand', 2400, { rot: [10, 0, 0] }, opts);
    kf = setBoneKey(kf, 'Bip01_R_Hand', 2400, { rot: [25, 0, 0] }, opts);
    expect(kf.Bip01_R_Hand.filter((k) => k.tick === 2400)).toHaveLength(1);
    expect(keyAt(kf, 'Bip01_R_Hand', 2400).rot).toEqual([25, 0, 0]);
  });

  it('keeps the other channel when only one is given', () => {
    let kf = setBoneKey({}, 'Bip01_R_Hand', 2400, { rot: [10, 0, 0] }, opts);
    kf = setBoneKey(kf, 'Bip01_R_Hand', 2400, { pos: [0, 0.2, 0] }, opts);
    expect(keyAt(kf, 'Bip01_R_Hand', 2400)).toMatchObject({ rot: [10, 0, 0], pos: [0, 0.2, 0] });
  });

  it('writes no endpoints when the first edit IS at an end', () => {
    const kf = setBoneKey({}, 'Bip01_R_Hand', 0, { rot: [10, 0, 0] }, opts);
    expect(kf.Bip01_R_Hand.map((k) => k.tick)).toEqual([0, END]);
    expect(keyAt(kf, 'Bip01_R_Hand', 0).rot).toEqual([10, 0, 0]);
  });

  it('leaves NO trace when the edit is undone back to nothing', () => {
    let kf = setBoneKey({}, 'Bip01_R_Hand', 2400, { rot: [10, 0, 0] }, opts);
    kf = setBoneKey(kf, 'Bip01_R_Hand', 2400, { rot: [0, 0, 0] }, opts);
    expect(editedBones(kf)).toEqual([]);
  });
});

describe('removing', () => {
  it('drops one key and keeps the rest', () => {
    let kf = setBoneKey({}, 'Bip01_R_Hand', 2400, { rot: [10, 0, 0] }, opts);
    kf = setBoneKey(kf, 'Bip01_R_Hand', 1200, { rot: [4, 0, 0] }, opts);
    kf = clearBoneKey(kf, 'Bip01_R_Hand', 1200);
    expect(kf.Bip01_R_Hand.map((k) => k.tick)).toEqual([0, 2400, END]);
  });

  it('drops the bone once only identity keys are left', () => {
    let kf = setBoneKey({}, 'Bip01_R_Hand', 2400, { rot: [10, 0, 0] }, opts);
    kf = clearBoneKey(kf, 'Bip01_R_Hand', 2400);
    expect(editedBones(kf)).toEqual([]);
  });

  it('forgets a bone outright', () => {
    const kf = setBoneKey({}, 'Bip01_R_Hand', 2400, { rot: [10, 0, 0] }, opts);
    expect(editedBones(clearBone(kf, 'Bip01_R_Hand'))).toEqual([]);
  });
});

describe('lanes', () => {
  it('positions keys as a fraction of the clip, the same mapping the prop track uses', () => {
    const kf: Keyframes = {
      Bip01_R_Hand: [
        { tick: 0, rot: [0, 0, 0] as Vec3, pos: [0, 0, 0] as Vec3 },
        { tick: 2400, rot: [10, 0, 0] as Vec3, pos: [0, 0, 0] as Vec3 },
        { tick: 4800, rot: [0, 0, 0] as Vec3, pos: [0, 0, 0] as Vec3 },
      ],
    };
    const [lane] = boneLanes(kf, 1, boneLabel);
    expect(lane.positions).toEqual([0, 0.5, 1]);
    expect(lane.label).toBe('Right arm: Hand');
  });
});

describe('frames to ticks', () => {
  it('round-trips to within one tick, which is as exact as a tick gets', () => {
    const seconds = 1.733;
    const t = tickOfPc(0.5, seconds);
    expect(Number.isInteger(t)).toBe(true);
    const oneTick = 1 / (seconds * 4800);
    expect(Math.abs(pcOfTick(t, seconds) - 0.5)).toBeLessThan(oneTick);
  });

  it('clamps rather than running off either end', () => {
    expect(tickOfPc(-1, 2)).toBe(0);
    expect(pcOfTick(99999999, 2)).toBe(1);
  });
});

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const haveInstall = fs.existsSync(ANIMS);
const read = (name: string) => fs.readFileSync(path.join(ANIMS, `${name}.x`), 'latin1');

describe.skipIf(!haveInstall)('the bone names are real', () => {
  it('every bone the UI offers is animated by a vanilla reload', () => {
    const text = read('Bob_Reload_Rifle_Load');
    const missing = EDITABLE_BONES.filter((bone) => {
      const rot = [..._internal.iterBoneKeyBlocks(text, [0, text.length], bone, 'R')];
      return rot.length === 0;
    });
    expect(missing).toEqual([]);
    expect(EDITABLE_BONES.length).toBeGreaterThan(8);
  });

  it('every group has a label and no bone is listed twice', () => {
    const all = BONE_GROUPS.flatMap((g) => g.bones.map((b) => b.bone));
    expect(new Set(all).size).toBe(all.length);
    for (const g of BONE_GROUPS) expect(g.label.length).toBeGreaterThan(0);
  });

  it('the whole vanilla Bob library declares 4800 ticks per second and starts at 0', () => {
    const files = fs.readdirSync(ANIMS).filter((f) => f.toLowerCase().endsWith('.x')).slice(0, 120);
    for (const f of files) {
      const text = fs.readFileSync(path.join(ANIMS, f), 'latin1');
      expect(/AnimTicksPerSecond\s*\{\s*(\d+)\s*;/.exec(text)?.[1]).toBe(String(DEFAULT_TICKS_PER_SECOND));
      const ticks = [...text.matchAll(/(\d+)\s*;\s*[34]\s*;/g)].map((m) => Number(m[1]));
      expect(Math.min(...ticks)).toBe(0);
    }
  }, 60_000);
});
