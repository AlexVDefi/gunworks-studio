import type { ClipEvent } from '../model/project';

export type PropPlace = 'gun' | 'offhand' | 'righthand' | 'hidden';

export interface PropMoment {
  eventIndex: number;
  timePc: number;
  place: PropPlace;
  event: string;
}

export interface PropSegment {
  from: number;
  to: number;
  place: PropPlace;
}

export interface PropLane {
  item: string;
  kind: 'item' | 'mount';
  initial: PropPlace;
  moments: PropMoment[];
  segments: PropSegment[];
}

const PLACE_OF: Record<string, { place: PropPlace; initial: PropPlace }> = {
  gwSetProp: { place: 'offhand', initial: 'hidden' },
  gwSetHandProp: { place: 'righthand', initial: 'hidden' },
  gwPartToHand: { place: 'offhand', initial: 'gun' },
  gwPartToGun: { place: 'gun', initial: 'hidden' },
  gwSetPart: { place: 'gun', initial: 'gun' },
};

export const isPropEvent = (event: string): boolean => event in PLACE_OF;

export const PLACE_BONE: Record<Exclude<PropPlace, 'gun' | 'hidden'>, string> = {
  offhand: 'Bip01_Prop2',
  righthand: 'Bip01_R_Hand',
};

export const PLACE_ATTACHMENT: Record<Exclude<PropPlace, 'gun' | 'hidden'>, string> = {
  offhand: 'Bip01_Prop2',
  righthand: 'GunworksReloadHand',
};

export function markerItem(e: ClipEvent): string | null {
  if (!isPropEvent(e.event)) return null;
  const v = e.value ?? '';
  if (e.event === 'gwSetPart') {
    const [partType] = v.split('=');
    return partType || null;
  }
  return v || null;
}

export function isClearingMarker(e: ClipEvent): boolean {
  if (!isPropEvent(e.event)) return false;
  const v = e.value ?? '';
  if (e.event === 'gwSetPart') return v.endsWith('=') || !v.includes('=');
  return v === '';
}

export function propLanes(events: ClipEvent[]): PropLane[] {
  const lanes = new Map<string, PropLane>();
  const lastPlacedBy = new Map<string, string>();

  const inTimeOrder = timeOrdered(events);

  inTimeOrder.forEach(({ e, eventIndex, timePc }) => {
    const clearing = isClearingMarker(e);
    const item = clearing ? lastPlacedBy.get(e.event) ?? markerItem(e) : markerItem(e);
    if (!item) return;

    const spec = PLACE_OF[e.event];
    if (!clearing) lastPlacedBy.set(e.event, item);

    let lane = lanes.get(item);
    if (!lane) {
      lane = {
        item,
        kind: e.event === 'gwSetPart' ? 'mount' : 'item',
        initial: spec.initial,
        moments: [],
        segments: [],
      };
      lanes.set(item, lane);
    }
    lane.moments.push({
      eventIndex,
      timePc,
      place: clearing ? 'hidden' : spec.place,
      event: e.event,
    });
  });

  const all = [...lanes.values()];
  for (const lane of all) lane.moments.sort((a, b) => a.timePc - b.timePc || a.eventIndex - b.eventIndex);
  fillSegments(all, inTimeOrder);
  return all.sort((a, b) => a.item.localeCompare(b.item));
}

interface TimedEvent { e: ClipEvent; eventIndex: number; timePc: number }

const timeOrdered = (events: ClipEvent[]): TimedEvent[] => events
  .map((e, eventIndex) => ({ e, eventIndex, timePc: clamp01(e.timePc ?? (e.time === 'End' ? 1 : 0)) }))
  .filter((x) => isPropEvent(x.e.event))
  .sort((a, b) => a.timePc - b.timePc || a.eventIndex - b.eventIndex);

export interface SlotState {
  offhand: string;
  righthand: string;
  onGun: Set<string>;
  mounts: Map<string, string>;
}

