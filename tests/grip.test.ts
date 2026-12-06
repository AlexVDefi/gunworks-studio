import { describe, expect, it } from 'vitest';
import {
  GRIP_CLASSES, gripClassOf, gripClipLabel, gripClips, gripPhaseOf, gripPlan,
} from '../core/anim/grip-catalog';
import { copyCarries, copyGripAdjustment, gripProgress, type GripEntry } from '../core/anim/grip-edit';
import { setBoneKey, type Keyframes } from '../core/anim/pose-edit';

describe('the grip catalog', () => {
  it('has clips for every class it offers', () => {
    for (const c of GRIP_CLASSES) expect(gripClips(c).length).toBeGreaterThan(0);
  });

  it('sorts Idle-Aim clips as AIMING, not standing', () => {
    expect(gripPhaseOf('Bob_IdleAimRifle')).toBe('aim');
    expect(gripPhaseOf('Bob_IdleAimRifle_Up45')).toBe('aim');
    expect(gripPhaseOf('Bob_IdleRifle')).toBe('idle');
  });

  it('sorts a reload as a reload even with the class name buried in it', () => {
    expect(gripPhaseOf('Bob_Reload_Handgun_Rack')).toBe('reload');
    expect(gripPhaseOf('Bob_Reload_Shotgun_Load')).toBe('reload');
  });

  it('sorts movement and firing', () => {
    expect(gripPhaseOf('Bob_WalkRifle')).toBe('move');
    expect(gripPhaseOf('Bob_RunBat')).toBe('move');
    expect(gripPhaseOf('Bob_Equip_Rifle_Back')).toBe('move');
    expect(gripPhaseOf('Bob_AttackRifleUp45')).toBe('attack');
  });

  it('loses no clip to grouping', () => {
    for (const c of GRIP_CLASSES) {
      const grouped = gripPlan(c).flatMap((g) => g.clips);
      expect(grouped.length).toBe(new Set(grouped).size);
      expect(new Set(grouped)).toEqual(new Set(gripClips(c)));
    }
  });

  it('gives a clip a name a person would say', () => {
    expect(gripClipLabel('Bob_IdleRifle')).toBe('Standing');
    expect(gripClipLabel('Bob_IdleAimRifle_Up45')).toBe('Aim up 45');
    expect(gripClipLabel('Bob_WalkHandgun')).toBe('Walk');
  });

  it('shares the rifle hold with the shotgun and differs only on the reload', () => {
    const hold = (c: 'Rifle' | 'Shotgun') => gripClips(c).filter((x) => !/reload/i.test(x));
    expect(hold('Shotgun')).toEqual(hold('Rifle'));
    expect(gripClips('Shotgun').filter((x) => /reload/i.test(x)))
      .not.toEqual(gripClips('Rifle').filter((x) => /reload/i.test(x)));
  });

  it('guesses a class from an archetype, and admits when it cannot', () => {
    expect(gripClassOf('Revolver')).toBe('Revolver');
    expect(gripClassOf('shotgun')).toBe('Shotgun');
    expect(gripClassOf('MagazineRifle')).toBe('Rifle');
    expect(gripClassOf(undefined)).toBeNull();
    expect(gripClassOf('crossbow')).toBeNull();
  });

  it('has an answer for every Gunworks archetype', () => {
    expect(gripClassOf('doublebarrel')).toBe('Shotgun');
    expect(gripClassOf('lever')).toBe('Rifle');
    expect(gripClassOf('boltactionnomag')).toBe('Rifle');
    expect(gripClassOf('magazinehandgun')).toBe('Handgun');
  });

  it('trusts how the game holds the gun over how it reloads', () => {
    expect(gripClassOf('magazinehandgun', 'Rifle')).toBe('Rifle');
    expect(gripClassOf('boltactionnomag', 'Handgun')).toBe('Handgun');
    expect(gripClassOf('revolver', 'Handgun')).toBe('Revolver');
  });
});

const END = 4800;
const withKey = (bone: string, tick: number, x: number, endTick = END): Keyframes =>
  setBoneKey({}, bone, tick, { rot: [x, 0, 0], pos: [0, 0, 0] }, { endTick });

