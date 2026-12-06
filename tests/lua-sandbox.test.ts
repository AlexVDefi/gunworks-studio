import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { captureRegistrationLua, isRetirable, runRegistrationLua } from '@core/lua/lua-sandbox';

const GS_LUA = fileURLToPath(new URL('./fixtures/gunsmithing-1.1.0/lua', import.meta.url));
const GUNSMITHING = `${GS_LUA}/shared/Gunsmithing/RegisterReloadAnims.lua`;

describe('running registration Lua in a sandbox', () => {
  it('reads profiles built by helper functions and registered on boot', () => {
    const regs = runRegistrationLua(`
      local ReloadAnim = require("WeaponSystems/Utils/ReloadAnim")
      local BASE = { "A.Paper" }
      local function profile(animId, props) return { animId = animId or "Default", archetype = "boltactionnomag",
        durations = { load = 6.5 }, partState = { props = props or BASE } } end
      Events.OnGameBoot.Add(function()
        ReloadAnim.RegisterMultipleWeapons({ ["A.One"] = profile(), ["A.Two"] = profile("Two", { "A.Ball" }) })
      end)
    `, 'r.lua');
    const by = Object.fromEntries(regs.map((r) => [r.fullType, r.profile]));
    expect(by['A.One']).toEqual({ animId: 'Default', archetype: 'boltactionnomag', durations: { load: 6.5 }, partState: { props: ['A.Paper'] } });
    expect((by['A.Two'] as { animId: string }).animId).toBe('Two');
  });

  it('takes the reload half of Gunworks.RegisterWeapon, single or a list', () => {
    const regs = runRegistrationLua(`
      local Gunworks = require("WeaponSystems/Gunworks")
      Gunworks.RegisterWeapon("A.Gun", { reload = { animId = "X" }, grip = { animId = "G" } })
      Gunworks.RegisterWeapon("A.Two", { reload = { { animId = "Y" }, { animId = "Z", when = { part = "p" } } } })
      Gunworks.RegisterWeapon("A.GripOnly", { grip = { animId = "G" } })
    `, 'g.lua');
    expect(regs.map((r) => `${r.fullType}:${(r.profile as { animId: string }).animId}`)).toEqual(['A.Gun:X', 'A.Two:Y', 'A.Two:Z']);
  });

  it('survives unknown globals, errors and runaway loops without hanging', () => {
    expect(runRegistrationLua('if getActivatedMods():contains("x") then end; local t = SandboxVars.Foo + 1', 'a.lua')).toEqual([]);
    expect(runRegistrationLua('error("boom")', 'b.lua')).toEqual([]);
    expect(runRegistrationLua('while true do end', 'c.lua')).toEqual([]);
    expect(runRegistrationLua('this is not lua', 'd.lua')).toEqual([]);
  });

  it('captures consumes, ammo families and animated parts, and says when that was all a file did', () => {
    const c = captureRegistrationLua(`
      local ReloadAnim = require("WeaponSystems/Utils/ReloadAnim")
      local Ammo = require("WeaponSystems/Utils/Ammo")
      local Animations = require("WeaponSystems/Utils/Animations")
      local function reg()
        ReloadAnim.RegisterConsumes("A.Gun", { "A.Cap" })
        Ammo.RegisterAmmoFamily("fam", { { type = "A.Ball" }, { type = "A.Minie", profile = "P" } })
        Ammo.RegisterItemWithFamily("fam", { "A.Gun" })
        Animations.RegisterWeaponWithAnimatedParts("A.Gun", { models = { open = "A.Open", locked = "A.Shut" } })
      end
      Events.OnGameBoot.Add(reg)
    `, 'r.lua');
    expect(c.pure).toBe(true);
    expect(c.consumes).toEqual([{ fullType: 'A.Gun', items: ['A.Cap'] }]);
    expect(c.families).toEqual([{ family: 'fam', bullets: [{ type: 'A.Ball' }, { type: 'A.Minie', profile: 'P' }] }]);
    expect(c.itemFamilies).toEqual([{ family: 'fam', items: ['A.Gun'] }]);
    expect(c.animatedParts).toEqual([{ fullType: 'A.Gun', entry: { models: { open: 'A.Open', locked: 'A.Shut' } } }]);
  });

  it('calls a file impure the moment it reaches past the registration surface', () => {
    const base = 'local ReloadAnim = require("WeaponSystems/Utils/ReloadAnim")\n';
    expect(captureRegistrationLua(`${base}ReloadAnim.RegisterConsumes("A.Gun", { "A.Cap" })`, 'a.lua').pure).toBe(true);
    expect(captureRegistrationLua(`${base}Events.OnTick.Add(function() end)`, 'b.lua').pure).toBe(false);
    expect(captureRegistrationLua(`${base}local p = getPlayer()`, 'c.lua').pure).toBe(false);
    expect(captureRegistrationLua(`${base}MyGlobal = 1`, 'd.lua').pure).toBe(false);
    expect(captureRegistrationLua(`${base}ReloadAnim.SomethingElse("x")`, 'e.lua').pure).toBe(false);
    expect(captureRegistrationLua('local X = require("Other/Thing")', 'f.lua').pure).toBe(false);
    expect(captureRegistrationLua('error("boom")', 'g.lua').pure).toBe(false);
  });

  it.skipIf(!fs.existsSync(GS_LUA))('retires only the Gunsmithing files that are registrations and nothing else', () => {
    const read = (rel: string) => captureRegistrationLua(fs.readFileSync(`${GS_LUA}/${rel}`, 'utf8'), rel);
    const reloads = read('shared/Gunsmithing/RegisterReloadAnims.lua');
    const ammo = read('shared/Gunsmithing/RegisterAmmoConfig.lua');
    expect(reloads.pure).toBe(true);
    expect(reloads.reloads.length).toBeGreaterThanOrEqual(8);
    expect(ammo.pure).toBe(true);
    expect(ammo.consumes.map((c) => c.fullType).sort()).toEqual([
      'Gunsmithing.ColtWalker_Percussion', 'Gunsmithing.Musket1855', 'Gunsmithing.Musket1855_Crafted', 'Gunsmithing.RemingtonArmy_Percussion',
    ]);
    expect(ammo.families.map((f) => f.family)).toEqual(['gunsmithing_rifled']);
    expect(ammo.itemFamilies[0].items).toContain('Gunsmithing.KentuckyRifle');
    expect(isRetirable(reloads) && isRetirable(ammo)).toBe(true);
    for (const f of ['client/Gunsmithing/DoubleBarrelLocks.lua', 'client/Gunsmithing/GunsmithingWear.lua', 'shared/Gunsmithing/GunsmithingCondition.lua', 'server/Gunsmithing/GunsmithingDistribution.lua']) {
      expect(isRetirable(read(f)), f).toBe(false);
    }
  });

  it.skipIf(!fs.existsSync(GUNSMITHING))('reads every Gunsmithing reload', () => {
    const regs = runRegistrationLua(fs.readFileSync(GUNSMITHING, 'utf8'), 'RegisterReloadAnims.lua');
    const by = Object.fromEntries(regs.map((r) => [r.fullType, r.profile as Record<string, unknown>]));
    expect(Object.keys(by).sort()).toContain('Gunsmithing.KentuckyRifle');
    expect(by['Gunsmithing.KentuckyRifle'].animId).toBe('Musket1770');
    expect(by['Gunsmithing.Musket1855'].animId).toBe('Musket1855');
    expect(by['Gunsmithing.DoubleBarrelFlintlockShotgun']).toMatchObject({ animId: 'FlintlockShotgun', archetype: 'doublebarrel', autoRack: false });
  });
});
