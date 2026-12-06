import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  baseClips, buildExternalIndex, externalGuns, itemIdClash, type ScanSource,
} from '@core/import/external-index';

function memSource(id: string, files: Record<string, string>, opts: Partial<ScanSource> = {}): ScanSource {
  const norm = (p: string) => p.replace(/^\/+|\/+$/g, '');
  return {
    id,
    isMod: opts.isMod ?? false,
    modId: opts.modId,
    modName: opts.modName,
    async listDir(relDir) {
      const prefix = norm(relDir) ? `${norm(relDir)}/` : '';
      const seen = new Map<string, 'file' | 'dir'>();
      for (const p of Object.keys(files)) {
        if (!p.startsWith(prefix)) continue;
        const rest = p.slice(prefix.length);
        if (!rest) continue;
        const slash = rest.indexOf('/');
        if (slash === -1) seen.set(rest, 'file');
        else seen.set(rest.slice(0, slash), 'dir');
      }
      return [...seen].map(([name, kind]) => ({ name, kind }));
    },
    async readText(relPath) {
      const v = files[norm(relPath)];
      if (v === undefined) throw new Error(`not found: ${relPath}`);
      return v;
    },
  };
}

const MOD_FILES: Record<string, string> = {
  'media/registries.lua': `
    AmmoType.register("mymod:bullet_762x39", "MyMod.Bullet762x39")
    ItemTag.register("mymod:ak_mag")
  `,
  'media/scripts/MyGuns/items/weapons.txt': `
    module MyMod
    {
        item AK74
        {
            ItemType = base:weapon,
            WeaponSprite = MyMod.AK74,
            MagazineType = MyMod.AK74Mag,
            ModelWeaponPart = MyMod.Scope MyMod.SCOPE none rail_up,
        }
        model AK74
        {
            mesh = weapons/AK74|AK74_BODY,
            texture = weapons/AK74,
            attachment rail_up { offset = 0 0.2 0, rotate = 0 0 0, }
        }
    }
  `,
  'media/lua/shared/MyMod/RegisterWeapons.lua': `
    local RateOfFire = require("WeaponSystems/Utils/RateOfFire")
    Events.OnGameBoot.Add(function()
        RateOfFire.RegisterWeapon("MyMod.AK74", { rpm = 600, enableSpread = true })
    end)
  `,
  'media/lua/server/MyMod/Distribution.lua': `
    local WeaponDistribution = require("Distribution/Functions")
    WeaponDistribution.Insert("Base.Pistol", 1.0, { ProceduralDistributions.list["GunStoreDisplayCase"] }, "MyMod.AK74")
  `,
  'media/anims_X/Bob/Bob_MyReload_Load.x': 'xof 0303txt',
  'media/AnimSets/player/actions/MyReload_Load.xml':
    '<animNode><m_Name>MyReload_Load</m_Name><m_AnimName>Bob_MyReload_Load</m_AnimName>'
    + '<m_Events><m_EventName>gwSetProp</m_EventName><m_TimePc>0.35</m_TimePc>'
    + '<m_ParameterValue>MyMod.AK74Mag</m_ParameterValue></m_Events></animNode>',
};

