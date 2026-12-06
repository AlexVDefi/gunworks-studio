import { describe, expect, it } from 'vitest';
import { buildGunCatalogue, searchGuns, statsToCopy, type GunRef } from '../core/browse/gun-catalogue';

const SRC = [
  { index: 0, label: 'Game', isMod: false },
  { index: 1, label: 'CoolGuns', isMod: true },
];

const script = (body: string) => ({ rel: 'media/scripts/x.txt', text: `module Base { ${body} }`, sourceIndex: 0 });

const M16 = `
  item M16
  {
    Type = Weapon,
    SubCategory = Firearm,
    DisplayName = M16 Assault Rifle,
    MaxDamage = 1.5,
    MinDamage = 0.9,
    MaxRange = 25,
    AimingTime = 40,
    MinAngle = 0.965,
    ClipSize = 30,
    AmmoType = Base.223Bullets,
    MagazineType = Base.223Clip,
    WeaponSprite = AssaultRifle,
  }
`;

const BAT = `
  item Bat
  {
    Type = Weapon,
    SubCategory = Swinging,
    DisplayName = Baseball Bat,
    MaxDamage = 2.0,
  }
`;

const SHOTGUN = `
  item Shotgun
  {
    Type = Weapon,
    SubCategory = Firearm,
    DisplayName = Shotgun,
    MaxDamage = 2.5,
    ProjectileCount = 5,
    AmmoType = Base.ShotgunShells,
  }
`;

describe('buildGunCatalogue', () => {
  it('finds firearms and leaves melee weapons out', () => {
    const refs = buildGunCatalogue([script(M16 + BAT + SHOTGUN)], SRC);
    expect(refs.map((r) => r.name).sort()).toEqual(['M16', 'Shotgun']);
  });

  it('reads the stats a script sets, and only those', () => {
    const [m16] = buildGunCatalogue([script(M16)], SRC);
    expect(m16.stats.MaxDamage).toBe(1.5);
    expect(m16.stats.MaxRange).toBe(25);
    expect(m16.stats.MinAngle).toBeCloseTo(0.965, 6);
    expect('RecoilDelay' in m16.stats).toBe(false);
    expect('SoundRadius' in m16.stats).toBe(false);
  });

  it('ignores keys that are not stats', () => {
    const [m16] = buildGunCatalogue([script(M16)], SRC);
    expect(Object.keys(m16.stats)).not.toContain('DisplayName');
    expect(Object.keys(m16.stats)).not.toContain('AmmoType');
    expect(Object.keys(m16.stats)).not.toContain('SubCategory');
  });

  it('carries the feed and ammo facts a picker needs', () => {
    const refs = buildGunCatalogue([script(M16 + SHOTGUN)], SRC);
    const m16 = refs.find((r) => r.name === 'M16')!;
    const sg = refs.find((r) => r.name === 'Shotgun')!;
    expect(m16.magFed).toBe(true);
    expect(m16.magazineType).toBe('Base.223Clip');
    expect(m16.ammoType).toBe('Base.223Bullets');
    expect(m16.modelName).toBe('AssaultRifle');
    expect(sg.magFed).toBe(false);
  });

  it('uses DisplayName, falling back to a spaced item name', () => {
    const refs = buildGunCatalogue([script(M16 + `
      item AssaultRifle2 { Type = Weapon, SubCategory = Firearm, MaxDamage = 1, }
    `)], SRC);
    expect(refs.find((r) => r.name === 'M16')!.label).toBe('M16 Assault Rifle');
    expect(refs.find((r) => r.name === 'AssaultRifle2')!.label).toBe('Assault Rifle 2');
  });

  it('lets the first source win, the way the game layers mods over vanilla', () => {
    const vanilla = { rel: 'a.txt', text: `module Base { ${M16} }`, sourceIndex: 0 };
    const modded = {
      rel: 'b.txt',
      text: 'module Base { item M16 { Type = Weapon, SubCategory = Firearm, MaxDamage = 99, } }',
      sourceIndex: 1,
    };
    const refs = buildGunCatalogue([vanilla, modded], SRC);
    expect(refs).toHaveLength(1);
    expect(refs[0].stats.MaxDamage).toBe(1.5);
  });

  it('sorts vanilla before mods, then alphabetically', () => {
    const modded = {
      rel: 'b.txt',
      text: 'module Base { item AAAMod { Type = Weapon, SubCategory = Firearm, DisplayName = AAA Mod Gun, MaxDamage = 1, } }',
      sourceIndex: 1,
    };
    const refs = buildGunCatalogue([script(M16 + SHOTGUN), modded], SRC);
    expect(refs.map((r) => r.isMod)).toEqual([false, false, true]);
    expect(refs[0].label).toBe('M16 Assault Rifle');
    expect(refs[1].label).toBe('Shotgun');
  });

  it('survives a script with no guns in it at all', () => {
    expect(buildGunCatalogue([script(BAT)], SRC)).toEqual([]);
    expect(buildGunCatalogue([], SRC)).toEqual([]);
  });
});

describe('statsToCopy', () => {
  const ref = (): GunRef => buildGunCatalogue([script(M16)], SRC)[0];

  it('hands over every stat by default', () => {
    const out = statsToCopy(ref());
    expect(out.MaxDamage).toBe(1.5);
    expect(out.ClipSize).toBe(30);
  });

  it('leaves out what the target should keep', () => {
    const out = statsToCopy(ref(), ['ClipSize']);
    expect(out.MaxDamage).toBe(1.5);
    expect('ClipSize' in out).toBe(false);
  });
});

describe('searchGuns', () => {
  const refs = () => buildGunCatalogue([script(M16 + SHOTGUN)], SRC);

  it('matches all the words, in any order', () => {
    expect(searchGuns(refs(), 'rifle m16').map((r) => r.name)).toEqual(['M16']);
    expect(searchGuns(refs(), 'assault').map((r) => r.name)).toEqual(['M16']);
  });

  it('returns everything for an empty query and nothing for a miss', () => {
    expect(searchGuns(refs(), '   ')).toHaveLength(2);
    expect(searchGuns(refs(), 'crossbow')).toHaveLength(0);
  });
});
