import { describe, expect, it } from 'vitest';
import { sampleKeyCurves } from '@core/anim/key-curves';
import type { BoneKey } from '@core/model/project';
import type { Interp, EaseDir, HandleType } from '@core/anim/fcurve';
import { sampleBone } from '../src/viewport/keycurves';
import { toEngineKeys } from '../src/viewport/engine-keys';

function rng(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
}

const INTERPS: Interp[] = ['bezier', 'linear', 'constant', 'sine', 'back', 'bounce', 'elastic', 'expo'];
const EASES: EaseDir[] = ['auto', 'in', 'out', 'inout'];
const HANDLES: HandleType[] = ['auto_clamped', 'auto', 'vector', 'aligned', 'free'];

function randomKeys(r: () => number, withCurves: boolean): BoneKey[] {
  const n = 2 + Math.floor(r() * 5);
  const keys: BoneKey[] = [];
  let t = Math.floor(r() * 400);
  for (let i = 0; i < n; i++) {
    const k: BoneKey = {
      tick: t,
      rot: [(r() - 0.5) * 340, (r() - 0.5) * 170, (r() - 0.5) * 340],
      pos: [(r() - 0.5) * 0.2, (r() - 0.5) * 0.2, (r() - 0.5) * 0.2],
    };
    if (withCurves) {
      k.interp = INTERPS[Math.floor(r() * INTERPS.length)];
      k.easing = EASES[Math.floor(r() * EASES.length)];
      if (r() < 0.5) {
        const h = HANDLES[Math.floor(r() * HANDLES.length)];
        k.h = { rx: { hl: h, hr: h, l: [-(80 + r() * 200), (r() - 0.5) * 60], r: [80 + r() * 200, (r() - 0.5) * 60] } };
      }
    }
    keys.push(k);
    t += 160 + Math.floor(r() * 900);
  }
  return keys;
}

describe('the bake samples keys exactly as the preview does', () => {
  for (const withCurves of [false, true]) {
    it(withCurves ? 'with mixed interpolations, easings and handles' : 'with the default curve', () => {
      const r = rng(withCurves ? 7 : 3);
      for (let trial = 0; trial < 60; trial++) {
        const keys = randomKeys(r, withCurves);
        const engine = toEngineKeys({ b: keys })[0].keys.map((k, i) => ({ ...k, ...curveOf(keys[i]) }));
        const lo = keys[0].tick - 50, hi = keys[keys.length - 1].tick + 50;
        for (let s = 0; s <= 40; s++) {
          const tick = lo + ((hi - lo) * s) / 40;
          const mine = sampleKeyCurves(keys, tick);
          const theirs = sampleBone(engine, tick);
          const tq = [theirs.rot.w, theirs.rot.x, theirs.rot.y, theirs.rot.z];
          const dot = Math.abs(mine.q.reduce((a, v, i) => a + v * tq[i], 0));
          const deg = 2 * Math.acos(Math.min(1, dot)) * 180 / Math.PI;
          expect(deg).toBeLessThan(1e-3);
          expect(Math.hypot(mine.pos[0] - theirs.pos.x, mine.pos[1] - theirs.pos.y, mine.pos[2] - theirs.pos.z)).toBeLessThan(1e-6);
        }
      }
    });
  }
});

function curveOf(k: BoneKey) {
  return { ...(k.interp ? { interp: k.interp } : {}), ...(k.easing ? { easing: k.easing } : {}), ...(k.h ? { h: k.h } : {}) };
}
