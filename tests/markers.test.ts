import { describe, expect, it } from 'vitest';
import {
  describeMoment, isClearingMarker, isPropEvent, markerItem, moveMarker, placeAt, placesAt,
  propLanes, propsAt, removeMarker, setPropAt, shortName,
} from '@core/anim/markers';
import type { ClipEvent } from '@core/model/project';

const ev = (event: string, timePc: number, value = ''): ClipEvent => ({ event, timePc, value });

describe('recognising markers', () => {
  it('knows the five prop events and ignores everything else', () => {
    for (const e of ['gwSetProp', 'gwSetHandProp', 'gwPartToHand', 'gwPartToGun', 'gwSetPart']) {
      expect(isPropEvent(e)).toBe(true);
    }
    expect(isPropEvent('loadFinished')).toBe(false);
    expect(isPropEvent('playReloadSound')).toBe(false);
  });

  it('reads gwSetPart as a PartType, not an item', () => {
    expect(markerItem(ev('gwSetPart', 0.3, 'Trapdoor=Mod.Open'))).toBe('Trapdoor');
    expect(markerItem(ev('gwSetProp', 0.3, 'Mod.Magazine'))).toBe('Mod.Magazine');
  });

  it('treats an empty value as putting the prop away', () => {
    expect(isClearingMarker(ev('gwSetProp', 0.5, ''))).toBe(true);
    expect(isClearingMarker(ev('gwSetPart', 0.5, 'Trapdoor='))).toBe(true);
    expect(isClearingMarker(ev('gwSetProp', 0.5, 'Mod.Mag'))).toBe(false);
  });
});

describe('the life-line', () => {
  it('covers the whole clip with no gaps', () => {
    const lanes = propLanes([ev('gwSetProp', 0.4, 'Mod.Mag'), ev('gwSetProp', 0.8, '')]);
    expect(lanes).toHaveLength(1);
    const segs = lanes[0].segments;
    expect(segs[0].from).toBe(0);
    expect(segs[segs.length - 1].to).toBe(1);
    for (let i = 1; i < segs.length; i++) expect(segs[i].from).toBe(segs[i - 1].to);
  });

  it('reads hidden, then in the hand, then hidden again', () => {
    const lanes = propLanes([ev('gwSetProp', 0.4, 'Mod.Mag'), ev('gwSetProp', 0.8, '')]);
    expect(lanes[0].segments.map((s) => s.place)).toEqual(['hidden', 'offhand', 'hidden']);
  });

  it('starts a PART on the gun, because that is where a part already is', () => {
    const lanes = propLanes([ev('gwPartToHand', 0.3, 'Mod.RamRod'), ev('gwPartToGun', 0.7, 'Mod.RamRod')]);
    expect(lanes[0].initial).toBe('gun');
    expect(lanes[0].segments.map((s) => s.place)).toEqual(['gun', 'offhand', 'gun']);
  });

  it('starts a magazine that is only ever put ON the gun off it', () => {
    const lanes = propLanes([ev('gwSetProp', 0.23, 'Mod.Mag'), ev('gwPartToGun', 0.6, 'Mod.Mag')]);
    expect(lanes[0].segments.map((s) => s.place)).toEqual(['hidden', 'offhand', 'gun']);
    expect(propsAt([ev('gwPartToGun', 0.6, 'Mod.Mag')], 0.1)).toEqual([]);
  });

  it('attributes a clearing marker to whatever that event last placed', () => {
    const lanes = propLanes([ev('gwSetProp', 0.2, 'Mod.Mag'), ev('gwSetProp', 0.9, '')]);
    expect(lanes.map((l) => l.item)).toEqual(['Mod.Mag']);
    expect(lanes[0].segments[lanes[0].segments.length - 1].place).toBe('hidden');
  });

  it('ignores a clear that refers to nothing', () => {
    expect(propLanes([ev('gwSetProp', 0.5, '')])).toEqual([]);
  });

  it('merges neighbouring segments in the same place', () => {
    const lanes = propLanes([ev('gwSetProp', 0.3, 'Mod.Mag'), ev('gwSetProp', 0.6, 'Mod.Mag')]);
    expect(lanes[0].segments.map((s) => s.place)).toEqual(['hidden', 'offhand']);
  });

  it('keeps one lane per prop', () => {
    const lanes = propLanes([
      ev('gwSetProp', 0.2, 'Mod.Mag'),
      ev('gwSetHandProp', 0.4, 'Mod.Round'),
      ev('gwPartToHand', 0.6, 'Mod.RamRod'),
    ]);
    expect(lanes.map((l) => l.item)).toEqual(['Mod.Mag', 'Mod.RamRod', 'Mod.Round']);
  });

  it('sorts moments by time even when the event list is not in order', () => {
    const lanes = propLanes([ev('gwSetProp', 0.8, ''), ev('gwSetProp', 0.2, 'Mod.Mag')]);
    expect(lanes[0].moments.map((m) => m.timePc)).toEqual([0.2, 0.8]);
    expect(lanes[0].segments.map((s) => s.place)).toEqual(['hidden', 'offhand', 'hidden']);
  });

  it('handles a marker at the very start and the very end', () => {
    const lanes = propLanes([ev('gwSetProp', 0, 'Mod.Mag'), ev('gwSetProp', 1, '')]);
    expect(lanes[0].segments[0].place).toBe('offhand');
    expect(lanes[0].segments[0].from).toBe(0);
  });
});

