import { describe, expect, it } from 'vitest';
import {
  copyKeys, deleteKeys, moveKeys, pasteKeys, setBoneKey, type Keyframes,
} from '@core/anim/pose-edit';

const R = (x: number): [number, number, number] => [x, 0, 0];
const Z: [number, number, number] = [0, 0, 0];

function sheet(): Keyframes {
  let k: Keyframes = {};
  k = setBoneKey(k, 'Bip01_R_Hand', 10, { rot: R(0.5), pos: Z }, { endTick: 60 });
  k = setBoneKey(k, 'Bip01_R_Hand', 30, { rot: R(0.9), pos: Z }, { endTick: 60 });
  k = setBoneKey(k, 'Bip01_Head', 20, { rot: R(0.2), pos: Z }, { endTick: 60 });
  return k;
}

const ticks = (k: Keyframes, bone: string) => (k[bone] ?? []).map((x) => x.tick);

describe('moving keys in time', () => {
  it('carries the pose with the key rather than recreating it', () => {
    const before = sheet();
    const after = moveKeys(before, [{ bone: 'Bip01_R_Hand', tick: 10, to: 18 }]);
    const moved = after['Bip01_R_Hand'].find((k) => k.tick === 18);
    expect(moved?.rot).toEqual(R(0.5));
    expect(ticks(after, 'Bip01_R_Hand')).not.toContain(10);
  });

  it('keeps the list sorted, so the sampler reads it in time order', () => {
    const after = moveKeys(sheet(), [{ bone: 'Bip01_R_Hand', tick: 10, to: 45 }]);
    const t = ticks(after, 'Bip01_R_Hand');
    expect([...t].sort((a, b) => a - b)).toEqual(t);
  });

  it('replaces the key it lands on instead of stacking two at one tick', () => {
    const after = moveKeys(sheet(), [{ bone: 'Bip01_R_Hand', tick: 10, to: 30 }]);
    expect(ticks(after, 'Bip01_R_Hand').filter((t) => t === 30)).toHaveLength(1);
    expect(after['Bip01_R_Hand'].find((k) => k.tick === 30)?.rot).toEqual(R(0.5));
  });

  it('moves several at once without one clobbering another', () => {
    const after = moveKeys(sheet(), [
      { bone: 'Bip01_R_Hand', tick: 10, to: 12 },
      { bone: 'Bip01_R_Hand', tick: 30, to: 32 },
    ]);
    expect(ticks(after, 'Bip01_R_Hand')).toContain(12);
    expect(ticks(after, 'Bip01_R_Hand')).toContain(32);
  });

  it('leaves the sheet alone when nothing actually moves', () => {
    const before = sheet();
    expect(moveKeys(before, [])).toBe(before);
    expect(moveKeys(before, [{ bone: 'Bip01_R_Hand', tick: 10, to: 10 }])['Bip01_R_Hand'])
      .toEqual(before['Bip01_R_Hand']);
  });
});

describe('deleting keys', () => {
  it('takes only what was asked for', () => {
    const after = deleteKeys(sheet(), [{ bone: 'Bip01_R_Hand', tick: 10 }]);
    expect(ticks(after, 'Bip01_R_Hand')).not.toContain(10);
    expect(ticks(after, 'Bip01_R_Hand')).toContain(30);
    expect(ticks(after, 'Bip01_Head')).toContain(20);
  });

  it('drops a bone once only identity keys are left', () => {
    const after = deleteKeys(sheet(), [
      { bone: 'Bip01_Head', tick: 20 },
    ]);
    expect(after['Bip01_Head']).toBeUndefined();
  });
});

describe('copy and paste', () => {
  it('keeps the spacing when pasted somewhere else', () => {
    const before = sheet();
    const clip = copyKeys(before, [
      { bone: 'Bip01_R_Hand', tick: 10 },
      { bone: 'Bip01_R_Hand', tick: 30 },
    ]);
    const after = pasteKeys(before, clip, 40, 60);
    expect(ticks(after, 'Bip01_R_Hand')).toContain(40);
    expect(ticks(after, 'Bip01_R_Hand')).toContain(60);
    expect(after['Bip01_R_Hand'].find((k) => k.tick === 40)?.rot).toEqual(R(0.5));
  });

  it('clamps a paste that would run off the end', () => {
    const before = sheet();
    const clip = copyKeys(before, [{ bone: 'Bip01_R_Hand', tick: 10 }, { bone: 'Bip01_R_Hand', tick: 30 }]);
    const after = pasteKeys(before, clip, 55, 60);
    expect(Math.max(...ticks(after, 'Bip01_R_Hand'))).toBeLessThanOrEqual(60);
  });

  it('pastes onto a bone that had no track, anchors and all', () => {
    const before = sheet();
    const clip = copyKeys(before, [{ bone: 'Bip01_R_Hand', tick: 30 }]);
    const moved = { entries: clip.entries.map((e) => ({ ...e, bone: 'Bip01_L_Hand' })) };
    const after = pasteKeys(before, moved, 25, 60);
    expect(ticks(after, 'Bip01_L_Hand')).toContain(25);
    expect(ticks(after, 'Bip01_L_Hand')).toContain(0);
    expect(ticks(after, 'Bip01_L_Hand')).toContain(60);
  });

  it('copies nothing for a key that is not there', () => {
    expect(copyKeys(sheet(), [{ bone: 'Bip01_R_Hand', tick: 999 }]).entries).toEqual([]);
  });
});
