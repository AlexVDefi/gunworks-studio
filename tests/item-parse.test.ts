import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  modelWeaponParts, parseModelWeaponPart, parseScriptFile, parseVec3, semiList, stripModule,
} from '@core/scripts/item-parse';
import { parseScriptText } from '@core/scripts/script-parser.js';

const WEAPON = `
module MarzGuns
{
    /* a real-shaped assault rifle block */
    item M16A1
    {
        MinDamage = 1.0,
        MaxDamage = 1.8,
        DisplayCategory = Weapon,
        ItemType = base:weapon,
        AmmoType = marzguns:bullet_556x45,
        MagazineType = MarzGuns.556x45Magazine30_STANAG,
        MaxAmmo = 30,
        WeaponReloadType = boltaction,
        WeaponSprite = MarzGuns.M16A1,
        Tags = base:hasmetal;base:firearm,
        ModelWeaponPart = MarzGuns.Bolt_Lock MarzGuns.M16A1_BOLT bolt_lock bolt_lock,
        ModelWeaponPart = MarzGuns.556x45Magazine30_STANAG MarzGuns.556x45Magazine30_STANAG magazine magazine,
        ModelWeaponPart = MarzGuns.Suppressor MarzGuns.SUPP none muzzle,
    }

    item Bolt_Lock
    {
        ItemType = base:weaponpart,
        DisplayCategory = WeaponPart,
        MountOn = MarzGuns.FakeItem,
        PartType = Bolt,
    }

    item Musket1770_RamRod
    {
        DisplayCategory = WeaponPart,
        ItemType = base:weaponpart,
        MountOn = Gunsmithing.Musket1770;Gunsmithing.KentuckyRifle,
        PartType = GunsmithingRamrod,
        StaticModel = Musket1770_RamRod,
    }

    model M16A1
    {
        mesh = weapons/firearms/M16A2|M16A2_BODY,
        texture = weapons/firearms/assault_rifles/AR15,
        scale = 0.8152,
        attachment muzzle
        {
            offset = 0.0000 0.4966 0.0247,
            rotate = -90 0 -180,
        }
        attachment magazine
        {
            offset = 0.0000 0.1030 0.0083,
            rotate = 0 0 0,
        }
    }
}
`;

describe('item script parsing', () => {
  const parsed = parseScriptFile(WEAPON, 'weapons.txt', 'MarzGuns');

  it('reads items with their module prefix', () => {
    expect(parsed.modules).toEqual(['MarzGuns']);
    expect(parsed.items.map((i) => i.fullType)).toContain('MarzGuns.M16A1');
  });

  it('classifies weapons, parts and generics apart', () => {
    const byName = Object.fromEntries(parsed.items.map((i) => [i.name, i]));
    expect(byName.M16A1.kind).toBe('weapon');
    expect(byName.Bolt_Lock.kind).toBe('weaponPart');
    expect(byName.Bolt_Lock.partType).toBe('Bolt');
  });

  it('reads MountOn as a semicolon list with modules stripped', () => {
    const ram = parsed.items.find((i) => i.name === 'Musket1770_RamRod')!;
    expect(ram.mountOn).toEqual(['Musket1770', 'KentuckyRifle']);
    expect(ram.partType).toBe('GunsmithingRamrod');
  });

  it('reads a model script with its sub-mesh, scale and sockets', () => {
    const m = parsed.models.find((x) => x.name === 'M16A1')!;
    expect(m.mesh).toBe('weapons/firearms/M16A2|M16A2_BODY');
    expect(m.scale).toBeCloseTo(0.8152, 4);
    expect(m.attachments.muzzle.offset[1]).toBeCloseTo(0.4966, 4);
    expect(m.attachments.muzzle.rotate).toEqual([-90, 0, -180]);
    expect(Object.keys(m.attachments).sort()).toEqual(['magazine', 'muzzle']);
  });

  it('survives comments and a BOM', () => {
    const withBom = '\uFEFF' + WEAPON;
    expect(parseScriptFile(withBom, 'f.txt').items.length).toBe(parsed.items.length);
  });

  it('returns empty rather than throwing on garbage', () => {
    const out = parseScriptFile('module { { { nonsense', 'f.txt');
    expect(out.items).toEqual([]);
  });
});

