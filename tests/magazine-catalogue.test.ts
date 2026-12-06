import { describe, expect, it } from 'vitest';
import { buildMagazineCatalogue } from '@core/browse/magazine-catalogue';

const game = `module Base {
  item 556Clip { DisplayCategory = Ammo, ItemType = base:normal, AmmoType = base:bullets_556, MaxAmmo = 30, }
  item AssaultRifle { ItemType = base:weapon, SubCategory = Firearm, AmmoType = base:bullets_556, MagazineType = Base.556Clip, WeaponSprite = AssaultRifle, }
  item 556Bullets { DisplayCategory = Ammo, ItemType = base:normal, AmmoType = base:bullets_556, }
}`;
const mod = `module Marz { item DrumMag { ItemType = base:normal, AmmoType = base:bullets_556, MaxAmmo = 100, } }`;
const sources = [{ index: 0, label: 'Base game', isMod: false }, { index: 1, label: 'Marz', isMod: true }];

describe('the magazine catalogue', () => {
  const mags = buildMagazineCatalogue([
    { rel: 'media/scripts/items.txt', text: game, sourceIndex: 0 },
    { rel: 'media/scripts/marz.txt', text: mod, sourceIndex: 1 },
  ], sources);

  it('lists magazines only, with the round they hold and their size', () => {
    expect(mags.map((m) => [m.fullType, m.ammoType, m.maxAmmo, m.isMod])).toEqual([
      ['Base.556Clip', 'base:bullets_556', 30, false],
      ['Marz.DrumMag', 'base:bullets_556', 100, true],
    ]);
  });
});
