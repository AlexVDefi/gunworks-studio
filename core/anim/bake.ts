import {
  appDeltaToX, appPosToX, applyDelta, clipFrameTicks, applyPosTimeline, applyRotTimeline, applyTranslationDelta, eulerToQuat, renameSet,
  holdSetFrom, scaleSetTicks, trimSetEnd, type Vec3,
} from './xedit';
import { OFFHAND_PROP, offhandOnWrist, palmOffhandProp } from './palm-prop';
import { sampleSolved, solvedMoves, solvedState } from './solved';
import { sampleKeyCurves } from './key-curves';
import type { BoneKey, ClipDef, EulerOrder } from '../model/project';

export class BakeError extends Error {}

export interface BakeReport {
  animName: string;
  text: string;
  bones: Array<{
    bone: string;
    rotKeys?: number;
    posKeys?: number;
    keyed?: boolean;
    inserted?: number;
    solved?: boolean;
    skipped?: string;
  }>;
  warnings: string[];
}

const nonZero = (v: Vec3 | undefined): boolean => !!v && v.some((n) => Math.abs(n) > 1e-9);

export function sampleBoneKeys(keys: BoneKey[], tick: number): { rot: Vec3; pos: Vec3 } {
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (tick <= first.tick) return { rot: first.rot, pos: first.pos };
  if (tick >= last.tick) return { rot: last.rot, pos: last.pos };
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (a.tick <= tick && tick <= b.tick) {
      const f = b.tick > a.tick ? (tick - a.tick) / (b.tick - a.tick) : 0;
      const mix = (u: Vec3, v: Vec3): Vec3 => [0, 1, 2].map((c) => u[c] + (v[c] - u[c]) * f) as Vec3;
      return { rot: mix(a.rot, b.rot), pos: mix(a.pos, b.pos) };
    }
  }
  return { rot: last.rot, pos: last.pos };
}