describe('ModelWeaponPart', () => {
  it('reads all four tokens and strips modules', () => {
    const p = parseModelWeaponPart('MarzGuns.Bolt_Lock MarzGuns.M16A1_BOLT bolt_lock bolt_lock')!;
    expect(p).toEqual({
      partName: 'Bolt_Lock', modelName: 'M16A1_BOLT',
      partItem: 'MarzGuns.Bolt_Lock', partModel: 'MarzGuns.M16A1_BOLT',
      attachSelf: 'bolt_lock', attachParent: 'bolt_lock',
    });
  });

  it('treats "none" and a missing token as null', () => {
    const p = parseModelWeaponPart('Mod.Supp Mod.SUPP none muzzle')!;
    expect(p.attachSelf).toBeNull();
    expect(p.attachParent).toBe('muzzle');
    expect(parseModelWeaponPart('Mod.A Mod.B')!.attachParent).toBeNull();
  });

  it('rejects a line with too few tokens', () => {
    expect(parseModelWeaponPart('OnlyOne')).toBeNull();
  });

  it('collects every line on an item, not just the first', () => {
    const blocks = parseScriptText(WEAPON) as { children: unknown[] }[];
    const module = blocks[0] as { children: { type: string; name: string; props: Map<string, string[]> }[] };
    const m16 = module.children.find((c) => c.name === 'M16A1')!;
    const parts = modelWeaponParts(m16 as never);
    expect(parts).toHaveLength(3);
    expect(parts.map((p) => p.partName)).toEqual(['Bolt_Lock', '556x45Magazine30_STANAG', 'Suppressor']);
  });
});

describe('small helpers', () => {
  it('parses vectors and tolerates short ones', () => {
    expect(parseVec3('1 -2.5 3')).toEqual([1, -2.5, 3]);
    expect(parseVec3(undefined)).toEqual([0, 0, 0]);
    expect(parseVec3('1')).toEqual([1, 0, 0]);
  });
  it('splits semicolon lists', () => {
    expect(semiList('a; b ;c')).toEqual(['a', 'b', 'c']);
    expect(semiList('')).toEqual([]);
  });
  it('strips modules', () => {
    expect(stripModule('Mod.Item')).toBe('Item');
    expect(stripModule('Item')).toBe('Item');
  });
});

const MODS = 'C:/dev/mods';
const REAL = [
  { name: 'GunsOfMarz', dir: path.join(MODS, 'GunsOfMarz') },
  { name: 'Gunsmithing', dir: path.join(MODS, 'Gunsmithing') },
];
const available = REAL.filter((r) => fs.existsSync(r.dir));

describe.runIf(available.length > 0)('real Gunworks packs', () => {
  for (const pack of available) {
    it(`parses every script in ${pack.name} without throwing`, () => {
      const files: string[] = [];
      (function walk(dir: string) {
        let entries: fs.Dirent[];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
          const p = path.join(dir, e.name);
          if (e.isDirectory()) walk(p);
          else if (e.name.toLowerCase().endsWith('.txt') && p.includes('scripts')) files.push(p);
        }
      })(pack.dir);

      let items = 0, models = 0, weapons = 0, parts = 0, sockets = 0;
      for (const f of files) {
        const out = parseScriptFile(fs.readFileSync(f, 'utf8'), f);
        items += out.items.length;
        models += out.models.length;
        weapons += out.items.filter((i) => i.kind === 'weapon').length;
        parts += out.items.filter((i) => i.kind === 'weaponPart').length;
        sockets += out.models.reduce((n, m) => n + Object.keys(m.attachments).length, 0);
      }
      expect(files.length).toBeGreaterThan(0);
      expect(items).toBeGreaterThan(10);
      expect(weapons).toBeGreaterThan(0);
      expect(models).toBeGreaterThan(0);
      expect(sockets).toBeGreaterThan(0);
      console.log(`  ${pack.name}: ${files.length} files, ${items} items (${weapons} weapons, ${parts} parts), ${models} models, ${sockets} sockets`);
    });
  }
});
