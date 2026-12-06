import { describe, expect, it } from 'vitest';
import type { ItemKind } from '@core/model/project';
import { rankLootModels, scriptItemKinds } from '@core/world/loot';

const SCRIPT = `module Base {
  item Magazine_Firearm { DisplayCategory = Literature, ItemType = base:literature, }
  item Bullets9mmBox { DisplayCategory = Ammo, ItemType = base:normal, }
  item ShotgunShells { DisplayCategory = Ammo, ItemType = base:normal, }
  item 9mmClip { DisplayCategory = Ammo, ItemType = base:normal, AmmoType = base:bullets_9mm, MaxAmmo = 15, }
  item Paperclip { DisplayCategory = Material, ItemType = base:normal, }
  item Screwdriver { DisplayCategory = ToolWeapon, ItemType = base:weapon, SubCategory = Stab, }
  item Pistol { DisplayCategory = Weapon, ItemType = base:weapon, SubCategory = Firearm, Ranged = true, }
  item Shotgun { DisplayCategory = Weapon, ItemType = base:weapon, SubCategory = Firearm, Ranged = true, }
}`;

const POOL = [
  'Base.Magazine_Firearm', 'Base.Paperclip', 'Base.ShotgunShells', 'Base.Key1', 'Base.9mmClip', 'Base.Bullets9mmBox',
];

describe('scriptItemKinds', () => {
  it('tells gun magazines and ammo from reading magazines', () => {
    expect(scriptItemKinds([{ rel: 'items.txt', text: SCRIPT }])).toMatchObject({
      'Base.Magazine_Firearm': 'generic',
      'Base.Bullets9mmBox': 'ammo',
      'Base.ShotgunShells': 'ammo',
      'Base.9mmClip': 'magazine',
      'Base.Paperclip': 'generic',
    });
  });

  it('counts only firearms as weapons, so screwdrivers and knives do not', () => {
    expect(scriptItemKinds([{ rel: 'items.txt', text: SCRIPT }])).toMatchObject({
      'Base.Screwdriver': 'generic',
      'Base.Pistol': 'weapon',
    });
  });

  it('keeps the first definition, as mods are listed before the game', () => {
    const mod = 'module Base { item Paperclip { DisplayCategory = Ammo, } }';
    expect(scriptItemKinds([{ rel: 'mod.txt', text: mod }, { rel: 'items.txt', text: SCRIPT }])['Base.Paperclip']).toBe('ammo');
  });
});

describe('rankLootModels', () => {
  const kinds = scriptItemKinds([{ rel: 'items.txt', text: SCRIPT }]);
  const kindOf = (id: string): ItemKind | undefined => kinds[id];

  it('puts magazines then ammo first for a magazine', () => {
    expect(rankLootModels('magazine', POOL, kindOf).slice(0, 3)).toEqual(['Base.9mmClip', 'Base.ShotgunShells', 'Base.Bullets9mmBox']);
  });

  it('puts ammo then magazines first for ammo', () => {
    expect(rankLootModels('ammo', POOL, kindOf).slice(0, 3)).toEqual(['Base.ShotgunShells', 'Base.Bullets9mmBox', 'Base.9mmClip']);
  });

  it('puts guns first for a gun, ahead of melee weapons', () => {
    const pool = ['Base.Screwdriver', 'Base.Paperclip', 'Base.Pistol', 'Base.Shotgun'];
    expect(rankLootModels('weapon', pool, kindOf).slice(0, 2)).toEqual(['Base.Pistol', 'Base.Shotgun']);
  });

  it('leaves the order alone for other items', () => {
    expect(rankLootModels('generic', POOL, kindOf)).toEqual(POOL);
  });
});