describe('copying an adjustment across a grip', () => {
  it('carries the edited bones onto a clip that had none', () => {
    const from = withKey('Bip01_L_Hand', 2400, 0.4);
    const next = copyGripAdjustment({ keyframes: from, endTick: END }, { keyframes: {}, endTick: END });
    expect(Object.keys(next)).toEqual(['Bip01_L_Hand']);
    expect(next['Bip01_L_Hand'].some((k) => Math.abs(k.rot[0] - 0.4) < 1e-9)).toBe(true);
  });

  it('RETIMES onto a shorter clip instead of dropping keys off the end', () => {
    const from = withKey('Bip01_L_Hand', 4800, 0.4);
    const next = copyGripAdjustment(
      { keyframes: from, endTick: 4800 },
      { keyframes: {}, endTick: 1200 },
    );
    const ticks = next['Bip01_L_Hand'].map((k) => k.tick);
    expect(Math.max(...ticks)).toBeLessThanOrEqual(1200);
    expect(ticks).toContain(1200);
  });

  it('never writes two keys on one tick when scaling down', () => {
    let from = withKey('Bip01_Spine', 100, 0.1);
    from = setBoneKey(from, 'Bip01_Spine', 101, { rot: [0.2, 0, 0], pos: [0, 0, 0] }, { endTick: END });
    const next = copyGripAdjustment({ keyframes: from, endTick: END }, { keyframes: {}, endTick: 48 });
    const ticks = next['Bip01_Spine'].map((k) => k.tick);
    expect(ticks.length).toBe(new Set(ticks).size);
    expect([...ticks]).toEqual([...ticks].sort((a, b) => a - b));
  });

  it('MERGES by default, so a target keeps a tweak the source never had', () => {
    const from = withKey('Bip01_L_Hand', 2400, 0.4);
    const to = withKey('Bip01_Head', 2400, 0.2);
    const next = copyGripAdjustment({ keyframes: from, endTick: END }, { keyframes: to, endTick: END });
    expect(Object.keys(next).sort()).toEqual(['Bip01_Head', 'Bip01_L_Hand']);
  });

  it('replaces outright when asked, which is how "make these identical" is said', () => {
    const from = withKey('Bip01_L_Hand', 2400, 0.4);
    const to = withKey('Bip01_Head', 2400, 0.2);
    const next = copyGripAdjustment({ keyframes: from, endTick: END }, { keyframes: to, endTick: END }, { replace: true });
    expect(Object.keys(next)).toEqual(['Bip01_L_Hand']);
  });

  it('copies only the named bones when asked', () => {
    let from = withKey('Bip01_L_Hand', 2400, 0.4);
    from = setBoneKey(from, 'Bip01_Head', 2400, { rot: [0.9, 0, 0], pos: [0, 0, 0] }, { endTick: END });
    const next = copyGripAdjustment(
      { keyframes: from, endTick: END },
      { keyframes: {}, endTick: END },
      { bones: ['Bip01_L_Hand'] },
    );
    expect(Object.keys(next)).toEqual(['Bip01_L_Hand']);
  });

  it('is a no-op when the source has nothing to give', () => {
    const to = withKey('Bip01_Head', 2400, 0.2);
    expect(copyGripAdjustment({ keyframes: {}, endTick: END }, { keyframes: to, endTick: END })).toBe(to);
  });

  it('names what a copy would carry, for a confirmation that is specific', () => {
    let from = withKey('Bip01_L_Hand', 2400, 0.4);
    from = setBoneKey(from, 'Bip01_Head', 2400, { rot: [0.9, 0, 0], pos: [0, 0, 0] }, { endTick: END });
    expect(copyCarries(from).sort()).toEqual(['Bip01_Head', 'Bip01_L_Hand']);
    expect(copyCarries(from, { bones: ['Bip01_Head'] })).toEqual(['Bip01_Head']);
  });
});

describe('grip progress', () => {
  const entry = (clipId: string, keyframes: Keyframes, done: boolean): GripEntry =>
    ({ clipId, gripClip: clipId, keyframes, done });

  it('counts done and edited separately, because they are different things', () => {
    const p = gripProgress([
      entry('a', withKey('Bip01_L_Hand', 0, 0.3), false),
      entry('b', {}, true),
      entry('c', withKey('Bip01_L_Hand', 0, 0.3), true),
      entry('d', {}, false),
    ]);
    expect(p).toEqual({ done: 2, edited: 2, total: 4 });
  });

  it('reports an untouched grip honestly', () => {
    expect(gripProgress([entry('a', {}, false)])).toEqual({ done: 0, edited: 0, total: 1 });
    expect(gripProgress([])).toEqual({ done: 0, edited: 0, total: 0 });
  });

  it('counts a pose edited in Survivor Studio, which has no keys here', () => {
    expect(gripProgress([{ ...entry('a', {}, false), linked: true }, entry('b', {}, false)])).toEqual({ done: 0, edited: 1, total: 2 });
  });
});
