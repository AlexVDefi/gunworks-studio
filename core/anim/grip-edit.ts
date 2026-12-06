import { editedBones, type Keyframes } from './pose-edit';
import type { BoneKey } from '../model/project';

export interface GripEntry {
  clipId: string;
  gripClip: string;
  keyframes: Keyframes;
  done: boolean;
  linked?: boolean;
}

export interface GripProgress { done: number; edited: number; total: number }

export function gripProgress(entries: GripEntry[]): GripProgress {
  let done = 0;
  let edited = 0;
  for (const e of entries) {
    if (e.done) done++;
    if (e.linked || editedBones(e.keyframes).length) edited++;
  }
  return { done, edited, total: entries.length };
}

function retimeKeys(keys: BoneKey[], fromEnd: number, toEnd: number): BoneKey[] {
  if (fromEnd <= 0 || toEnd <= 0 || fromEnd === toEnd) {
    return keys.map((k) => ({ ...k, tick: Math.min(k.tick, Math.max(0, toEnd)) }));
  }
  const scale = toEnd / fromEnd;
  const seen = new Set<number>();
  const out: BoneKey[] = [];
  for (const k of keys) {
    const tick = Math.max(0, Math.min(toEnd, Math.round(k.tick * scale)));
    if (seen.has(tick)) continue;
    seen.add(tick);
    out.push({ ...k, tick });
  }
  return out.sort((a, b) => a.tick - b.tick);
}

export interface CopyOptions {
  bones?: string[];
  replace?: boolean;
}

export function copyGripAdjustment(
  from: { keyframes: Keyframes; endTick: number },
  to: { keyframes: Keyframes; endTick: number },
  opts: CopyOptions = {},
): Keyframes {
  const pick = opts.bones?.length ? new Set(opts.bones) : null;
  const bones = editedBones(from.keyframes).filter((b) => !pick || pick.has(b));
  if (!bones.length) return to.keyframes;

  const next: Keyframes = opts.replace ? {} : { ...to.keyframes };
  for (const bone of bones) {
    const keys = from.keyframes[bone];
    if (!keys?.length) continue;
    next[bone] = retimeKeys(keys, from.endTick, to.endTick);
  }
  return next;
}

export function copyCarries(from: Keyframes, opts: CopyOptions = {}): string[] {
  const pick = opts.bones?.length ? new Set(opts.bones) : null;
  return editedBones(from).filter((b) => !pick || pick.has(b));
}
