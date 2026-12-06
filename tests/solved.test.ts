import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { bakeClip, withoutPose } from '@core/anim/bake';
import { sampleSolved, solvedSig, solvedState } from '@core/anim/solved';
import { eulerToQuat, qconj, qmul, xDeltaToApp, _internal as xeditInternals } from '@core/anim/xedit';
import type { BoneKey, ClipDef, HoldTrack, SolvedKey } from '@core/model/project';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const haveInstall = fs.existsSync(ANIMS);

type Source = Extract<ClipDef['source'], { kind: 'baseDelta' }>;
const clipOf = (source: Partial<Source> = {}): ClipDef => ({
  id: 'c1',
  animName: 'Bob_Reload_Rifle_Load',
  lengthSeconds: 2,
  events: [],
  source: { kind: 'baseDelta', baseClip: 'Bob_Reload_Rifle_Load', baseFrom: 'vanilla', deltas: {}, order: 'XYZ', mode: 'post', ...source },
});
const src = (c: ClipDef) => c.source as Source;
const key = (tick: number, rx: number): BoneKey => ({ tick, rot: [rx, 0, 0], pos: [0, 0, 0] });
const skey = (tick: number, rx: number): SolvedKey => ({ tick, q: eulerToQuat(rx, 0, 0, 'XYZ'), pos: [0, 0, 0] });

describe('solvedSig', () => {
  it('ignores the order bones and keys were written in', () => {
    const a = { baseClip: 'B', keyframes: { Bip01_R_Hand: [key(0, 0), key(10, 5)], Bip01_L_Hand: [key(3, 1)] } };
    const b = { baseClip: 'B', keyframes: { Bip01_L_Hand: [key(3, 1)], Bip01_R_Hand: [key(10, 5), key(0, 0)] } };
    expect(solvedSig(a)).toBe(solvedSig(b));
  });

  it('changes with the keys and the base', () => {
    const base = { baseClip: 'B', keyframes: { Bip01_R_Hand: [key(0, 0), key(10, 5)] } };
    const sig = solvedSig(base);
    expect(solvedSig({ ...base, keyframes: { Bip01_R_Hand: [key(0, 0), key(10, 6)] } })).not.toBe(sig);
    expect(solvedSig({ ...base, baseClip: 'C' })).not.toBe(sig);
  });

  it('changes with a freeze, which changes the base pose the limbs were solved against', () => {
    const base = { baseClip: 'B', keyframes: { Bip01_R_Hand: [key(0, 0), key(10, 5)] } };
    expect(solvedSig({ ...base, freezeAt: 4000 })).not.toBe(solvedSig(base));
    expect(solvedSig({ ...base, freezeAt: 4000 })).not.toBe(solvedSig({ ...base, freezeAt: 4800 }));
    expect(solvedSig({ ...base, freezeAt: null })).toBe(solvedSig(base));
  });

  it('survives a retime or a trim, which move neither the keys nor the base on its own clock', () => {
    const c = clipOf({ keyframes: { Bip01_R_Hand: [key(0, 0), key(10, 5)] } });
    const sig = solvedSig(src(c));
    const retimed: Source = { ...src(c), lengthScale: 1.5, clipEnd: 900 };
    expect(solvedSig(retimed)).toBe(sig);
  });
});

describe('holds in the signature', () => {
  const hold = (w: number): HoldTrack => ({ hand: 'Bip01_L_Hand', f: [1, 1, 1, 1], keys: [{ t: 0, w, p: [0.1, 0, 0], q: [1, 0, 0, 0] }] });
  it('changes when a hold changes, since the held arm is part of the solve', () => {
    const base = { baseClip: 'B', keyframes: {} };
    expect(solvedSig({ ...base, holds: [hold(1)] })).not.toBe(solvedSig(base));
    expect(solvedSig({ ...base, holds: [hold(1)] })).not.toBe(solvedSig({ ...base, holds: [hold(0.5)] }));
  });
  it('treats a live hold with no solve as stale, even with no keys at all', () => {
    expect(solvedState(src(clipOf({ holds: [hold(1)] })))).toBe('stale');
    expect(solvedState(src(clipOf({ holds: [hold(0)] })))).toBe('none');
  });
  it('leaves the holds out of the preview bake, which the engine shows live', () => {
    expect(src(withoutPose(clipOf({ holds: [hold(1)] }))).holds).toBeUndefined();
  });
});

