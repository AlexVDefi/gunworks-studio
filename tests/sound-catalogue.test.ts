import { describe, expect, it } from 'vitest';
import { buildSoundCatalogue, soundsForSlot, type SoundRef } from '../core/browse/sound-catalogue';

const SRC = [
  { index: 0, label: 'Base game', isMod: false },
  { index: 1, label: 'CoolGuns', isMod: true },
];

const file = (text: string, sourceIndex = 0) => ({ rel: 'media/scripts/s.txt', text, sourceIndex });

const VANILLA = `
module Base
{
    sound M16Shoot
    {
        category = Firearm,
        clip
        {
            event = Weapon/Firearm/M16/Shoot,
            distanceMax = 150,
        }
    }

    sound M16RifleRack
    {
        category = Firearm,
        clip { event = Weapon/Firearm/M16/Rack, }
    }

    sound ShellFall
    {
        category = Item,
        clip { event = Bullet/ShellFall, }
    }
}
`;

describe('buildSoundCatalogue', () => {
  it('finds every sound block and its category', () => {
    const all = buildSoundCatalogue([file(VANILLA)], SRC);
    expect(all.map((s) => s.name)).toEqual(['M16RifleRack', 'M16Shoot', 'ShellFall']);
    expect(all.find((s) => s.name === 'M16Shoot')!.category).toBe('Firearm');
    expect(all.find((s) => s.name === 'ShellFall')!.category).toBe('Item');
  });

  it('is not confused by the nested clip block', () => {
    const all = buildSoundCatalogue([file(VANILLA)], SRC);
    expect(all).toHaveLength(3);
  });

  it('lets the first source win', () => {
    const modded = file('module Base { sound M16Shoot { category = Modded, } }', 1);
    const all = buildSoundCatalogue([file(VANILLA), modded], SRC);
    expect(all.filter((s) => s.name === 'M16Shoot')).toHaveLength(1);
    expect(all.find((s) => s.name === 'M16Shoot')!.category).toBe('Firearm');
  });

  it('carries a mod sound through, marked as one', () => {
    const modded = file('module Base { sound MyGunBlast { category = Firearm, } }', 1);
    const all = buildSoundCatalogue([file(VANILLA), modded], SRC);
    const mine = all.find((s) => s.name === 'MyGunBlast')!;
    expect(mine.isMod).toBe(true);
    expect(mine.source).toBe('CoolGuns');
  });

  it('skips files with no sounds, and survives an empty workspace', () => {
    expect(buildSoundCatalogue([file('module Base { item Axe { Type = Weapon, } }')], SRC)).toEqual([]);
    expect(buildSoundCatalogue([], SRC)).toEqual([]);
  });

  it('does not mistake a word containing "sound" for a block', () => {
    const tricky = file('module Base { item X { SoundRadius = 50, soundMap = nothing, } }');
    expect(buildSoundCatalogue([tricky], SRC)).toEqual([]);
  });
});

describe('soundsForSlot', () => {
  const all = (): SoundRef[] => buildSoundCatalogue([file(`
module Base
{
    sound M16Shoot { category = Firearm, }
    sound M16Rack { category = Firearm, }
    sound ShotgunShoot { category = Firearm, }
    sound PistolRack { category = Firearm, }
    sound MyGun_Fire { category = Firearm, }
}
`)], SRC);

  it('puts the sounds for that slot first', () => {
    const out = soundsForSlot(all(), 'Rack').map((s) => s.name);
    expect(out.slice(0, 2).sort()).toEqual(['M16Rack', 'PistolRack']);
  });

  it('puts the chosen gun family above everything', () => {
    const out = soundsForSlot(all(), 'Shoot', 'M16').map((s) => s.name);
    expect(out[0]).toBe('M16Shoot');
    expect(out.indexOf('M16Rack')).toBeLessThan(out.indexOf('PistolRack'));
  });

  it('RANKS rather than filters, so an oddly named sound is still reachable', () => {
    const out = soundsForSlot(all(), 'Shoot').map((s) => s.name);
    expect(out).toContain('MyGun_Fire');
    expect(out).toHaveLength(5);
  });

  it('leaves the list alone when nothing is asked for', () => {
    expect(soundsForSlot(all(), '').map((s) => s.name)).toEqual(
      all().map((s) => s.name).sort((a, b) => a.localeCompare(b)),
    );
  });

  it('ignores a one-letter family, which would match half the list', () => {
    const out = soundsForSlot(all(), 'Rack', 'M').map((s) => s.name);
    expect(out.slice(0, 2).sort()).toEqual(['M16Rack', 'PistolRack']);
  });
});
