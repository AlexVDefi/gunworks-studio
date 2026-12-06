import { describe, expect, it } from 'vitest';
import { captureRegistrationLua } from '@core/lua/lua-sandbox';
import { scanModFamilies } from '@core/gunworks/mod-families';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch } from '@core/model/patch';
import { gunFamily, setGunFamilyPatch } from '@core/model/ammo';
import { validate } from '@core/validate/rules';
import { fixFor } from '@core/validate/fixes';
import { emitGunworksLua } from '@core/emit/gunworks-emit';

const MARZ = `
local Ammo = require("WeaponSystems/Utils/Ammo")
Ammo.RegisterMultipleItemsWithFamilies({
    ["7.62x39mm"] = { "MarzGuns.AK47", "MarzGuns.762x39Magazine30_AK" },
})
Ammo.RegisterItemWithFamily("9mm", "MarzGuns.Glock")
Ammo.RegisterMultipleAmmoFamilies({
    ["7.62x39mm"] = {
        { type = "SWMG.762x39_Bullet", enum = SWMG_AmmoTypes.BULLET_762x39, profile = "762x39mmBaseAmmo" },
        { type = "SWMG.762x39_Bullet_ArmorPiercing", enum = SWMG_AmmoTypes.BULLET_762x39_ArmorPiercing },
    },
})
`;

function pack() {
  let p = emptyProject({ modId: 'Fam', name: 'Fam' });
  const built = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'AK47' });
  p = applyPatch(p, addGunPatch(built, p)).next;
  return { p, gun: built.fullType, mag: built.magazine!.id };
}

describe('round families registered in bulk', () => {
  it('are read, with each bullet keeping its enum as written', () => {
    const got = captureRegistrationLua(MARZ, 'Ammunition.lua');
    expect(got.itemFamilies).toEqual(expect.arrayContaining([
      { family: '7.62x39mm', items: ['MarzGuns.AK47', 'MarzGuns.762x39Magazine30_AK'] },
      { family: '9mm', items: ['MarzGuns.Glock'] },
    ]));
    expect(got.families).toEqual([{ family: '7.62x39mm', bullets: [
      { type: 'SWMG.762x39_Bullet', profile: '762x39mmBaseAmmo', enum: 'SWMG_AmmoTypes.BULLET_762x39' },
      { type: 'SWMG.762x39_Bullet_ArmorPiercing', enum: 'SWMG_AmmoTypes.BULLET_762x39_ArmorPiercing' },
    ] }]);
  });

  it('are found in installed mods, by the id other mods require them under', async () => {
    const src = {
      id: 'mod:GunsOfMarz:0', isMod: true, modId: 'GunsOfMarz', infoId: 'GunsOfMarz', modName: 'Guns of Marz',
      listDir: async (d: string) => (d === 'media/lua' ? [{ name: 'Ammunition.lua', kind: 'file' as const }] : []),
      readText: async () => MARZ,
    };
    const fams = await scanModFamilies([src]);
    expect(Object.keys(fams)).toEqual(['7.62x39mm']);
    expect(fams['7.62x39mm'].mods).toEqual(['GunsOfMarz']);
    expect(fams['7.62x39mm'].modNames).toEqual(['Guns of Marz']);
    expect(fams['7.62x39mm'].items).toContain('MarzGuns.AK47');
  });
});

describe('picking a round family for a gun', () => {
  it('lists the gun and its magazine, and drops the family it left', () => {
    const { p, gun, mag } = pack();
    const old = applyPatch(p, { label: 'old', ops: [{ op: 'set', path: ['gunworks', 'ammo', 'itemFamilies'], value: { Old_ammo: [gun] } }] }).next;
    const next = applyPatch(old, setGunFamilyPatch(old, gun, '7.62x39mm', 'GunsOfMarz')).next;
    expect(next.gunworks.ammo.itemFamilies).toEqual({ '7.62x39mm': [gun, mag] });
    expect(next.gunworks.ammo.familySources).toEqual({ '7.62x39mm': 'GunsOfMarz' });
    expect(gunFamily(next, gun)).toBe('7.62x39mm');
    const none = applyPatch(next, setGunFamilyPatch(next, gun, null)).next;
    expect(none.gunworks.ammo.itemFamilies).toEqual({});
    expect(none.gunworks.ammo.familySources).toEqual({});
  });

  it('asks for the mod that registers the rounds, and is satisfied once it is required', () => {
    const { p, gun } = pack();
    const picked = applyPatch(p, setGunFamilyPatch(p, gun, '7.62x39mm', 'GunsOfMarz')).next;
    const found = validate(picked).filter((f) => f.rule === 'GW017');
    expect(found).toHaveLength(1);
    expect(found[0].title).toMatch(/without its mod/);
    const fixed = applyPatch(picked, fixFor(picked, found[0])!).next;
    expect(fixed.meta.require).toContain('GunsOfMarz');
    expect(validate(fixed).filter((f) => f.rule === 'GW017')).toEqual([]);
  });

  it("writes the gun under the mod's family without registering its rounds again", () => {
    const { p, gun } = pack();
    const picked = applyPatch(p, setGunFamilyPatch(p, gun, '7.62x39mm', 'GunsOfMarz')).next;
    const lua = emitGunworksLua(picked).files.map((f) => f.body).join('\n');
    expect(lua).toContain('Ammo.RegisterItemWithFamily("7.62x39mm"');
    expect(lua).not.toContain('Ammo.RegisterAmmoFamily');
  });
});

describe("a pack's own round family", () => {
  it('is written with each bullet enum as code, not as a string', () => {
    const { p, gun } = pack();
    const own = applyPatch(p, { label: 'fam', ops: [
      { op: 'set', path: ['gunworks', 'ammo', 'families'], value: { '7.62x39mm': [{ type: 'SWMG.762x39_Bullet', enum: 'SWMG_AmmoTypes.BULLET_762x39' }] } },
      { op: 'set', path: ['gunworks', 'ammo', 'itemFamilies'], value: { '7.62x39mm': [gun] } },
    ] }).next;
    const lua = emitGunworksLua(own).files.map((f) => f.body).join('\n');
    expect(lua).toMatch(/enum = SWMG_AmmoTypes\.BULLET_762x39/);
    expect(lua).not.toContain('"SWMG_AmmoTypes.BULLET_762x39"');
  });
});