describe('solvedState', () => {
  it('needs no solve with nothing posed', () => {
    expect(solvedState(src(clipOf({})))).toBe('none');
  });

  it('needs a solve for any key, since a key above the hand moves the gun with it', () => {
    expect(solvedState(src(clipOf({ keyframes: { Bip01_Spine1: [key(0, 3)] } })))).toBe('stale');
  });

  it('is stale when a limb is keyed and nothing was solved', () => {
    expect(solvedState(src(clipOf({ keyframes: { Bip01_R_Forearm: [key(0, 3)] } })))).toBe('stale');
  });

  it('is fresh only while the signature matches the keys', () => {
    const keyframes = { Bip01_R_Forearm: [key(0, 3)] };
    const fresh = clipOf({ keyframes, solved: { sig: solvedSig({ baseClip: 'Bob_Reload_Rifle_Load', keyframes }), bones: {} } });
    expect(solvedState(src(fresh))).toBe('fresh');
    expect(solvedState({ ...src(fresh), keyframes: { Bip01_R_Forearm: [key(0, 4)] } })).toBe('stale');
  });
});

describe('sampleSolved', () => {
  const keys = [skey(0, 0), skey(100, 40), skey(200, 0)];
  it('returns a solved frame exactly', () => {
    expect(sampleSolved(keys, 100).q).toEqual(keys[1].q);
  });
  it('slerps between frames', () => {
    const q = sampleSolved(keys, 50).q, want = eulerToQuat(20, 0, 0, 'XYZ');
    q.forEach((v, i) => expect(v).toBeCloseTo(want[i], 9));
  });
  it('holds flat outside the solved range', () => {
    expect(sampleSolved(keys, -10).q).toEqual(keys[0].q);
    expect(sampleSolved(keys, 999).q).toEqual(keys[2].q);
  });
});

describe('withoutPose', () => {
  it('drops the keys and the solve, which the engine shows live', () => {
    const c = clipOf({ keyframes: { Bip01_R_Hand: [key(0, 3)] }, solved: { sig: 'x', bones: {} }, lengthScale: 1.2 });
    const s = src(withoutPose(c));
    expect(s.keyframes).toBeUndefined();
    expect(s.solved).toBeUndefined();
    expect(s.lengthScale).toBe(1.2);
  });
});

