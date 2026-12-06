import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { resolveLuaSpawns, scanLuaSpawns } from '@core/lua/spawn-scan';
import { classifyItem } from '@core/scripts/item-parse';
import { parseScriptText } from '@core/scripts/script-parser.js';
import { buildExternalIndex, type ScanSource } from '@core/import/external-index';
import { adoptMod, surveyMod } from '@core/import/adopt';
import { validate } from '@core/validate/rules';
import { isWeapon, type ItemKind } from '@core/model/project';
import { lootOf, luaSpawnText } from '@core/world/loot';

const INSERTION = `
require("Items/ProceduralDistributions")
local function addItem(distName, itemFullType, weight, distro) end
-- addItem("GunStoreCases", "Mod.Commented_Out", 1, pd)
addItem("GunStoreCases", "Mod.Rifle_Spawner", 10, pd)
Distribution.Insert("Base.556Box", 1, tables, "Mod.223_Box")
`;
const TABLE = `
local T = {}
T.ItemSpawnerMap = {
    ["Mod.Rifle_Spawner"] = {
        { { items = { "Mod.AK74", "Mod.Nested_Spawner" } }, { items = { "Mod.AK74Mag" }, maxAmountChance = 3 } },
    },
    ["Mod.Nested_Spawner"] = { { { items = { "Mod.SKS" } } } },
    ["Mod.Orphan_Spawner"] = { { { items = { "Mod.NeverPlaced" } } } },
}
T.VanillaWeaponMap = {
    ["Base.AssaultRifle"] = { { { items = { "Mod.M16A1" } } } },
}
T.Settings = {
    ["Mod.AK74"] = { magazines = { "Mod.Unplaced_Mag" } },
}
Underbarrel.Register({ attachment = "Mod.M203_Integrated", weapon = "Mod.M203_Weapon", model = "self" })
return T
`;
const KIND: Record<string, ItemKind> = {
  'Mod.Rifle_Spawner': 'spawner', 'Mod.Nested_Spawner': 'spawner', 'Mod.Orphan_Spawner': 'spawner',
  'Mod.AK74': 'weapon', 'Mod.SKS': 'weapon', 'Mod.NeverPlaced': 'weapon', 'Mod.M16A1': 'weapon', 'Mod.M203_Weapon': 'weapon',
  'Mod.AK74Mag': 'magazine', 'Mod.Unplaced_Mag': 'magazine', 'Mod.223_Box': 'ammo', 'Mod.M203_Integrated': 'weaponPart',
};

describe('a mod that spawns its guns from its own Lua', () => {
  it('reads what a loot file places, ignoring comments', () => {
    const r = scanLuaSpawns(INSERTION);
    expect(r.placed).toContain('Mod.Rifle_Spawner');
    expect(r.placed).toContain('Mod.223_Box');
    expect(r.placed).not.toContain('Mod.Commented_Out');
  });

  it('reads what each spawner can turn into', () => {
    const r = scanLuaSpawns(TABLE);
    expect(r.placed).toEqual([]);
    expect(r.turnsInto.find((t) => t.from === 'Mod.Rifle_Spawner')?.items).toEqual(['Mod.AK74', 'Mod.Nested_Spawner', 'Mod.AK74Mag']);
  });

  it('follows placed spawners, vanilla swaps and underbarrels to the guns, and nothing else', () => {
    const got = resolveLuaSpawns(
      [{ path: 'insert.lua', reading: scanLuaSpawns(INSERTION) }, { path: 'table.lua', reading: scanLuaSpawns(TABLE) }],
      (t) => KIND[t],
    );
    expect(got['Mod.AK74']).toEqual({ via: 'spawner', from: 'Mod.Rifle_Spawner', file: 'table.lua' });
    expect(got['Mod.SKS']).toMatchObject({ via: 'spawner', from: 'Mod.Nested_Spawner' });
    expect(got['Mod.M16A1']).toMatchObject({ via: 'replaces', from: 'Base.AssaultRifle' });
    expect(got['Mod.223_Box']).toEqual({ via: 'loot', file: 'insert.lua' });
    expect(got['Mod.NeverPlaced']).toBeUndefined();
    expect(got['Mod.Unplaced_Mag']).toBeUndefined();
    expect(got['Mod.M203_Weapon']).toEqual({ via: 'underbarrel', from: 'Mod.M203_Integrated', file: 'table.lua' });
    expect(got['Base.556Box']).toBeUndefined();
    expect(luaSpawnText(got['Mod.AK74'])).toBe("The mod's own Lua spawns it: it comes out of Rifle_Spawner.");
  });

  it('calls an item with no look of its own that becomes another on creation a spawner, not a gun', () => {
    const [mod] = parseScriptText(`module Mod {
      item Rifle_Spawner { ItemType = base:weapon, OnCreate = Mod_OnCreate.SelectItem, }
      item AK74 { ItemType = base:weapon, WeaponSprite = AK74, OnCreate = Mod_OnCreate.Setup, }
    }`) as Array<{ children: Parameters<typeof classifyItem>[0][] }>;
    expect(mod.children.map(classifyItem)).toEqual(['spawner', 'weapon']);
  });
});