describe('the real Gunsmithing flintlock shotgun', () => {
  const events: ClipEvent[] = [
    ev('gwSetHandProp', 0.07, 'Gunsmithing.PaperCartridge'),
    ev('gwSetHandProp', 0.2825, 'Gunsmithing.MusketBall'),
    ev('gwSetHandProp', 0.3722, ''),
    ev('gwPartToHand', 0.435, 'Gunsmithing.FlintlockShotgun_RamRod'),
    ev('gwPartToGun', 0.7668, 'Gunsmithing.FlintlockShotgun_RamRod'),
  ];
  const lanes = propLanes(events);

  it('finds three props', () => {
    expect(lanes.map((l) => shortName(l.item)).sort())
      .toEqual(['FlintlockShotgun_RamRod', 'MusketBall', 'PaperCartridge']);
  });

  it('takes the ramrod off the gun and puts it back', () => {
    const rod = lanes.find((l) => l.item.endsWith('RamRod'))!;
    expect(rod.segments.map((s) => s.place)).toEqual(['gun', 'offhand', 'gun']);
    expect(rod.segments[1].from).toBeCloseTo(0.435, 4);
    expect(rod.segments[1].to).toBeCloseTo(0.7668, 4);
  });

  it('puts the ball away with the clear that follows it', () => {
    const ball = lanes.find((l) => l.item.endsWith('MusketBall'))!;
    expect(ball.segments.map((s) => s.place)).toEqual(['hidden', 'righthand', 'hidden']);
    expect(ball.segments[2].from).toBeCloseTo(0.3722, 4);
  });

  it('leaves the paper cartridge in hand until the ball replaces it', () => {
    const paper = lanes.find((l) => l.item.endsWith('PaperCartridge'))!;
    expect(paper.moments).toHaveLength(1);
    expect(paper.segments.map((s) => s.place)).toEqual(['hidden', 'righthand', 'hidden']);
    expect(paper.segments[1].to).toBeCloseTo(0.2825, 4);
  });
});

describe('the linguistic mirror', () => {
  it('reads as a sentence, in frames when the clip length is known', () => {
    const lanes = propLanes([ev('gwSetProp', 0.5, 'Mod.AK74Magazine')]);
    const m = lanes[0].moments[0];
    expect(describeMoment('Mod.AK74Magazine', m, 29)).toBe('AK74Magazine goes in the left hand at frame 14');
  });

  it('falls back to a percentage when there is no frame count', () => {
    const lanes = propLanes([ev('gwSetProp', 0.5, 'Mod.Mag')]);
    expect(describeMoment('Mod.Mag', lanes[0].moments[0], undefined)).toMatch(/50% in/);
  });

  it('drops the module, which is noise in a sentence', () => {
    expect(shortName('MyPack.AK74Magazine')).toBe('AK74Magazine');
  });
});