describe('buildExternalIndex', () => {
  it('collects items, models, clips, nodes and Gunworks calls from one mod', async () => {
    const idx = await buildExternalIndex([
      memSource('mymod', MOD_FILES, { isMod: true, modId: 'MyMod', modName: 'My Guns' }),
    ]);

    expect(idx.items['MyMod.AK74']?.kind).toBe('weapon');
    expect(idx.models.AK74?.attachments.rail_up.offset).toEqual([0, 0.2, 0]);
    expect(idx.clips.Bob_MyReload_Load?.format).toBe('x');
    expect(idx.mods.map((m) => m.modId)).toEqual(['MyMod']);
  });

  it('reads AmmoType and ItemTag out of registries.lua', async () => {
    const idx = await buildExternalIndex([memSource('m', MOD_FILES, { isMod: true, modId: 'MyMod' })]);
    expect(idx.ammoTypes).toEqual([{ id: 'mymod:bullet_762x39', item: 'MyMod.Bullet762x39' }]);
    expect(idx.itemTags).toContain('mymod:ak_mag');
  });

  it('records Gunworks registration calls with their confidence', async () => {
    const idx = await buildExternalIndex([memSource('m', MOD_FILES, { isMod: true, modId: 'MyMod' })]);
    const rof = idx.gunworksCalls.find((c) => c.fn === 'RegisterWeapon' && c.system === 'RateOfFire');
    expect(rof).toBeTruthy();
    expect(rof!.confidence).toBe('literal');
    expect(rof!.args![0]).toBe('MyMod.AK74');
  });

  it('reads the game\'s loot containers and the ones a mod defines', async () => {
    const game = memSource('game', {
      'media/lua/server/Items/ProceduralDistributions.lua': `ProceduralDistributions = {}
ProceduralDistributions.list = {
    GunStoreShotguns = { rolls = 4, items = { "Shotgun", 20, "Base.ShotgunShells", 10 }, junk = ClutterTables.BinJunk },
}`,
    }, { isMod: false });
    const mod = memSource('m', {
      'media/lua/server/MyLoot.lua': 'ProceduralDistributions.list.MyMod_Crate = { rolls = 1, items = {} }',
    }, { isMod: true, modId: 'MyMod' });
    const idx = await buildExternalIndex([game, mod]);
    expect(idx.lootContainers.GunStoreShotguns).toEqual({
      rolls: 4, items: [['Base.Shotgun', 20], ['Base.ShotgunShells', 10]], source: 'game',
    });
    expect(idx.lootContainers.MyMod_Crate).toMatchObject({ source: 'MyMod', items: [] });
  });

  it('keeps registration calls and ignores runtime helper calls', async () => {
    const content = memSource('pack', {
      'media/lua/shared/MyMod/Register.lua': `
        function MyHelper(weapon, ammo)
            local entry = Ammo.FindBulletEntry(weapon, ammo)
            StatsFactory.Snapshot(weapon, Ammo.RestoreStats)
            return entry
        end
        Ammo.RegisterRestoreStats({ "MaxDamage" })
      `,
    }, { isMod: true, modId: 'MyMod' });

    const idx = await buildExternalIndex([content]);
    expect(idx.gunworksCalls.map((c) => c.fn)).toEqual(['RegisterRestoreStats']);
  });

  it('skips the framework mod entirely, since it is not content', async () => {
    const framework = memSource('gw', {
      'media/lua/shared/WeaponSystems/Gunworks.lua': `
        function Gunworks.RegisterWeapon(fullType, spec)
            ReloadAnim.RegisterWeapon(fullType, spec.reload)
            GripAnim.RegisterWeapon(fullType, spec.grip)
        end
      `,
    }, { isMod: true, modId: 'SWMG' });

    const idx = await buildExternalIndex([framework]);
    expect(idx.gunworksCalls).toEqual([]);
  });

  it('flattens AnimSet nodes and keeps their prop-marker events', async () => {
    const idx = await buildExternalIndex([memSource('m', MOD_FILES, { isMod: true, modId: 'MyMod' })]);
    const node = idx.animNodes.MyReload_Load;
    expect(node?.animName).toBe('Bob_MyReload_Load');
    expect(node?.events[0]).toMatchObject({ event: 'gwSetProp', timePc: 0.35, value: 'MyMod.AK74Mag' });
  });

  it('lets an earlier source win, mirroring mod load order', async () => {
    const vanillaish = memSource('vanilla', {
      'media/scripts/base.txt': 'module MyMod { item AK74 { ItemType = base:normal, } }',
    });
    const mod = memSource('mod', MOD_FILES, { isMod: true, modId: 'MyMod' });
    const idx = await buildExternalIndex([mod, vanillaish]);
    expect(idx.items['MyMod.AK74'].kind).toBe('weapon');
  });

  it('can skip the AnimSet sweep, which is the slow part', async () => {
    const idx = await buildExternalIndex([memSource('m', MOD_FILES, { isMod: true, modId: 'MyMod' })], { skipAnimSets: true });
    expect(Object.keys(idx.animNodes)).toEqual([]);
    expect(Object.keys(idx.items).length).toBeGreaterThan(0);
  });

  it('survives a source that throws on every read', async () => {
    const broken: ScanSource = {
      id: 'broken', isMod: false,
      async listDir() { throw new Error('permission denied'); },
      async readText() { throw new Error('permission denied'); },
    };
    const idx = await buildExternalIndex([broken]);
    expect(idx.items).toEqual({});
  });
});

