import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { THREE } from '../src/render/three-core';
import { ClipPose, type MixerLike } from '../src/viewport/clip-pose';
import { editTickOf, snapTick as gridSnap } from '../core/anim/pose-edit';
import { clipFrameTicks, clipTickSpan, ticksPerSecond } from '../core/anim/xedit';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const have = fs.existsSync(ANIMS);
const read = (n: string) => fs.readFileSync(path.join(ANIMS, `${n}.x`), 'latin1');

const CLIPS = [
  'Bob_Reload_Rifle_Load', 'Bob_Reload_Rifle_Rack', 'Bob_IdleRifle',
  'Bob_IdleAimRifle', 'Bob_IdleAimRifle_Down', 'Bob_AttackRifle', 'Bob_RunRifle',
];

function storedLengthSeconds(text: string, name: string): number {
  const tps = ticksPerSecond(text) || 4800;
  const frames = clipFrameTicks(text, name);
  const span = frames[frames.length - 1] - frames[0];
  return Math.max(0.05, Math.round((span / tps) * 1000) / 1000);
}

function ported(name: string, duration: number) {
  const root = new THREE.Object3D();
  const rigs: MixerLike & { t: number } = {
    t: 0,
    clip: { clip: { duration, tracks: [] } },
    bodyRig: () => ({ root }),
    setTime(v: number) { this.t = v; },
    time() { return this.t; },
    duration: () => duration,
  };
  return { pose: new ClipPose({ rigs, editText: read(name), editSetName: () => name }), rigs };
}

describe.skipIf(!have)('tick mapping: ported vs hand-rolled', () => {
  it.each(CLIPS)('%s: the stored lengthSeconds is a rounded span', (name) => {
    const text = read(name);
    const tps = ticksPerSecond(text) || 4800;
    const [lo, hi] = clipTickSpan(text, name);
    const stored = storedLengthSeconds(text, name);
    const exact = (hi - lo) / tps;
    const drift = Math.abs(stored * tps - (hi - lo));
    console.log(`  ${name}: span ${hi - lo}, exact ${exact.toFixed(6)}s, stored ${stored}s, end drifts ${drift.toFixed(2)} ticks`);
    expect(stored).toBeGreaterThan(0);
  });

  it.each(CLIPS)('%s: both mappings agree on where the playhead is, within a tick', (name) => {
    const text = read(name);
    const [lo, hi] = clipTickSpan(text, name);
    const stored = storedLengthSeconds(text, name);
    const DUR = 2;
    const { pose, rigs } = ported(name, DUR);

    let worst = 0;
    for (let i = 0; i <= 40; i++) {
      const t01 = i / 40;
      rigs.t = t01 * DUR;
      const theirs = pose.currentTick();
      const mine = editTickOf(t01, stored);
      worst = Math.max(worst, Math.abs(theirs - mine));
    }
    console.log(`  ${name}: worst playhead disagreement ${worst} ticks (span ${hi - lo})`);
    expect(worst, `${name}: the two mappings place the playhead differently`).toBeLessThanOrEqual(2);
  });

  it.each(CLIPS)('%s: both snap a tick to the same frame', (name) => {
    const text = read(name);
    const stored = storedLengthSeconds(text, name);
    const frames = Math.max(2, Math.round(stored * 30));
    const { pose } = ported(name, 2);
    const real = clipFrameTicks(text, name);

    let worst = 0;
    for (const f of real) worst = Math.max(worst, Math.abs(pose.snapTick(f) - gridSnap(f, stored, frames)));
    console.log(`  ${name}: worst snap disagreement ${worst} ticks over ${real.length} frames`);
    expect(worst, `${name}: a key written by one lands off the frame the other reads`).toBeLessThanOrEqual(2);
  });
});