describe('editing', () => {
  it('moves a marker and drops any Start/End anchoring', () => {
    const events: ClipEvent[] = [{ event: 'gwSetProp', time: 'Start', value: 'Mod.Mag' }];
    const moved = moveMarker(events, 0, 0.42);
    expect(moved[0].timePc).toBe(0.42);
    expect(moved[0].time).toBeUndefined();
  });

  it('clamps a marker dragged off either end', () => {
    const events = [ev('gwSetProp', 0.5, 'Mod.Mag')];
    expect(moveMarker(events, 0, 1.8)[0].timePc).toBe(1);
    expect(moveMarker(events, 0, -0.3)[0].timePc).toBe(0);
  });

  it('adds a marker when the prop has none at that frame', () => {
    const next = setPropAt([], 'Mod.Mag', 'offhand', 0.4);
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({ event: 'gwSetProp', timePc: 0.4, value: 'Mod.Mag' });
  });

  it('replaces rather than stacks a second marker on the same frame', () => {
    let events = setPropAt([], 'Mod.Mag', 'offhand', 0.4);
    events = setPropAt(events, 'Mod.Mag', 'hidden', 0.4);
    expect(events).toHaveLength(1);
    expect(events[0].value).toBe('');
  });

  it('writes a clear when the prop is put away', () => {
    const next = setPropAt([], 'Mod.Mag', 'hidden', 0.9);
    expect(next[0].value).toBe('');
    expect(isClearingMarker(next[0])).toBe(true);
  });

  it('clears the hand the prop is actually in, not always the off hand', () => {
    const inRight = [ev('gwSetHandProp', 0.2, 'Mod.Cartridge')];
    expect(setPropAt(inRight, 'Mod.Cartridge', 'hidden', 0.6)[1].event).toBe('gwSetHandProp');

    const inLeft = [ev('gwSetProp', 0.2, 'Mod.Mag')];
    expect(setPropAt(inLeft, 'Mod.Mag', 'hidden', 0.6)[1].event).toBe('gwSetProp');
  });

  it('does not overwrite an unrelated clear sitting on the same frame', () => {
    const events = [
      ev('gwSetHandProp', 0.2, 'Mod.Cartridge'),
      ev('gwSetHandProp', 0.5, ''),
    ];
    const next = setPropAt(events, 'Mod.RamRod', 'offhand', 0.5);
    expect(next).toHaveLength(3);
    expect(next[1].value).toBe('');
    expect(next[2]).toMatchObject({ event: 'gwSetProp', value: 'Mod.RamRod' });
  });

  it('uses the right event for each hand', () => {
    expect(setPropAt([], 'Mod.Mag', 'offhand', 0.3)[0].event).toBe('gwSetProp');
    expect(setPropAt([], 'Mod.Mag', 'righthand', 0.3)[0].event).toBe('gwSetHandProp');
    expect(setPropAt([], 'Mod.Rod', 'gun', 0.3)[0].event).toBe('gwPartToGun');
  });

  it('removes a marker by index without disturbing the others', () => {
    const events = [ev('gwSetProp', 0.2, 'A'), ev('gwSetProp', 0.5, 'B'), ev('gwSetProp', 0.8, 'C')];
    expect(removeMarker(events, 1).map((e) => e.value)).toEqual(['A', 'C']);
  });

  it('leaves non-prop events alone', () => {
    const events: ClipEvent[] = [{ event: 'loadFinished', time: 'End' }, ev('gwSetProp', 0.5, 'Mod.Mag')];
    expect(setPropAt(events, 'Mod.Mag', 'hidden', 0.9)).toHaveLength(3);
    expect(propLanes(events)).toHaveLength(1);
  });
});

describe('where a prop is at a given moment', () => {
  const MAG = 'Pack.Mag';
  const lanes = () => propLanes([
    ev('gwSetProp', 0.3, MAG),
    ev('gwSetProp', 0.7, ''),
  ]);

  it('reports the state BEFORE the first marker', () => {
    expect(placeAt(lanes()[0], 0)).toBe(lanes()[0].initial);
    expect(placeAt(lanes()[0], 0.29)).toBe(lanes()[0].initial);
  });

  it('reports the state a marker puts it in, from that marker onward', () => {
    expect(placeAt(lanes()[0], 0.31)).toBe('offhand');
    expect(placeAt(lanes()[0], 0.69)).toBe('offhand');
  });

  it('takes effect ON the marker, not one frame after', () => {
    expect(placeAt(lanes()[0], 0.3)).toBe('offhand');
    expect(placeAt(lanes()[0], 0.7)).toBe('hidden');
  });

  it('holds the last state to the end', () => {
    expect(placeAt(lanes()[0], 1)).toBe('hidden');
  });

  it('clamps rather than throwing outside 0..1', () => {
    expect(placeAt(lanes()[0], -5)).toBe(lanes()[0].initial);
    expect(placeAt(lanes()[0], 5)).toBe('hidden');
  });

  it('always has an answer, at every time, for every lane', () => {
    const ls = propLanes([
      ev('gwSetProp', 0.2, 'A.One'), ev('gwSetHandProp', 0.5, 'B.Two'), ev('gwSetProp', 0.8, ''),
    ]);
    for (let t = 0; t <= 1.0001; t += 0.05) {
      for (const lane of ls) expect(placeAt(lane, t)).toBeTruthy();
    }
  });

  it('answers for every prop at once, keyed by item', () => {
    const at = placesAt(propLanes([
      ev('gwSetProp', 0.2, 'A.One'),
      ev('gwSetHandProp', 0.4, 'B.Two'),
    ]), 0.5);
    expect(at.get('A.One')).toBe('offhand');
    expect(at.get('B.Two')).toBe('righthand');
  });
});
