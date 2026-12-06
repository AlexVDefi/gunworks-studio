import { DEFAULT_TICKS_PER_SECOND } from './xedit';
import type { BoneKey, Vec3 } from '../model/project';
import type { Interp } from './fcurve';

export type Keyframes = Record<string, BoneKey[]>;

const ZERO: Vec3 = [0, 0, 0];
const EPS = 1e-9;

const isZero = (v: Vec3): boolean => v.every((n) => Math.abs(n) < EPS);
export const isIdentityKey = (k: BoneKey): boolean => isZero(k.rot) && isZero(k.pos);

export const tickOfPc = (timePc: number, lengthSeconds: number, tps = DEFAULT_TICKS_PER_SECOND): number =>
  Math.max(0, Math.round(timePc * lengthSeconds * tps));

export const pcOfTick = (tick: number, lengthSeconds: number, tps = DEFAULT_TICKS_PER_SECOND): number => {
  const span = lengthSeconds * tps;
  return span > 0 ? Math.max(0, Math.min(1, tick / span)) : 0;
};

const sortKeys = (keys: BoneKey[]): BoneKey[] => [...keys].sort((a, b) => a.tick - b.tick);

export function keyAt(keyframes: Keyframes, bone: string, tick: number): BoneKey {
  const hit = keyframes[bone]?.find((k) => k.tick === tick);
  return hit ?? { tick, rot: ZERO, pos: ZERO };
}

export function spanAt(keys: BoneKey[], tick: number): { a: BoneKey; b: BoneKey; f: number } | null {
  if (!keys.length) return null;
  const sorted = keys[0].tick <= keys[keys.length - 1].tick ? keys : sortKeys(keys);
  const first = sorted[0], last = sorted[sorted.length - 1];
  if (sorted.length === 1 || tick <= first.tick) return { a: first, b: first, f: 0 };
  if (tick >= last.tick) return { a: last, b: last, f: 0 };
  const exact = sorted.find((k) => k.tick === tick);
  if (exact) return { a: exact, b: exact, f: 0 };
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i], b = sorted[i + 1];
    if (a.tick <= tick && tick <= b.tick) return { a, b, f: b.tick > a.tick ? (tick - a.tick) / (b.tick - a.tick) : 0 };
  }
  return { a: last, b: last, f: 0 };
}

export function editTickOf(
  t01: number,
  lengthSeconds: number,
  lengthScale = 1,
  clipEnd: number | null = null,
  tps = DEFAULT_TICKS_PER_SECOND,
): number {
  const span = lengthSeconds * tps;
  const scale = lengthScale > 0 ? lengthScale : 1;
  const end = clipEnd ?? span * scale;
  return Math.max(0, Math.min(1, t01)) * end / scale;
}

export function snapTick(tick: number, lengthSeconds: number, frames: number, tps = DEFAULT_TICKS_PER_SECOND): number {
  const span = lengthSeconds * tps;
  if (frames < 1 || span <= 0) return Math.round(tick);
  const step = span / frames;
  return Math.max(0, Math.min(Math.round(span), Math.round(Math.round(tick / step) * step)));
}

export function editedBones(keyframes: Keyframes): string[] {
  return Object.keys(keyframes).filter((b) => keyframes[b]?.length).sort();
}

export interface SetKeyOptions {
  auto?: boolean;
  endTick: number;
  autoEndpoints?: boolean;
}

export function setBoneKey(
  keyframes: Keyframes,
  bone: string,
  tick: number,
  edit: { rot?: Vec3; pos?: Vec3 },
  opts: SetKeyOptions,
): Keyframes {
  const existing = keyframes[bone] ?? [];
  const first = existing.length === 0;
  const current = keyAt(keyframes, bone, tick);
  const existingAt = existing.find((k) => k.tick === tick);
  const next: BoneKey = {
    ...(existingAt?.interp ? { interp: existingAt.interp } : {}),
    ...(existingAt?.easing ? { easing: existingAt.easing } : {}),
    ...(existingAt?.h ? { h: existingAt.h } : {}),
    tick,
    rot: edit.rot ?? current.rot,
    pos: edit.pos ?? current.pos,
  };
  if (opts.auto && (!existingAt || existingAt.auto)) next.auto = true;

  let keys = existing.filter((k) => k.tick !== tick);

  if (first && (opts.autoEndpoints ?? true)) {
    for (const t of [0, opts.endTick]) {
      if (t !== tick && !keys.some((k) => k.tick === t)) keys.push({ tick: t, rot: ZERO, pos: ZERO, ...(opts.auto ? { auto: true } : {}) });
    }
  }
  keys.push(next);
  keys = sortKeys(keys);

  if (keys.every(isIdentityKey)) return withoutBone(keyframes, bone);
  return { ...keyframes, [bone]: keys };
}

export function clearBoneKey(keyframes: Keyframes, bone: string, tick: number): Keyframes {
  const existing = keyframes[bone];
  if (!existing) return keyframes;
  const keys = existing.filter((k) => k.tick !== tick);
  if (!keys.length || keys.every(isIdentityKey)) return withoutBone(keyframes, bone);
  return { ...keyframes, [bone]: keys };
}