describe.skipIf(!haveInstall)('baking a solved pose', () => {
  const base = () => fs.readFileSync(path.join(ANIMS, 'Bob_Reload_Rifle_Load.x'), 'latin1');
  const rotKeys = (text: string, bone: string) => {
    const span = xeditInternals.findSetSpan(text, null);
    const out: Array<[number, number[]]> = [];
    for (const [s, e] of xeditInternals.iterBoneKeyBlocks(text, span, bone, 'R')) {
      for (const k of xeditInternals.parseBodyKeys(text.slice(s, e), xeditInternals.R_KEY_FULL_SRC)) out.push([k[0] as number, k[1] as number[]]);
    }
    return out;
  };
  const ticksOf = (bone: string) => {
    const t = rotKeys(base(), bone).map(([tick]) => tick);
    return [t[0], t[Math.floor(t.length / 2)], t[t.length - 1]];
  };

  it('ships the solved limb instead of its own keys, and matches the keys it stands for', () => {
    const bone = 'Bip01_R_Forearm';
    const [a, m, b] = ticksOf(bone);
    const keyframes = { [bone]: [key(a, 0), key(m, 5), key(b, 0)] };
    const solved = { sig: solvedSig({ baseClip: 'Bob_Reload_Rifle_Load', keyframes }), bones: { [bone]: [skey(a, 0), skey(m, 30), skey(b, 0)] } };

    const fromSolve = bakeClip(clipOf({ keyframes, solved }), base());
    const linear = (k: BoneKey): BoneKey => ({ ...k, interp: 'linear' });
    const fromKeys = bakeClip(clipOf({ keyframes: { [bone]: [key(a, 0), key(m, 30), key(b, 0)].map(linear) } }), base());

    expect(fromSolve.bones.find((r) => r.bone === bone)?.solved).toBe(true);
    expect(fromSolve.warnings).toEqual([]);
    const want = new Map(rotKeys(fromKeys.text, bone));
    const got = rotKeys(fromSolve.text, bone);
    expect(got.length).toBeGreaterThan(3);
    for (const [t, q] of got) {
      expect(want.has(t)).toBe(true);
      q.forEach((v, c) => expect(v).toBeCloseTo(want.get(t)![c], 5));
    }
  });

  it('bakes a limb bone the IK moved even though the user never keyed it', () => {
    const [a, m, b] = ticksOf('Bip01_R_UpperArm');
    const keyframes = { Bip01_R_Hand: [key(a, 0), key(m, 10), key(b, 0)] };
    const solved = { sig: solvedSig({ baseClip: 'Bob_Reload_Rifle_Load', keyframes }), bones: { Bip01_R_UpperArm: [skey(a, 0), skey(m, 12), skey(b, 0)] } };
    const out = bakeClip(clipOf({ keyframes, solved }), base());
    expect(out.bones.find((r) => r.bone === 'Bip01_R_UpperArm')?.solved).toBe(true);
    expect(out.bones.find((r) => r.bone === 'Bip01_R_Hand')?.solved).toBeUndefined();
  });

  it('falls back to the keys, and says so, when the solve no longer matches them', () => {
    const bone = 'Bip01_R_Forearm';
    const [a, m, b] = ticksOf(bone);
    const keyframes = { [bone]: [key(a, 0), key(m, 5), key(b, 0)] };
    const out = bakeClip(clipOf({ keyframes, solved: { sig: 'old', bones: { [bone]: [skey(a, 0), skey(m, 30), skey(b, 0)] } } }), base());
    expect(out.bones.find((r) => r.bone === bone)?.solved).toBeUndefined();
    expect(out.warnings.join(' ')).toMatch(/since the preview last solved/);
    const plain = bakeClip(clipOf({ keyframes }), base());
    expect(out.text).toBe(plain.text);
  });

  it('bakes a key as the app-space delta the preview shows, not the raw numbers', () => {
    const bone = 'Bip01_R_Hand';
    const [a, m, b] = ticksOf(bone);
    const out = bakeClip(clipOf({ keyframes: { [bone]: [key(a, 0), { tick: m, rot: [10, 35, 25], pos: [0, 0, 0] }, key(b, 0)] } }), base());
    const at = (text: string) => rotKeys(text, bone).find(([t]) => t === m)![1] as [number, number, number, number];
    const dx = qconj(qmul(at(out.text), qconj(at(base()))));
    const app = xDeltaToApp(dx), want = eulerToQuat(10, 35, 25, 'XYZ');
    const sign = Math.sign(app[0] * want[0] + app[1] * want[1] + app[2] * want[2] + app[3] * want[3]);
    app.forEach((v, i) => expect(v * sign).toBeCloseTo(want[i], 4));
  });

  it('freezes the base before the edits, and keeps the freeze in the preview bake', () => {
    const bone = 'Bip01_R_UpperArm';
    const keys = rotKeys(base(), bone), ticks = keys.map(([t]) => t);
    const from = ticks[Math.floor(ticks.length / 2)];
    const frozen = bakeClip(withoutPose(clipOf({ freezeAt: from, keyframes: { [bone]: [key(0, 10)] } })), base()).text;
    const after = rotKeys(frozen, bone).filter(([t]) => t >= from);
    const held = after[0][1];
    after.forEach(([, q]) => q.forEach((v, i) => expect(v).toBeCloseTo(held[i], 6)));
    const before = rotKeys(frozen, bone).filter(([t]) => t < from);
    expect(before.some(([, q]) => q.some((v, i) => Math.abs(v - held[i]) > 1e-3))).toBe(true);
  });

  it('bakes a preview without the pose, so the engine does not apply it a second time', () => {
    const bone = 'Bip01_R_Forearm';
    const [a, m, b] = ticksOf(bone);
    const posed = clipOf({ keyframes: { [bone]: [key(a, 0), key(m, 30), key(b, 0)] } });
    expect(bakeClip(withoutPose(posed), base()).text).toBe(bakeClip(clipOf(), base()).text);
  });
});
