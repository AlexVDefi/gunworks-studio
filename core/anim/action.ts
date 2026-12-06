import type { ClipEvent } from '../model/project';

export const ACTION_EVENT = 'changeWeaponSprite';
export const ACTION_CLOSE = 'original';

export interface ActionMoment { eventIndex: number; timePc: number; open: boolean }

const at = (e: ClipEvent) => e.timePc ?? (e.time === 'End' ? 1 : 0);

export function actionMoments(events: ClipEvent[]): ActionMoment[] {
  return events
    .map((e, eventIndex) => ({ e, eventIndex }))
    .filter(({ e }) => e.event === ACTION_EVENT && !!e.value)
    .map(({ e, eventIndex }) => ({ eventIndex, timePc: at(e), open: e.value !== ACTION_CLOSE }))
    .sort((a, b) => a.timePc - b.timePc);
}

export function actionOpenAt(events: ClipEvent[], timePc: number): boolean {
  let open = false;
  for (const m of actionMoments(events)) {
    if (m.timePc > timePc) break;
    open = m.open;
  }
  return open;
}

export function openWindows(events: ClipEvent[]): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = [];
  let from: number | null = null;
  for (const m of actionMoments(events)) {
    if (m.open && from === null) from = m.timePc;
    else if (!m.open && from !== null) { out.push({ from, to: m.timePc }); from = null; }
  }
  if (from !== null) out.push({ from, to: 1 });
  return out;
}

export function setActionAt(events: ClipEvent[], open: boolean, timePc: number, openModel: string): ClipEvent[] {
  const t = Math.round(Math.min(1, Math.max(0, timePc)) * 10000) / 10000;
  const kept = events.filter((e) => !(e.event === ACTION_EVENT && e.value && (e.value !== ACTION_CLOSE) === open));
  return [...kept, { event: ACTION_EVENT, timePc: t, value: open ? openModel : ACTION_CLOSE }];
}

export const clearAction = (events: ClipEvent[]): ClipEvent[] =>
  events.filter((e) => e.event !== ACTION_EVENT);

export const retargetAction = (events: ClipEvent[], openModel: string): ClipEvent[] =>
  events.map((e) => (e.event === ACTION_EVENT && e.value && e.value !== ACTION_CLOSE ? { ...e, value: openModel } : e));