export function bakeClip(clip: ClipDef, baseText: string): BakeReport {
  if (clip.source.kind !== 'baseDelta') {
    throw new BakeError(
      `"${clip.animName}" was brought in from a file rather than built from a base clip, so there is nothing to bake. Export it from the source instead.`,
    );
  }
  const src = clip.source;
  const setName = src.baseClip;
  const bones: BakeReport['bones'] = [];
  const warnings: string[] = [];
  let text = baseText;
  if (src.freezeAt != null) text = holdSetFrom(text, src.freezeAt, setName).text;

  const keyframes = src.keyframes ?? {};
  const keyed = new Set(Object.keys(keyframes).filter((b) => keyframes[b]?.length));
  const frameTicks = keyed.size ? framesOf(baseText, setName) : [];
  const solveState = solvedState(src);
  const solvedBones = solveState === 'fresh' ? src.solved!.bones : {};
  const solved = new Set(Object.keys(solvedBones).filter((b) => solvedBones[b]?.length));
  if (solveState === 'stale') {
    warnings.push('The arms and legs changed since the preview last solved them, so they can differ from the preview between keys. Open this step in the Animation station to update them.');
  }

  const palm = !clip.gripClip && offhandOnWrist(baseText, setName);
  applyEdits((bone) => bone !== OFFHAND_PROP);
  if (palm) text = palmOffhandProp(text, setName).text;
  applyEdits((bone) => bone === OFFHAND_PROP);

  function applyEdits(pick: (bone: string) => boolean): void {
    for (const [bone, delta] of Object.entries(src.deltas).filter(([b]) => pick(b)).sort((a, b) => a[0].localeCompare(b[0]))) {
      if (keyed.has(bone) && !solved.has(bone)) {
        if (nonZero(delta.rot) || nonZero(delta.pos)) {
          warnings.push(`${bone} has both a fixed offset and a moving edit. The moving one is used.`);
        }
        continue;
      }
      const rec: BakeReport['bones'][number] = { bone };

      if (nonZero(delta.rot)) {
        try {
          const q = eulerToQuat(delta.rot[0], delta.rot[1], delta.rot[2], src.order as EulerOrder);
          const r = applyDelta(text, bone, q, setName, src.mode);
          text = r.text;
          rec.rotKeys = r.keys;
        } catch (e) {
          rec.skipped = message(e);
        }
      }
      if (nonZero(delta.pos)) {
        try {
          const r = applyTranslationDelta(text, bone, delta.pos, setName);
          text = r.text;
          rec.posKeys = r.keys;
        } catch (e) {
          rec.skipped = rec.skipped ?? message(e);
        }
      }

      if (rec.skipped) {
        warnings.push(`${bone} isn't animated by this clip, so its edit was dropped.`);
      }
      bones.push(rec);
    }

    for (const bone of [...keyed].filter((b) => pick(b) && !solved.has(b)).sort()) {
      const keys = [...keyframes[bone]].sort((a, b) => a.tick - b.tick);
      const ticks = [...new Set([...keys.map((k) => k.tick), ...frameTicks.filter((t) => t > keys[0].tick && t < keys[keys.length - 1].tick)])].sort((a, b) => a - b);
      const rec: BakeReport['bones'][number] = { bone, keyed: true };

      if (keys.some((k) => nonZero(k.rot))) {
        try {
          const r = applyRotTimeline(
            text,
            bone,
            (tick) => appDeltaToX(sampleKeyCurves(keys, tick).q),
            ticks,
            setName,
            src.mode,
          );
          text = r.text;
          rec.rotKeys = r.keys;
          rec.inserted = r.inserted;
        } catch (e) {
          rec.skipped = message(e);
        }
      }
      if (keys.some((k) => nonZero(k.pos))) {
        try {
          const r = applyPosTimeline(text, bone, (tick) => appPosToX(sampleKeyCurves(keys, tick).pos), ticks, setName);
          text = r.text;
          rec.posKeys = r.keys;
          rec.inserted = (rec.inserted ?? 0) + r.inserted;
        } catch (e) {
          rec.skipped = rec.skipped ?? message(e);
        }
      }

      if (rec.skipped) {
        warnings.push(`${bone} isn't animated by this clip, so its moving edit was dropped.`);
      }
      bones.push(rec);
    }

    for (const bone of [...solved].filter(pick).sort()) {
      const keys = [...solvedBones[bone]].sort((a, b) => a.tick - b.tick);
      const ticks = keys.map((k) => k.tick);
      const moves = solvedMoves(keys);
      const rec: BakeReport['bones'][number] = { bone, keyed: true, solved: true };
      if (moves.rot) {
        try {
          const r = applyRotTimeline(text, bone, (tick) => appDeltaToX(sampleSolved(keys, tick).q), ticks, setName, src.mode);
          text = r.text;
          rec.rotKeys = r.keys;
          rec.inserted = r.inserted;
        } catch (e) {
          rec.skipped = message(e);
        }
      }
      if (moves.pos) {
        try {
          const r = applyPosTimeline(text, bone, (tick) => appPosToX(sampleSolved(keys, tick).pos), ticks, setName);
          text = r.text;
          rec.posKeys = r.keys;
          rec.inserted = (rec.inserted ?? 0) + r.inserted;
        } catch (e) {
          rec.skipped = rec.skipped ?? message(e);
        }
      }
      if (!moves.rot && !moves.pos) continue;
      if (rec.skipped) warnings.push(`${bone} isn't animated by this clip, so its solved pose was dropped.`);
      bones.push(rec);
    }
  }

  if (src.lengthScale !== undefined && Math.abs(src.lengthScale - 1) > 1e-6) {
    if (src.lengthScale <= 0) throw new BakeError("The clip can't be scaled to zero length or less.");
    text = scaleSetTicks(text, src.lengthScale, setName).text;
  }

  if (src.clipEnd != null) {
    text = trimSetEnd(text, src.clipEnd, setName).text;
  }

  if (clip.animName && clip.animName !== setName) {
    const renamed = renameSet(text, setName, clip.animName);
    if (!renamed.count) {
      throw new BakeError(`"${setName}" is not in the base file, so the baked clip would keep the wrong name and collide with it.`);
    }
    text = renamed.text;
  }

  return { animName: clip.animName || setName, text, bones, warnings };
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function withoutPose(clip: ClipDef): ClipDef {
  if (clip.source.kind !== 'baseDelta') return clip;
  const { keyframes: _keys, solved: _solved, holds: _holds, ...source } = clip.source;
  return { ...clip, source };
}

export const bakedFileName = (clip: ClipDef): string => `${clip.animName}.glb`;

export function requiredBaseClips(clips: Record<string, ClipDef>): string[] {
  const out = new Set<string>();
  for (const clip of Object.values(clips)) {
    if (clip.source.kind === 'baseDelta') out.add(clip.source.baseClip);
  }
  return [...out].sort();
}

function framesOf(text: string, setName: string): number[] {
  try { return clipFrameTicks(text, setName); } catch { return []; }
}
