import { describe, expect, it } from 'vitest';
import { actionMoments, actionOpenAt, clearAction, openWindows, retargetAction, setActionAt } from '@core/anim/action';
import type { ClipEvent } from '@core/model/project';

const base: ClipEvent[] = [
  { event: 'loadFinished', time: 'End', value: '' },
  { event: 'playReloadSound', timePc: 0.15, value: 'rack' },
];

describe('the gun action during a step', () => {
  it('opens and closes where it is told, and is closed either side', () => {
    let ev = setActionAt(base, true, 0.25, 'Mod.GunOpen');
    ev = setActionAt(ev, false, 0.43, 'Mod.GunOpen');
    expect(actionMoments(ev).map((m) => [m.timePc, m.open])).toEqual([[0.25, true], [0.43, false]]);
    expect(actionOpenAt(ev, 0.1)).toBe(false);
    expect(actionOpenAt(ev, 0.3)).toBe(true);
    expect(actionOpenAt(ev, 0.5)).toBe(false);
    expect(ev.find((e) => e.timePc === 0.43)?.value).toBe('original');
  });

  it('moves the moment rather than adding a second one', () => {
    let ev = setActionAt(base, true, 0.25, 'Mod.GunOpen');
    ev = setActionAt(ev, true, 0.3, 'Mod.GunOpen');
    expect(actionMoments(ev).filter((m) => m.open)).toHaveLength(1);
    expect(ev.filter((e) => e.event !== 'changeWeaponSprite')).toEqual(base);
  });

  it('keeps the timing when the open model changes, and clears cleanly', () => {
    const ev = setActionAt(setActionAt(base, true, 0.25, 'Mod.A'), false, 0.4, 'Mod.A');
    expect(retargetAction(ev, 'Mod.B').filter((e) => e.value === 'Mod.B')).toHaveLength(1);
    expect(retargetAction(ev, 'Mod.B').find((e) => e.value === 'original')?.timePc).toBe(0.4);
    expect(clearAction(ev)).toEqual(base);
  });
});

describe('where the timeline shows the gun open', () => {
  it('agrees with the preview at every point of the clip', () => {
    const cases: ClipEvent[][] = [
      setActionAt([], true, 0.14, 'M.Open'),
      setActionAt(setActionAt([], true, 0, 'M.Open'), false, 0.42, 'M.Open'),
      setActionAt(setActionAt([], true, 0.6, 'M.Open'), false, 0.2, 'M.Open'),
      [],
    ];
    for (const events of cases) {
      const windows = openWindows(events);
      for (let t = 0; t <= 1; t += 0.01) {
        const inside = windows.some((w) => t >= w.from && t < w.to) || windows.some((w) => w.to === 1 && t >= w.from);
        expect(inside).toBe(actionOpenAt(events, t));
      }
    }
    expect(openWindows(setActionAt([], true, 0.14, 'M.Open'))).toEqual([{ from: 0.14, to: 1 }]);
    expect(openWindows(setActionAt(setActionAt([], true, 0.6, 'M.Open'), false, 0.2, 'M.Open'))).toEqual([{ from: 0.6, to: 1 }]);
  });
});
