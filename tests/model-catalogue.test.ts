import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildModelCatalogue, catalogueSummary, type ScriptText } from '@core/browse/model-catalogue';

const SOURCES = [
  { index: 0, label: 'MyMod', isMod: true },
  { index: 1, label: 'Game', isMod: false },
];

const VANILLA_SCRIPTS = `
module Base
{
    item AssaultRifle
    {
        DisplayName = M16,
        ItemType = base:weapon,
        WeaponSprite = AssaultRifle,
        ModelWeaponPart = Base.x2Scope Base.x2Scope scope rail_up,
    }

    item x2Scope
    {
        ItemType = base:weaponpart,
        PartType = Scope,
        StaticModel = x2Scope,
    }

    item Doorknob
    {
        WorldStaticModel = DoorknobGround,
    }

    model AssaultRifle
    {
        mesh = weapons/firearm/AssaultRifle|Body,
        texture = weapons/firearm/AssaultRifle,
        attachment rail_up
        {
            offset = 0.0 0.1 0.0,
            rotate = 0.0 0.0 0.0,
        }
    }

    model x2Scope
    {
        mesh = weapons/attachments/x2Scope,
        texture = weapons/attachments/x2Scope,
    }

    model DoorknobGround
    {
        mesh = furniture/DoorknobGround,
        static = true,
    }

    model Unused
    {
        mesh = misc/Unused,
    }
}
`;

const MOD_SCRIPTS = `
module MyMod
{
    item AK74
    {
        ItemType = base:weapon,
        WeaponSprite = MyMod.AK74,
    }

    model AK74
    {
        mesh = weapons/marz/AK74,
        texture = marz/AK74,
        scale = 0.9,
    }

    model AssaultRifle
    {
        mesh = weapons/replaced/AssaultRifle,
    }
}
`;

const files: ScriptText[] = [
  { rel: 'media/scripts/mod.txt', text: MOD_SCRIPTS, sourceIndex: 0 },
  { rel: 'media/scripts/vanilla.txt', text: VANILLA_SCRIPTS, sourceIndex: 1 },
];

describe('buildModelCatalogue', () => {
  const all = buildModelCatalogue(files, SOURCES);
  const byName = (n: string) => all.filter((e) => e.name === n);

  it('carries what a thumbnail needs', () => {
    const [rifle] = byName('AssaultRifle').filter((e) => e.module === 'Base');
    expect(rifle.mesh).toBe('weapons/firearm/AssaultRifle');
    expect(rifle.subMesh).toBe('Body');
    expect(rifle.texture).toBe('weapons/firearm/AssaultRifle');
    expect(rifle.folder).toBe('weapons/firearm');
    expect(rifle.attachments.rail_up.offset).toEqual([0, 0.1, 0]);
  });

  it('says what each model is for', () => {
    expect(byName('AssaultRifle').find((e) => e.module === 'Base')?.use).toBe('weapon');
    expect(byName('AK74')[0].use).toBe('weapon');
    expect(byName('x2Scope')[0].use).toBe('part');
    expect(byName('DoorknobGround')[0].use).toBe('part');
    expect(byName('Unused')[0].use).toBe('other');
  });

  it('names what uses a model', () => {
    expect(byName('AssaultRifle').find((e) => e.module === 'Base')?.usedBy).toEqual(['Base.AssaultRifle']);
  });

  it('keeps both modules apart and lets the earlier source win within one', () => {
    expect(byName('AssaultRifle').map((e) => e.fullType).sort())
      .toEqual(['Base.AssaultRifle', 'MyMod.AssaultRifle']);
    expect(byName('AssaultRifle').find((e) => e.module === 'MyMod')?.mesh).toBe('weapons/replaced/AssaultRifle');
  });

  it('drops a duplicate fullType, because the game keeps only one', () => {
    const dup = buildModelCatalogue(
      [{ rel: 'a.txt', text: MOD_SCRIPTS, sourceIndex: 0 }, { rel: 'b.txt', text: MOD_SCRIPTS, sourceIndex: 1 }],
      SOURCES,
    );
    expect(dup.filter((e) => e.fullType === 'MyMod.AK74')).toHaveLength(1);
    expect(dup.find((e) => e.fullType === 'MyMod.AK74')?.source).toBe('MyMod');
  });

  it('summarises', () => {
    expect(catalogueSummary(all)).toEqual({ total: 6, weapons: 3, parts: 2, sources: 2 });
  });
});

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const MODS_ROOT = 'C:/Users/RedChili/Zomboid/mods';
const haveInstall = fs.existsSync(path.join(INSTALL, 'media', 'scripts'));

function scriptsUnder(root: string, sourceIndex: number): ScriptText[] {
  const out: ScriptText[] = [];
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) walk(abs);
      else if (e.name.toLowerCase().endsWith('.txt')) {
        out.push({ rel: abs, text: fs.readFileSync(abs, 'utf8'), sourceIndex });
      }
    }
  };
  walk(path.join(root, 'media', 'scripts'));
  return out;
}

describe.runIf(haveInstall)('against the real install', () => {
  it('lists every model with a mesh, and knows which are weapons', () => {
    const sources = [{ index: 0, label: 'Game', isMod: false }];
    const files = scriptsUnder(INSTALL, 0);
    const t0 = Date.now();
    const all = buildModelCatalogue(files, sources);
    const ms = Date.now() - t0;
    const s = catalogueSummary(all);

    const withTexture = all.filter((e) => e.texture).length;
    console.log(`  vanilla: ${s.total} models (${s.weapons} weapon, ${s.parts} part),`,
      `${withTexture} with a texture, from ${files.length} script files, in ${ms}ms`);

    expect(s.total).toBeGreaterThan(500);
    expect(s.weapons).toBeGreaterThan(10);
    expect(ms).toBeLessThan(4000);
    expect(withTexture / s.total).toBeGreaterThan(0.7);
  }, 60_000);
});

const haveMods = fs.existsSync(MODS_ROOT);

describe.runIf(haveInstall && haveMods)('across the install and every installed mod', () => {
  it('keeps each mod as its own source', () => {
    const sources = [{ index: 0, label: 'Game', isMod: false }];
    const files = scriptsUnder(INSTALL, 0);

    for (const name of fs.readdirSync(MODS_ROOT)) {
      const dir = path.join(MODS_ROOT, name);
      try { if (!fs.statSync(dir).isDirectory()) continue; } catch { continue; }
      for (const sub of ['', 'common', ...fs.readdirSync(dir).filter((d) => /^\d+(\.\d+)*$/.test(d))]) {
        const cand = sub ? path.join(dir, sub) : dir;
        if (!fs.existsSync(path.join(cand, 'media', 'scripts'))) continue;
        const index = sources.length;
        sources.push({ index, label: name, isMod: true });
        files.push(...scriptsUnder(cand, index));
      }
    }

    const t0 = Date.now();
    const all = buildModelCatalogue(files, sources);
    const ms = Date.now() - t0;
    const s = catalogueSummary(all);
    const modded = all.filter((e) => e.isMod).length;
    const folders = new Set(all.map((e) => e.folder)).size;

    console.log(`  install + mods: ${s.total} models (${modded} from ${s.sources - 1} mods),`,
      `${s.weapons} weapon, ${s.parts} part, ${folders} folders, ${files.length} files, ${ms}ms`);

    expect(s.sources).toBeGreaterThan(2);
    expect(modded).toBeGreaterThan(0);
    expect(s.weapons).toBeGreaterThan(20);
  }, 120_000);
});