function startSlots(inTimeOrder: TimedEvent[]): SlotState {
  const onGun = new Set<string>();
  const seen = new Set<string>();
  for (const { e } of inTimeOrder) {
    const item = e.event === 'gwSetPart' || isClearingMarker(e) ? null : markerItem(e);
    if (!item || seen.has(item)) continue;
    seen.add(item);
    if (e.event === 'gwPartToHand') onGun.add(item);
  }
  return { offhand: '', righthand: '', onGun, mounts: new Map() };
}

function applySlot(s: SlotState, e: ClipEvent): void {
  const v = e.value ?? '';
  switch (e.event) {
    case 'gwSetProp': s.offhand = v; return;
    case 'gwSetHandProp': s.righthand = v; return;
    case 'gwPartToHand': if (v) { s.offhand = v; s.onGun.delete(v); } return;
    case 'gwPartToGun': s.offhand = ''; if (v) s.onGun.add(v); return;
    case 'gwSetPart': {
      const eq = v.indexOf('=');
      if (eq > 0) s.mounts.set(v.slice(0, eq), v.slice(eq + 1));
      return;
    }
    default:
  }
}

function placeIn(lane: PropLane, s: SlotState): PropPlace {
  if (lane.kind === 'mount') return s.mounts.get(lane.item) ? 'gun' : 'hidden';
  if (s.righthand === lane.item) return 'righthand';
  if (s.offhand === lane.item) return 'offhand';
  if (s.onGun.has(lane.item)) return 'gun';
  return 'hidden';
}

function fillSegments(lanes: PropLane[], inTimeOrder: TimedEvent[]): void {
  const slots = startSlots(inTimeOrder);
  const points: Array<{ t: number; places: Map<string, PropPlace> }> = [
    { t: 0, places: new Map(lanes.map((l) => [l.item, placeIn(l, slots)])) },
  ];
  for (let i = 0; i < inTimeOrder.length;) {
    const t = inTimeOrder[i].timePc;
    while (i < inTimeOrder.length && inTimeOrder[i].timePc === t) applySlot(slots, inTimeOrder[i++].e);
    points.push({ t, places: new Map(lanes.map((l) => [l.item, placeIn(l, slots)])) });
  }

  for (const lane of lanes) {
    const raw: PropSegment[] = points.map((p, k) => ({
      from: p.t,
      to: k + 1 < points.length ? points[k + 1].t : 1,
      place: p.places.get(lane.item) ?? 'hidden',
    }));
    lane.segments = raw.filter((s) => s.to > s.from).reduce<PropSegment[]>((acc, s) => {
      const prev = acc[acc.length - 1];
      if (prev && prev.place === s.place) { prev.to = s.to; return acc; }
      acc.push({ ...s });
      return acc;
    }, []);
    if (!lane.segments.length) lane.segments = [{ from: 0, to: 1, place: lane.initial }];
  }
}

export function slotsAt(events: ClipEvent[], timePc: number): SlotState {
  const t = clamp01(timePc);
  const inTimeOrder = timeOrdered(events);
  const slots = startSlots(inTimeOrder);
  for (const x of inTimeOrder) {
    if (x.timePc > t) break;
    applySlot(slots, x.e);
  }
  return slots;
}

export interface PropShot {
  lane: string;
  item: string;
  place: Exclude<PropPlace, 'hidden'>;
}

export function propsAt(events: ClipEvent[], timePc: number): PropShot[] {
  const s = slotsAt(events, timePc);
  const out: PropShot[] = [];
  if (s.offhand) out.push({ lane: s.offhand, item: s.offhand, place: 'offhand' });
  if (s.righthand) out.push({ lane: s.righthand, item: s.righthand, place: 'righthand' });
  for (const item of s.onGun) {
    if (item !== s.offhand && item !== s.righthand) out.push({ lane: item, item, place: 'gun' });
  }
  for (const [partType, item] of s.mounts) {
    if (item) out.push({ lane: partType, item, place: 'gun' });
  }
  return out;
}

