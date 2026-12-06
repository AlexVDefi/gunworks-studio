import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { OFFHAND_BONE, OFFHAND_PROP, PALM_GRIP, offhandOnWrist, palmOffhandProp, propRelative } from '../core/anim/palm-prop';
import { bakeClip } from '../core/anim/bake';
import { clipTickSpan } from '../core/anim/xedit';
import type { ClipDef } from '../core/model/project';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const have = fs.existsSync(ANIMS);
const read = (n: string) => fs.readFileSync(path.join(ANIMS, `${n}.x`), 'latin1');

const RELOAD = 'Bob_Reload_Rifle_Load';

const near = (a: number[], b: number[], eps = 1e-3) => a.every((v, i) => Math.abs(v - b[i]) < eps);
const sameRot = (a: number[], b: number[]) => near(a, b) || near(a, b.map((v) => -v));

function ticksOf(text: string, set: string, n = 6): number[] {
  const [lo, hi] = clipTickSpan(text, set);
  return Array.from({ length: n }, (_, i) => Math.round(lo + ((hi - lo) * i) / (n - 1)));
}

const clipOf = (over: Partial<ClipDef> = {}, keyframes: Record<string, unknown> = {}): ClipDef => ({
  id: 'c1', animName: 'Bob_MyReload', lengthSeconds: 2, events: [],
  source: { kind: 'baseDelta', baseClip: RELOAD, baseFrom: 'vanilla', deltas: {}, order: 'XYZ', mode: 'post', keyframes },
  ...over,
} as unknown as ClipDef);

describe.skipIf(!have)('the off-hand socket sits in the palm', () => {
  it('the grip constant is what vanilla Bob_Idle holds a left-hand item with', () => {
    const rel = propRelative(read('Bob_Idle'), 'Bob_Idle', OFFHAND_BONE, OFFHAND_PROP, 0);
    expect(near(rel.pos, PALM_GRIP.pos, 1e-4)).toBe(true);
    expect(sameRot(rel.rot, PALM_GRIP.rot)).toBe(true);
  });

  it('vanilla reloads key it on the wrist, which is the bug', () => {
    const text = read(RELOAD);
    const mid = ticksOf(text, RELOAD)[2];
    expect(Math.hypot(...propRelative(text, RELOAD, OFFHAND_BONE, OFFHAND_PROP, mid).pos)).toBeLessThan(0.005);
  });

  it('palming a reload puts it in the palm on every frame and leaves the gun alone', () => {
    const text = read(RELOAD);
    const out = palmOffhandProp(text, RELOAD).text;
    for (const t of ticksOf(text, RELOAD)) {
      const rel = propRelative(out, RELOAD, OFFHAND_BONE, OFFHAND_PROP, t);
      expect(near(rel.pos, PALM_GRIP.pos), `pos at ${t}`).toBe(true);
      expect(sameRot(rel.rot, PALM_GRIP.rot), `rot at ${t}`).toBe(true);
      const gunBefore = propRelative(text, RELOAD, 'Bip01_R_Hand', 'Bip01_Prop1', t);
      const gunAfter = propRelative(out, RELOAD, 'Bip01_R_Hand', 'Bip01_Prop1', t);
      expect(near(gunAfter.pos, gunBefore.pos, 1e-6)).toBe(true);
    }
  });

  it('a baked reload follows the EDITED left hand', () => {
    const keys = [
      { tick: 0, rot: [0, 0, 0], pos: [0, 0, 0] },
      { tick: 2000, rot: [0, 0, 40], pos: [0, 0, 0] },
    ];
    const baked = bakeClip(clipOf({}, { Bip01_L_Forearm: keys }), read(RELOAD));
    for (const t of [1000, 2000, 3000]) {
      const rel = propRelative(baked.text, 'Bob_MyReload', OFFHAND_BONE, OFFHAND_PROP, t);
      expect(near(rel.pos, PALM_GRIP.pos), `pos at ${t}`).toBe(true);
    }
  });

  it('a grip clip is left as the game ships it', () => {
    const text = read(RELOAD);
    const baked = bakeClip(clipOf({ gripClip: RELOAD }), text);
    const mid = ticksOf(text, RELOAD)[2];
    expect(Math.hypot(...propRelative(baked.text, 'Bob_MyReload', OFFHAND_BONE, OFFHAND_PROP, mid).pos)).toBeLessThan(0.005);
  });

  it('tells a socket nobody animated from one somebody placed', () => {
    expect(offhandOnWrist(read(RELOAD), RELOAD)).toBe(true);
    expect(offhandOnWrist(read('Bob_Idle'), 'Bob_Idle')).toBe(false);
  });

  it('leaves an authored off-hand socket where its author put it', () => {
    const authoredGrip = { pos: [0.05, 0.03, -0.04] as [number, number, number], rot: PALM_GRIP.rot };
    const authored = palmOffhandProp(read(RELOAD), RELOAD, authoredGrip).text;
    const baked = bakeClip(clipOf({}, {}), authored);
    const t = ticksOf(authored, RELOAD)[3];
    expect(near(propRelative(baked.text, 'Bob_MyReload', OFFHAND_BONE, OFFHAND_PROP, t).pos, authoredGrip.pos)).toBe(true);
  });

  it('a clip that never keys the socket gets a track of its own', () => {
    const text = read(RELOAD);
    const stripped = text.replace(/Animation\s*\{\s*\{\s*Bip01_Prop2\s*\}[\s\S]*?\n {1}\}/, '');
    expect(stripped).not.toBe(text);
    const out = palmOffhandProp(stripped, RELOAD).text;
    const t = ticksOf(text, RELOAD)[3];
    expect(near(propRelative(out, RELOAD, OFFHAND_BONE, OFFHAND_PROP, t).pos, PALM_GRIP.pos)).toBe(true);
  });
});
