import type { ClipDef, ClipEvent } from '../model/project';
import { bakeClip } from './bake';
import { hasEdits } from '../emit/plan';
import { renameSet, reverseSetTicks } from './xedit';

const SWAP: Record<string, string> = { gwPartToGun: 'gwPartToHand', gwPartToHand: 'gwPartToGun' };
const at = (e: ClipEvent): number => e.timePc ?? (e.time === 'End' ? 1 : 0);
const slotOf = (e: ClipEvent): string | null =>
  e.event === 'gwSetProp' || e.event === 'gwPartToHand' || e.event === 'gwPartToGun' ? 'left'
    : e.event === 'gwSetHandProp' ? 'right'
      : e.event === 'changeWeaponSprite' ? 'sprite'
        : e.event === 'gwSetPart' ? `part:${(e.value ?? '').split('=')[0]}` : null;
const after = (e: ClipEvent): string =>
  e.event === 'gwPartToHand' ? e.value ?? '' : e.event === 'gwPartToGun' ? '' : e.value ?? '';

export function reverseEvents(events: ClipEvent[]): ClipEvent[] {
  const sorted = [...events].sort((a, b) => at(a) - at(b));
  const was = new Map<string, string>();
  const out: ClipEvent[] = [];
  for (const e of sorted) {
    const slot = slotOf(e);
    let value = e.value;
    if (slot && !SWAP[e.event]) {
      const empty = e.event === 'changeWeaponSprite' ? 'original' : e.event === 'gwSetPart' ? `${slot.slice(5)}=` : '';
      value = was.get(slot) ?? empty;
    }
    if (slot) was.set(slot, after(e));
    const t = Math.round((1 - at(e)) * 1e6) / 1e6;
    out.push({ event: SWAP[e.event] ?? e.event, timePc: t, ...(value !== undefined ? { value } : {}) });
  }
  return out.sort((a, b) => at(a) - at(b));
}

export function playableText(clip: ClipDef, baseText: (name: string) => string | null): { text: string; set: string } | null {
  if (clip.source.kind !== 'baseDelta') return null;
  const base = baseText(clip.source.baseClip);
  if (!base) return null;
  if (!hasEdits(clip.source)) return { text: base, set: clip.source.baseClip };
  const baked = bakeClip(clip, base);
  return { text: baked.text, set: baked.animName };
}

export function reversedText(clip: ClipDef, baseText: (name: string) => string | null, as: string): string | null {
  const play = playableText(clip, baseText);
  if (!play) return null;
  const flipped = reverseSetTicks(play.text, play.set).text;
  return play.set === as ? flipped : renameSet(flipped, play.set, as).text;
}