describe('index queries', () => {
  it('detects an item id already owned by another mod', async () => {
    const idx = await buildExternalIndex([memSource('m', MOD_FILES, { isMod: true, modId: 'MyMod' })]);
    expect(itemIdClash(idx, 'MyMod.AK74')?.modId).toBe('MyMod');
    expect(itemIdClash(idx, 'Nobody.Else')).toBeNull();
  });

  it('lists guns and base clips', async () => {
    const idx = await buildExternalIndex([memSource('m', MOD_FILES, { isMod: true, modId: 'MyMod' })]);
    expect(externalGuns(idx).map((g) => g.fullType)).toEqual(['MyMod.AK74']);
    expect(baseClips(idx)).toEqual(['Bob_MyReload_Load']);
  });
});

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const MODS_ROOT = 'C:/Users/RedChili/Zomboid/mods';
const haveInstall = fs.existsSync(path.join(INSTALL, 'media'));

function fsSource(root: string, opts: Partial<ScanSource> = {}): ScanSource {
  return {
    id: opts.id ?? root,
    isMod: opts.isMod ?? false,
    modId: opts.modId,
    modName: opts.modName,
    async listDir(relDir) {
      const dir = path.join(root, relDir);
      try {
        return fs.readdirSync(dir, { withFileTypes: true })
          .map((e) => ({ name: e.name, kind: e.isDirectory() ? 'dir' as const : 'file' as const }));
      } catch { return []; }
    },
    async readText(relPath) { return fs.readFileSync(path.join(root, relPath), 'utf8'); },
  };
}

describe.runIf(haveInstall)('against the real install', () => {
  it('indexes vanilla into a usable picture', async () => {
    const idx = await buildExternalIndex([fsSource(INSTALL)]);
    const guns = externalGuns(idx);
    const clips = baseClips(idx);
    const reloadNodes = Object.values(idx.animNodes).filter((n) => /reload|rack|load/i.test(n.nodeName));

    console.log(`  vanilla: ${Object.keys(idx.items).length} items, ${guns.length} guns,`,
      `${Object.keys(idx.models).length} models, ${clips.length} Bob_ clips,`,
      `${Object.keys(idx.animNodes).length} nodes (${reloadNodes.length} reload-ish)`);

    expect(guns.length).toBeGreaterThan(10);
    expect(Object.keys(idx.models).length).toBeGreaterThan(100);
    expect(clips.length).toBeGreaterThan(100);
    expect(Object.keys(idx.animNodes).length).toBeGreaterThan(500);
  }, 180_000);
});

const haveMods = fs.existsSync(MODS_ROOT);

describe.runIf(haveMods)('against real Gunworks packs', () => {
  it('reads registration calls and parts out of installed mods', async () => {
    const sources: ScanSource[] = [];
    for (const name of fs.readdirSync(MODS_ROOT)) {
      const dir = path.join(MODS_ROOT, name);
      let st: fs.Stats;
      try { st = fs.statSync(dir); } catch { continue; }
      if (!st.isDirectory()) continue;
      for (const sub of ['', 'common', ...fs.readdirSync(dir).filter((d) => /^\d+(\.\d+)*$/.test(d))]) {
        const cand = sub ? path.join(dir, sub) : dir;
        try {
          if (!fs.statSync(path.join(cand, 'media')).isDirectory()) continue;
        } catch { continue; }
        sources.push(fsSource(cand, { id: `${name}:${sub || 'root'}`, isMod: true, modId: name, modName: name }));
      }
    }

    const idx = await buildExternalIndex(sources, { skipAnimSets: true });
    const byConfidence = { literal: 0, alias: 0, unparsed: 0 };
    for (const c of idx.gunworksCalls) byConfidence[c.confidence]++;

    console.log(`  mods: ${idx.mods.length} mods, ${Object.keys(idx.items).length} items,`,
      `${externalGuns(idx).length} guns, ${idx.gunworksCalls.length} GW calls`,
      `(${byConfidence.literal}L/${byConfidence.alias}A/${byConfidence.unparsed}U),`,
      `${idx.ammoTypes.length} ammo types, ${Object.keys(idx.lootContainers).length} loot containers`);

    expect(sources.length).toBeGreaterThan(0);
    expect(Object.keys(idx.items).length).toBeGreaterThan(50);
    expect(idx.gunworksCalls.length).toBeGreaterThan(0);
  }, 180_000);
});
