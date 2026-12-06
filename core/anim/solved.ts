import type { BoneKey, HoldTrack, SolvedKey, SolvedPose, Vec3 } from '../model/project';

type Quat = [number, number, number, number];

interface SolvedInputs {
  baseClip: string;
  authored?: { assetId: string };
  keyframes?: Record<string, BoneKey[]>;
  holds?: HoldTrack[];
  freezeAt?: number | null;
}

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;

export function solvedSig(src: SolvedInputs): string {
  const kf = src.keyframes ?? {};
  const keys = Object.keys(kf).filter((b) => kf[b]?.length).sort().map((b) => [
    b,
    [...kf[b]].sort((x, y) => x.tick - y.tick).map((k) => [
      k.tick, ...k.rot.map(r6), ...k.pos.map(r6), k.auto ? 1 : 0,
      ...(k.interp || k.easing || k.h || k.pole || k.knee != null ? [k.interp ?? '', k.easing ?? '', k.h ? JSON.stringify(k.h) : '', k.pole ? 1 : 0, k.knee ?? ''] : []),
    ]),
  ]);
  const holds = [...(src.holds ?? [])].sort((a, b) => a.hand.localeCompare(b.hand)).map((h) => [
    h.hand, h.f, [...h.keys].sort((x, y) => x.t - y.t).map((k) => [k.t, r6(k.w), ...k.p.map(r6), ...k.q.map(r6)]),
  ]);
  const parts: unknown[] = [src.baseClip, src.authored?.assetId ?? null, keys];
  if (holds.length || src.freezeAt != null) parts.push(holds);
  if (src.freezeAt != null) parts.push(Math.round(src.freezeAt));
  const text = JSON.stringify(parts);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return `${(h >>> 0).toString(36)}.${text.length.toString(36)}`;
}

export type SolvedState = 'fresh' | 'stale' | 'none';

export function solvedState(src: SolvedInputs & { solved?: SolvedPose }): SolvedState {
  if (src.solved) return src.solved.sig === solvedSig(src) ? 'fresh' : 'stale';
  const kf = src.keyframes ?? {};
  const held = (src.holds ?? []).some((h) => h.keys.some((k) => k.w > 1e-4));
  return held || Object.keys(kf).some((b) => kf[b]?.length) ? 'stale' : 'none';
}

const IDENTITY_EPS = 1e-6;
export const solvedMoves = (keys: SolvedKey[]) => ({
  rot: keys.some((k) => Math.abs(Math.abs(k.q[0]) - 1) > IDENTITY_EPS),
  pos: keys.some((k) => k.pos.some((v) => Math.abs(v) > IDENTITY_EPS)),
});

function slerp(a: Quat, b: Quat, f: number): Quat {
  let [bw, bx, by, bz] = b;
  let dot = a[0] * bw + a[1] * bx + a[2] * by + a[3] * bz;
  if (dot < 0) { dot = -dot; bw = -bw; bx = -bx; by = -by; bz = -bz; }
  if (dot > 0.9995) {
    const q: Quat = [a[0] + (bw - a[0]) * f, a[1] + (bx - a[1]) * f, a[2] + (by - a[2]) * f, a[3] + (bz - a[3]) * f];
    const n = Math.hypot(...q);
    return q.map((v) => v / n) as Quat;
  }
  const th = Math.acos(dot), s = Math.sin(th), wa = Math.sin((1 - f) * th) / s, wb = Math.sin(f * th) / s;
  return [a[0] * wa + bw * wb, a[1] * wa + bx * wb, a[2] * wa + by * wb, a[3] * wa + bz * wb];
}

export function sampleSolved(keys: SolvedKey[], tick: number): { q: Quat; pos: Vec3 } {
  const first = keys[0], last = keys[keys.length - 1];
  if (tick <= first.tick) return { q: first.q, pos: first.pos };
  if (tick >= last.tick) return { q: last.q, pos: last.pos };
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1].tick < tick) i++;
  const a = keys[i], b = keys[i + 1];
  if (b.tick === tick) return { q: b.q, pos: b.pos };
  const f = b.tick > a.tick ? (tick - a.tick) / (b.tick - a.tick) : 0;
  return { q: slerp(a.q, b.q, f), pos: [0, 1, 2].map((c) => a.pos[c] + (b.pos[c] - a.pos[c]) * f) as Vec3 };
}
