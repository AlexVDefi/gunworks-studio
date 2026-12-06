import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { THREE } from '../src/render/three-core';
import { ClipPose, type MixerLike } from '../src/viewport/clip-pose';
import { clipTickSpan } from '../core/anim/xedit';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const have = fs.existsSync(ANIMS);

const readClip = (name: string): string => fs.readFileSync(path.join(ANIMS, `${name}.x`), 'latin1');

function fakeMixer(duration: number): MixerLike & { t: number } {
  const root = new THREE.Object3D();
  return {
    t: 0,
    clip: { clip: { duration, tracks: [] } },
    bodyRig: () => ({ root }),
    setTime(v: number) { this.t = v; },
    time() { return this.t; },
    duration() { return duration; },
  };
}

function poseFor(clipName: string, duration = 2) {
  const text = readClip(clipName);
  const mixer = fakeMixer(duration);
  const host = { rigs: mixer, editText: text as string | null, editSetName: () => clipName };
  return { pose: new ClipPose(host), mixer, host, text };
}

describe.skipIf(!have)('ClipPose timeline, ported from CharacterEngine', () => {
  const CLIP = 'Bob_Reload_Rifle_Load';

  it('reads the clip tick range straight off the .x', () => {
    const { pose, text } = poseFor(CLIP);
    const [lo, hi] = clipTickSpan(text, CLIP);
    expect(pose.clipTickRange()).toEqual([lo, hi]);
    expect(hi).toBeGreaterThan(lo);
  });

  it('scales the END with lengthScale, and leaves the start where it is', () => {
    const { pose, text } = poseFor(CLIP);
    const [lo, hi] = clipTickSpan(text, CLIP);
    pose.lengthScale = 2;
    const [lo2, hi2] = pose.clipTickRange();
    expect(lo2).toBe(lo);
    expect(hi2).toBe(Math.round(lo + (hi - lo) * 2));
  });

  it('lets a trim override the retimed end, which is what clipEnd means', () => {
    const { pose, text } = poseFor(CLIP);
    const [lo, hi] = clipTickSpan(text, CLIP);
    pose.lengthScale = 2;
    pose.clipEnd = hi;
    expect(pose.clipTickRange()).toEqual([lo, hi]);
  });

  it('snaps a tick onto a real frame line, not onto an even division', () => {
    const { pose } = poseFor(CLIP);
    const frames = pose.clipFrames();
    expect(frames.length).toBeGreaterThan(2);
    for (const f of frames) expect(pose.snapTick(f)).toBe(f);
    const a = frames[1], b = frames[2];
    expect(pose.snapTick(a + Math.floor((b - a) * 0.2))).toBe(a);
    expect(pose.snapTick(b - Math.floor((b - a) * 0.2))).toBe(b);
  });

  it('maps action time onto the edit timeline, and back, consistently', () => {
    const { pose, mixer } = poseFor(CLIP, 2);
    const [lo, hi] = pose.clipTickRange();
    mixer.t = 0;
    expect(pose.currentTick()).toBe(lo);
    mixer.t = 2;
    expect(pose.currentTick()).toBe(hi);
    mixer.t = 1;
    const mid = pose.currentTick();
    expect(mid).toBeGreaterThan(lo);
    expect(mid).toBeLessThan(hi);
  });

  it('holds at the end when the scrub goes past the retimed end into the extend', () => {
    const { pose, text } = poseFor(CLIP, 2);
    const [lo, hi] = clipTickSpan(text, CLIP);
    pose.clipEnd = hi + (hi - lo);
    pose.seek(1);
    expect(pose.currentTick()).toBe(pose.clipTickRange()[1]);
  });

  it('reports the playhead as a fraction that lands on a frame line', () => {
    const { pose, mixer } = poseFor(CLIP, 2);
    const [lo, hi] = pose.clipTickRange();
    mixer.t = 0.837;
    const f = pose.playheadFrac();
    expect(f).toBeGreaterThanOrEqual(0);
    expect(f).toBeLessThanOrEqual(1);
    const tick = Math.round(lo + f * (hi - lo));
    expect(pose.clipFrames().concat([lo, hi])).toContain(pose.snapTick(tick));
  });

  it('survives a clip it cannot parse rather than throwing into the render loop', () => {
    const mixer = fakeMixer(1);
    const pose = new ClipPose({ rigs: mixer, editText: null, editSetName: () => null });
    expect(pose.clipTickRange()).toEqual([0, 0]);
    expect(pose.clipFrames()).toEqual([]);
    expect(() => pose.seek(0.5)).not.toThrow();
    expect(pose.playheadFrac()).toBe(0);
  });

  it('drops per-clip edits when the clip changes, which is what onClipChanged is for', () => {
    const { pose } = poseFor(CLIP);
    pose.buildBoneMap();
    pose.setKey('Bip01_Spine', pose.clipTickRange()[0], new THREE.Quaternion(0, 0, 0.3, 0.95), new THREE.Vector3());
    expect(pose.keys().size).toBe(1);
    pose.lengthScale = 3;
    pose.onClipChanged(readClip('Bob_IdleRifle'));
    expect(pose.keys().size).toBe(0);
    expect(pose.lengthScale).toBe(1);
    expect(pose.clipEnd).toBeNull();
  });
});