export function clearBone(keyframes: Keyframes, bone: string): Keyframes {
  return withoutBone(keyframes, bone);
}

function withoutBone(keyframes: Keyframes, bone: string): Keyframes {
  if (!(bone in keyframes)) return keyframes;
  const out = { ...keyframes };
  delete out[bone];
  return out;
}

export interface BoneLane {
  bone: string;
  label: string;
  keys: BoneKey[];
  positions: number[];
}

export function boneLanes(keyframes: Keyframes, lengthSeconds: number, label: (bone: string) => string): BoneLane[] {
  return editedBones(keyframes).filter((bone) => (keyframes[bone] ?? []).some((k) => !k.auto)).map((bone) => {
    const keys = sortKeys(keyframes[bone].filter((k) => !k.auto));
    return {
      bone,
      label: label(bone),
      keys,
      positions: keys.map((k) => pcOfTick(k.tick, lengthSeconds)),
    };
  });
}

export interface KeyRef { bone: string; tick: number }

export function moveKeys(keyframes: Keyframes, moves: Array<KeyRef & { to: number }>): Keyframes {
  if (!moves.length) return keyframes;
  const out: Keyframes = { ...keyframes };
  const byBone = new Map<string, Array<{ from: number; to: number }>>();
  for (const m of moves) {
    if (m.tick === m.to) continue;
    const list = byBone.get(m.bone) ?? [];
    list.push({ from: m.tick, to: m.to });
    byBone.set(m.bone, list);
  }
  for (const [bone, list] of byBone) {
    const keys = out[bone];
    if (!keys) continue;
    const moved = new Map(list.map((m) => [m.from, m.to]));
    const lifted = keys.filter((k) => moved.has(k.tick)).map((k) => ({ ...k, tick: moved.get(k.tick)! }));
    const landing = new Set(lifted.map((k) => k.tick));
    const kept = keys.filter((k) => !moved.has(k.tick) && !landing.has(k.tick));
    const next = sortKeys([...kept, ...lifted]);
    if (next.every(isIdentityKey)) delete out[bone];
    else out[bone] = next;
  }
  return out;
}

export function deleteKeys(keyframes: Keyframes, keys: KeyRef[]): Keyframes {
  if (!keys.length) return keyframes;
  const out: Keyframes = { ...keyframes };
  const byBone = new Map<string, Set<number>>();
  for (const k of keys) {
    const set = byBone.get(k.bone) ?? new Set<number>();
    set.add(k.tick);
    byBone.set(k.bone, set);
  }
  for (const [bone, ticks] of byBone) {
    const existing = out[bone];
    if (!existing) continue;
    const next = existing.filter((k) => !ticks.has(k.tick));
    if (!next.length || next.every(isIdentityKey)) delete out[bone];
    else out[bone] = next;
  }
  return out;
}

export interface KeyClipboard { entries: Array<{ bone: string; offset: number; key: BoneKey }> }

export function copyKeys(keyframes: Keyframes, refs: KeyRef[]): KeyClipboard {
  const picked: Array<{ bone: string; key: BoneKey }> = [];
  for (const r of refs) {
    const key = (keyframes[r.bone] ?? []).find((k) => k.tick === r.tick);
    if (key) picked.push({ bone: r.bone, key });
  }
  if (!picked.length) return { entries: [] };
  const first = Math.min(...picked.map((p) => p.key.tick));
  return { entries: picked.map((p) => ({ bone: p.bone, offset: p.key.tick - first, key: p.key })) };
}

export function pasteKeys(keyframes: Keyframes, clip: KeyClipboard, atTick: number, endTick: number): Keyframes {
  let out = keyframes;
  for (const e of clip.entries) {
    const tick = Math.max(0, Math.min(endTick, atTick + e.offset));
    out = setBoneKey(out, e.bone, tick, { rot: e.key.rot, pos: e.key.pos }, { endTick });
  }
  return out;
}

const HALF_FRAME = DEFAULT_TICKS_PER_SECOND / 60;

export function setKeyInterp(keyframes: Keyframes, refs: KeyRef[], interp: Interp): Keyframes {
  const out: Keyframes = { ...keyframes };
  for (const r of refs) {
    const keys = out[r.bone];
    if (!keys?.length) continue;
    const i = keys.reduce((best, k, j) => (Math.abs(k.tick - r.tick) < Math.abs(keys[best].tick - r.tick) ? j : best), 0);
    if (Math.abs(keys[i].tick - r.tick) > HALF_FRAME) continue;
    out[r.bone] = keys.map((k, j) => (j === i ? { ...k, interp } : k));
  }
  return out;
}

export function keyInterpOf(keyframes: Keyframes, refs: KeyRef[]): Interp | null {
  let found: Interp | null = null;
  for (const r of refs) {
    const k = (keyframes[r.bone] ?? []).find((x) => Math.abs(x.tick - r.tick) <= HALF_FRAME);
    if (!k) continue;
    const v = k.interp ?? 'bezier';
    if (found && found !== v) return null;
    found = v;
  }
  return found;
}
