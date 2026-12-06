import { THREE } from '../render/three-core';
import type { Keyframes } from '@core/anim/pose-edit';
import type { KeyCurve } from '@core/anim/fcurve';
import { copyCurve, scaleHandleTime } from './keycurves';
import type { HoldTrack, SolvedKey, Vec3 } from '@core/model/project';

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
const same = (t: number) => t;

export interface EngineKey extends KeyCurve { tick: number; rot: THREE.Quaternion; pos: THREE.Vector3; auto?: boolean; pole?: boolean; knee?: number }

function extrasOf(k: KeyCurve & { auto?: boolean; pole?: boolean; knee?: number }, timeScale: number) {
  const c = copyCurve(k);
  if (timeScale !== 1) scaleHandleTime(c, timeScale);
  return { ...c, ...(k.auto ? { auto: true } : {}), ...(k.pole ? { pole: true } : {}), ...(k.knee != null ? { knee: k.knee } : {}) };
}

export function toEngineKeys(kf: Keyframes, toEngine: (tick: number) => number = same, timeScale = 1): Array<{ bone: string; keys: EngineKey[] }> {
  return Object.entries(kf ?? {}).map(([bone, keys]) => {
    const byTick = new Map<number, EngineKey>();
    for (const k of keys ?? []) {
      const tick = toEngine(k.tick);
      byTick.set(tick, {
        tick,
        rot: new THREE.Quaternion().setFromEuler(new THREE.Euler(k.rot[0] * DEG, k.rot[1] * DEG, k.rot[2] * DEG, 'XYZ')),
        pos: new THREE.Vector3(k.pos[0], k.pos[1], k.pos[2]),
        ...extrasOf(k, timeScale),
      });
    }
    return { bone, keys: [...byTick.values()].sort((a, b) => a.tick - b.tick) };
  });
}

export function fromEngineKeys(entries: Array<{ bone: string; keys: EngineKey[] }>, toProject: (tick: number) => number = same, timeScale = 1): Keyframes {
  const out: Keyframes = {};
  for (const { bone, keys } of entries) {
    out[bone] = keys.map((k) => {
      const e = new THREE.Euler().setFromQuaternion(k.rot, 'XYZ');
      return {
        tick: toProject(k.tick),
        rot: [e.x * RAD, e.y * RAD, e.z * RAD] as Vec3,
        pos: [k.pos.x, k.pos.y, k.pos.z] as Vec3,
        ...extrasOf(k, 1 / timeScale),
      };
    });
  }
  return out;
}

export function sameEdit(a: Keyframes, ah: HoldTrack[], b: Keyframes, bh: HoldTrack[]): boolean {
  const r = (n: number) => Math.round(n * 1e4) / 1e4;
  const sig = (kf: Keyframes, holds: HoldTrack[]) => JSON.stringify([
    Object.keys(kf).filter((n) => kf[n]?.length).sort().map((n) => [n, kf[n].map((k) => [k.tick, ...k.rot.map(r), ...k.pos.map(r), k.auto ? 1 : 0, k.interp ?? '', k.easing ?? '', k.h ?? null, k.pole ? 1 : 0, k.knee ?? null])]),
    holds.map((h) => [h.hand, h.f, h.keys.map((k) => [k.t, r(k.w), ...k.p.map(r), ...k.q.map(r)])]),
  ]);
  return sig(a, ah) === sig(b, bh);
}

export function mapHoldTicks(holds: HoldTrack[] | undefined, map: (tick: number) => number): HoldTrack[] {
  return (holds ?? []).map((h) => {
    const byTick = new Map<number, HoldTrack['keys'][number]>();
    for (const k of h.keys) byTick.set(map(k.t), { ...k, t: map(k.t) });
    return { hand: h.hand, f: [...h.f], keys: [...byTick.values()].sort((a, b) => a.t - b.t) };
  });
}

export function toSolvedBones(
  solve: Map<string, Array<{ tick: number; rot: THREE.Quaternion; pos: THREE.Vector3 }>>,
  toProject: (tick: number) => number = same,
): Record<string, SolvedKey[]> {
  const out: Record<string, SolvedKey[]> = {};
  for (const [bone, keys] of solve) {
    out[bone] = keys.map((k) => ({ tick: toProject(k.tick), q: [r6(k.rot.w), r6(k.rot.x), r6(k.rot.y), r6(k.rot.z)], pos: [r6(k.pos.x), r6(k.pos.y), r6(k.pos.z)] }));
  }
  return out;
}