export function propItems(events: ClipEvent[]): string[] {
  const out = new Set<string>();
  for (const { e } of timeOrdered(events)) {
    const v = e.value ?? '';
    if (!v) continue;
    if (e.event === 'gwSetPart') {
      const eq = v.indexOf('=');
      if (eq > 0 && eq < v.length - 1) out.add(v.slice(eq + 1));
    } else {
      out.add(v);
    }
  }
  return [...out].sort();
}

const clamp01 = (n: number): number => Math.max(0, Math.min(1, n));

const PLACE_WORDS: Record<PropPlace, string> = {
  gun: 'on the gun',
  offhand: 'in the left hand',
  righthand: 'in the right hand',
  hidden: 'put away',
};

export function describeMoment(item: string, m: PropMoment, totalFrames?: number): string {
  const when = totalFrames && totalFrames > 1
    ? `frame ${Math.round(m.timePc * (totalFrames - 1))}`
    : `${Math.round(m.timePc * 100)}% in`;
  return `${shortName(item)} goes ${PLACE_WORDS[m.place]} at ${when}`;
}

export const placeWord = (p: PropPlace): string => PLACE_WORDS[p];

export function placeAt(lane: PropLane, timePc: number): PropPlace {
  const t = clamp01(timePc);
  let place = lane.initial;
  for (const seg of lane.segments) {
    if (t >= seg.from) place = seg.place;
    else break;
  }
  return place;
}

export function placesAt(lanes: PropLane[], timePc: number): Map<string, PropPlace> {
  const out = new Map<string, PropPlace>();
  for (const lane of lanes) out.set(lane.item, placeAt(lane, timePc));
  return out;
}

export const shortName = (item: string): string => item.split('.').pop() ?? item;

export function moveMarker(events: ClipEvent[], eventIndex: number, timePc: number): ClipEvent[] {
  return events.map((e, i) => (i === eventIndex ? { ...e, timePc: clamp01(timePc), time: undefined } : e));
}

export function setPropAt(
  events: ClipEvent[],
  item: string,
  place: PropPlace,
  timePc: number,
  opts: { hand?: 'left' | 'right'; frameTolerance?: number } = {},
): ClipEvent[] {
  const t = clamp01(timePc);
  const tol = opts.frameTolerance ?? 1e-4;
  const hand = place === 'hidden'
    ? (slotsAt(events, t).righthand === item ? 'right' : 'left')
    : opts.hand ?? 'left';
  const event = eventFor(place, hand);
  const value = place === 'hidden' ? '' : item;

  const at = events.findIndex((e) =>
    isPropEvent(e.event) && Math.abs((e.timePc ?? 0) - t) <= tol && sameLane(events, e, item));
  const next: ClipEvent = { event, timePc: t, value };
  if (at >= 0) return events.map((e, i) => (i === at ? next : e));
  return [...events, next];
}

export const removeMarker = (events: ClipEvent[], eventIndex: number): ClipEvent[] =>
  events.filter((_, i) => i !== eventIndex);

function sameLane(events: ClipEvent[], e: ClipEvent, item: string): boolean {
  if (markerItem(e) === item) return true;
  if (!isClearingMarker(e)) return false;
  return lastPlacedBefore(events, e) === item;
}

function lastPlacedBefore(events: ClipEvent[], e: ClipEvent): string | undefined {
  let placed: string | undefined;
  for (const x of timeOrdered(events)) {
    if (x.e === e) break;
    if (x.e.event === e.event && !isClearingMarker(x.e)) placed = markerItem(x.e) ?? placed;
  }
  return placed;
}

function eventFor(place: PropPlace, hand: 'left' | 'right'): string {
  if (place === 'gun') return 'gwPartToGun';
  if (place === 'righthand') return 'gwSetHandProp';
  if (place === 'offhand') return hand === 'right' ? 'gwSetHandProp' : 'gwSetProp';
  return hand === 'right' ? 'gwSetHandProp' : 'gwSetProp';
}
