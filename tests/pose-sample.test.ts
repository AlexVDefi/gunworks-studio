import { describe, expect, it } from 'vitest';
import { editTickOf, setBoneKey, snapTick, spanAt, type Keyframes } from '../core/anim/pose-edit';
import { DEFAULT_TICKS_PER_SECOND } from '../core/anim/xedit';
import type { BoneKey } from '../core/model/project';

const key = (tick: number, x: number, px = 0): BoneKey => ({ tick, rot: [x, 0, 0], pos: [px, 0, 0] });

describe('spanAt', () => {
  it('returns the bracketing pair and the fraction between them', () => {
    const keys = [key(0, 0), key(100, 1)];
    const s = spanAt(keys, 25)!;
    expect(s.a.tick).toBe(0);
    expect(s.b.tick).toBe(100);
    expect(s.f).toBeCloseTo(0.25, 6);
  });

  it('reads BETWEEN keys, which the exact-tick reader it replaces could not', () => {
    const keys = [key(0, 0), key(100, 1)];
    const s = spanAt(keys, 50)!;
    expect(s.f).toBeCloseTo(0.5, 6);
    expect(s.a.rot[0] + (s.b.rot[0] - s.a.rot[0]) * s.f).toBeCloseTo(0.5, 6);
  });

  it('holds flat outside the range rather than falling to identity', () => {
    const keys = [key(20, 0.5), key(80, 0.9)];
    expect(spanAt(keys, 0)!.a.tick).toBe(20);
    expect(spanAt(keys, 0)!.f).toBe(0);
    expect(spanAt(keys, 999)!.a.tick).toBe(80);
    expect(spanAt(keys, 999)!.f).toBe(0);
  });

  it('handles a single key and an empty list', () => {
    expect(spanAt([key(40, 1)], 0)!.a.tick).toBe(40);
    expect(spanAt([key(40, 1)], 400)!.a.tick).toBe(40);
    expect(spanAt([], 0)).toBeNull();
  });

  it('never divides by zero when two keys share a tick', () => {
    const s = spanAt([key(10, 0), key(10, 1)], 10)!;
    expect(Number.isFinite(s.f)).toBe(true);
  });

  it('sorts a list it is handed out of order', () => {
    const s = spanAt([key(100, 1), key(0, 0)], 25)!;
    expect(s.a.tick).toBe(0);
    expect(s.f).toBeCloseTo(0.25, 6);
  });
});

describe('snapTick', () => {
  const LEN = 1;
  const FRAMES = 30;
  const step = (LEN * DEFAULT_TICKS_PER_SECOND) / FRAMES;

  it('lands on a frame line', () => {
    for (const t of [0, 17, 90, 161, 4799]) {
      const snapped = snapTick(t, LEN, FRAMES);
      expect(Math.abs(Math.round(snapped / step) * step - snapped)).toBeLessThan(1);
    }
  });

  it('picks the NEAREST line, not the one below', () => {
    expect(snapTick(step * 2 - 1, LEN, FRAMES)).toBe(Math.round(step * 2));
    expect(snapTick(step * 2 + 1, LEN, FRAMES)).toBe(Math.round(step * 2));
  });

  it('stays inside the clip', () => {
    expect(snapTick(-500, LEN, FRAMES)).toBe(0);
    expect(snapTick(99999, LEN, FRAMES)).toBeLessThanOrEqual(LEN * DEFAULT_TICKS_PER_SECOND);
  });

  it('agrees with where a committed key actually lands', () => {
    const endTick = LEN * DEFAULT_TICKS_PER_SECOND;
    const at = Math.round(step * 12);
    const kf: Keyframes = setBoneKey({}, 'Bip01_Spine', at, { rot: [0.3, 0, 0], pos: [0, 0, 0] }, { endTick });
    const s = spanAt(kf['Bip01_Spine'], snapTick(at, LEN, FRAMES))!;
    expect(s.f).toBe(0);
    expect(s.a.tick).toBe(at);
    expect(s.a.rot[0]).toBeCloseTo(0.3, 6);
  });
});

describe('an edited clip across its whole length', () => {
  it('eases from the start anchor into the key and back out', () => {
    const endTick = DEFAULT_TICKS_PER_SECOND;
    const mid = Math.round(endTick / 2);
    const kf = setBoneKey({}, 'Bip01_Spine', mid, { rot: [1, 0, 0], pos: [0, 0, 0] }, { endTick });
    const keys = kf['Bip01_Spine'];
    expect(keys.map((k) => k.tick)).toEqual([0, mid, endTick]);

    const valueAt = (t: number) => {
      const s = spanAt(keys, t)!;
      return s.a.rot[0] + (s.b.rot[0] - s.a.rot[0]) * s.f;
    };
    expect(valueAt(0)).toBeCloseTo(0, 6);
    expect(valueAt(Math.round(mid / 2))).toBeCloseTo(0.5, 2);
    expect(valueAt(mid)).toBeCloseTo(1, 6);
    expect(valueAt(Math.round(mid * 1.5))).toBeCloseTo(0.5, 2);
    expect(valueAt(endTick)).toBeCloseTo(0, 6);
  });
});

describe('editTickOf: the baked clock versus the key clock', () => {
  const LEN = 1;
  const SPAN = LEN * DEFAULT_TICKS_PER_SECOND;

  it('is the identity on an untouched clip', () => {
    expect(editTickOf(0, LEN)).toBe(0);
    expect(editTickOf(0.5, LEN)).toBeCloseTo(SPAN / 2, 6);
    expect(editTickOf(1, LEN)).toBeCloseTo(SPAN, 6);
  });

  it('CANCELS a pure retime, because the baked clip still covers the whole range', () => {
    for (const scale of [0.5, 2, 3.7]) {
      expect(editTickOf(0.5, LEN, scale)).toBeCloseTo(SPAN / 2, 6);
      expect(editTickOf(1, LEN, scale)).toBeCloseTo(SPAN, 6);
    }
  });

  it('maps a TRIM back onto the original clock', () => {
    const trim = SPAN / 2;
    expect(editTickOf(1, LEN, 1, trim)).toBeCloseTo(trim, 6);
    expect(editTickOf(0.5, LEN, 1, trim)).toBeCloseTo(trim / 2, 6);
    expect(editTickOf(1, LEN, 1, trim)).not.toBeCloseTo(SPAN, 0);
  });

  it('handles retime and trim together, with the trim in the RETIMED clock', () => {
    expect(editTickOf(1, LEN, 2, SPAN)).toBeCloseTo(SPAN / 2, 6);
  });

  it('clamps and survives a zero scale rather than returning Infinity', () => {
    expect(editTickOf(-1, LEN)).toBe(0);
    expect(editTickOf(2, LEN)).toBeCloseTo(SPAN, 6);
    expect(Number.isFinite(editTickOf(1, LEN, 0))).toBe(true);
  });
});