function fsSource(root: string, id: string): ScanSource {
  return {
    id, isMod: true, modId: 'GunsOfMarz', modName: 'GunsOfMarz',
    async listDir(relDir) {
      try {
        return fs.readdirSync(path.join(root, relDir), { withFileTypes: true })
          .map((e) => ({ name: e.name, kind: e.isDirectory() ? 'dir' as const : 'file' as const }));
      } catch { return []; }
    },
    async readText(relPath) { return fs.readFileSync(path.join(root, relPath), 'utf8'); },
  };
}

const MARZ = 'c:/dev/mods/GunsOfMarz';
const marzRoots = ['42.16', 'common'].map((s) => path.join(MARZ, s)).filter((r) => fs.existsSync(path.join(r, 'media')));

describe.runIf(marzRoots.length)('taking over Guns of Marz', () => {
  it('keeps its spawners as spawners, and warns about none of its guns', async () => {
    const idx = await buildExternalIndex(marzRoots.map((r, i) => fsSource(r, `marz:${i}`)), { keepProps: true, skipAnimSets: true, whole: true });
    const survey = surveyMod(idx, { modId: 'GunsOfMarz', name: 'GunsOfMarz' });
    const { project } = adoptMod({ index: idx, survey, picks: survey.guns.map((g) => g.fullType), layout: {}, takeover: true });

    const spawners = Object.values(project.scripts.items).filter((i) => i.kind === 'spawner');
    expect(spawners.length).toBeGreaterThanOrEqual(40);
    expect(survey.guns.some((g) => /_Spawner$/.test(g.fullType))).toBe(false);

    const guns = Object.values(project.scripts.items).filter(isWeapon);
    const silent = guns.filter((g) => !project.world.luaSpawns?.[g.id] && !lootOf(project.world.distribution, g.id).length);
    const never = validate(project).filter((f) => f.rule === 'WORLD001');
    expect(never).toEqual([]);
    expect(silent.filter((g) => !/_Explosion$|BAYONET|Bayonet/.test(g.id))).toEqual([]);
  });

  it('still knows the mod spawns the guns when only some are picked, and copies none of its loot', async () => {
    const idx = await buildExternalIndex(marzRoots.map((r, i) => fsSource(r, `marz:${i}`)), { keepProps: true, skipAnimSets: true, whole: true });
    const survey = surveyMod(idx, { modId: 'GunsOfMarz', name: 'GunsOfMarz' });
    const picks = survey.guns.map((g) => g.fullType).filter((t) => /M60|MOSIN|REMINGTON_870|MP5$/i.test(t));
    expect(picks.length).toBeGreaterThanOrEqual(3);
    const { project } = adoptMod({ index: idx, survey, picks, layout: {} });

    expect(project.world.distribution).toEqual([]);
    expect(validate(project).filter((f) => f.rule === 'WORLD001')).toEqual([]);
    expect(Object.keys(project.world.luaSpawns ?? {}).every((t) => project.scripts.items[t])).toBe(true);
  });
});
