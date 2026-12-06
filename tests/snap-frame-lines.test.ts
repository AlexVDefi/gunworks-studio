import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { THREE } from '../src/render/three-core';
import { ClipPose, type MixerLike } from '../src/viewport/clip-pose';
import { clipFrameTicks, clipTickSpan } from '../core/anim/xedit';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const have = fs.existsSync(ANIMS);
const read = (n: string) => fs.readFileSync(path.join(ANIMS, `${n}.x`), 'latin1');

const CLIPS = ['Bob_Reload_Rifle_Load', 'Bob_IdleRifle', 'Bob_IdleAimRifle', 'Bob_AttackRifle'];

function posed(name: string): ClipPose {
  const root = new THREE.Object3D();
  const rigs: MixerLike = {
    clip: { clip: { duration: 1, tracks: [] } },
    bodyRig: () => ({ root }),
    setTime() {}, time: () => 0, duration: () => 1,
  };
  return new ClipPose({ rigs, editText: read(name), editSetName: () => name });
}

describe.skipIf(!have)('snapping a tick to a frame line', () => {
  it.each(CLIPS)('%s: the ported engine always lands on a real frame', (name) => {
    const pose = posed(name);
    const [lo, hi] = clipTickSpan(read(name), name);
    const legal = new Set([...clipFrameTicks(read(name), name), lo, hi]);
    for (let t = lo; t <= hi; t += Math.max(1, Math.round((hi - lo) / 120))) {
      expect(legal.has(pose.snapTick(t)), `${name}: ${t} snapped off a frame line`).toBe(true);
    }
  });

  it.each(CLIPS)('%s: is keyed evenly, which is why the even grid has not broken yet', (name) => {
    const text = read(name);
    const ticks = clipFrameTicks(text, name);
    expect(ticks.length).toBeGreaterThan(2);
    const gaps = new Set(ticks.slice(1).map((v, i) => v - ticks[i]));
    expect([...gaps], `${name} is keyed unevenly, so the grid snap is no longer safe`).toHaveLength(1);
  });
});
