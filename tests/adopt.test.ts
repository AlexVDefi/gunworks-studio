import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildExternalIndex, type ScanSource } from '@core/import/external-index';
import { adoptMod, assetRefs, surveyMod } from '@core/import/adopt';
import { emitItemScript } from '@core/emit/script-emit';
import { parseScriptFile } from '@core/scripts/item-parse';
import { validate } from '@core/validate/rules';
import { planFiles } from '@core/emit/plan';
import { isWeapon } from '@core/model/project';

const MOD_FILES: Record<string, string> = {
  'media/registries.lua': `
    AmmoType.register("marz:762x39", "MarzGuns.Bullet762x39")
  `,
  'media/scripts/MarzGuns/weapons.txt': `
    module MarzGuns
    {
        item AK74
        {
            DisplayName = AK-74,
            DisplayCategory = Weapon,
            ItemType = base:weapon,
            Icon = AK74,
            Weight = 3.4,
            Ranged = true,
            TwoHandWeapon = true,
            WeaponSprite = MarzGuns.AK74,
            AmmoType = marz:762x39,
            MagazineType = MarzGuns.AK74Mag,
            MaxAmmo = 30,
            WeaponReloadType = boltaction,
            FireMode = Auto,
            FireModePossibilities = Auto/Single,
            MinDamage = 1.1,
            MaxDamage = 1.9,
            RecoilDelay = 14,
            SwingSound = M16Shoot,
            SomethingWeDoNotModel = 42,
            ModelWeaponPart = MarzGuns.AK74Scope MarzGuns.AK74_SCOPE scope_mount rail_up,
            ModelWeaponPart = Base.x2Scope Base.x2Scope scope rail_up,
            ModelWeaponPart = MarzGuns.AK74Supp MarzGuns.AK74_SUPP none muzzle,
        }

        item AK74Mag
        {
            DisplayName = AK-74 Magazine,
            DisplayCategory = Ammo,
            ItemType = base:normal,
            Icon = AK74Mag,
            Weight = 0.4,
            MaxAmmo = 30,
            AmmoType = marz:762x39,
            GunType = MarzGuns.AK74,
        }

        item Bullet762x39
        {
            DisplayName = 7.62x39 Round,
            DisplayCategory = Ammo,
            ItemType = base:normal,
            Icon = Bullet762,
            Weight = 0.01,
        }

        item AK74Scope
        {
            DisplayName = AK-74 Scope,
            DisplayCategory = WeaponPart,
            ItemType = base:weaponpart,
            PartType = Scope,
            Weight = 0.4,
            StaticModel = AK74_SCOPE,
            MountOn = MarzGuns.AK74,
        }

        item AK74Supp
        {
            DisplayName = AK-74 Suppressor,
            ItemType = base:weaponpart,
            PartType = Canon,
            Weight = 0.3,
            StaticModel = AK74_SUPP,
        }

        item Musket
        {
            DisplayName = Musket,
            ItemType = base:weapon,
            WeaponSprite = MarzGuns.Musket,
            WeaponReloadType = boltactionnomag,
            MaxAmmo = 1,
            Weight = 4,
        }

        item Spear
        {
            DisplayName = Spear,
            ItemType = base:weapon,
            WeaponSprite = SpearHuntingKnife,
            Weight = 2,
        }
    }
  `,
  'media/scripts/MarzGuns/models.txt': `
    module MarzGuns
    {
        model AK74
        {
            mesh = weapons/marz/AK74,
            texture = marz/AK74,
            scale = 0.9,
            attachment rail_up
            {
                offset = 0.0 0.21 0.0,
                rotate = 0.0 0.0 90.0,
            }
            attachment muzzle
            {
                offset = 0.0 0.0 0.45,
                rotate = 0.0 0.0 0.0,
            }
        }

        model AK74_SCOPE
        {
            mesh = weapons/marz/AK74_SCOPE,
            texture = marz/AK74,
            attachment scope_mount
            {
                offset = 0.0 -0.02 0.0,
                rotate = 0.0 0.0 0.0,
            }
        }

        model AK74_SUPP
        {
            mesh = weapons/marz/AK74_SUPP,
            static = true,
        }

        model Musket
        {
            mesh = weapons/marz/Musket,
        }
    }
  `,
  'media/lua/shared/MarzGuns/RegisterWeapons.lua': `
    require "Gunworks"
    Gunworks.RegisterWeapon("MarzGuns.AK74", { reload = { animId = "MarzAK74" } })
  `,
};

function memSource(files: Record<string, string>, opts: Partial<ScanSource> = {}): ScanSource {
  return {
    id: 'mod', isMod: true, modId: 'MarzGuns', modName: 'Guns of Marz', ...opts,
    async listDir(relDir) {
      const prefix = relDir ? `${relDir}/` : '';
      const seen = new Map<string, { name: string; kind: 'file' | 'dir' }>();
      for (const p of Object.keys(files)) {
        if (!p.startsWith(prefix)) continue;
        const rest = p.slice(prefix.length);
        if (!rest) continue;
        const slash = rest.indexOf('/');
        const name = slash < 0 ? rest : rest.slice(0, slash);
        seen.set(name, { name, kind: slash < 0 ? 'file' : 'dir' });
      }
      return [...seen.values()];
    },
    async readText(relPath) {
      const hit = files[relPath];
      if (hit === undefined) throw new Error(`not found: ${relPath}`);
      return hit;
    },
  };
}

const indexOfMod = () => buildExternalIndex([memSource(MOD_FILES)], { keepProps: true });

const adoptAll = async () => {
  const idx = await indexOfMod();
  const survey = surveyMod(idx);
  return { idx, survey, ...adoptMod({ index: idx, survey, picks: survey.guns.map((g) => g.fullType), layout: {} }) };
};

describe('surveyMod', () => {
  it('finds the guns with what they bring with them', async () => {
    const { survey } = await adoptAll();
    expect(survey.module).toBe('MarzGuns');
    expect(survey.guns.map((g) => g.fullType))
      .toEqual(['MarzGuns.AK74', 'MarzGuns.Musket', 'MarzGuns.Spear']);

    const ak = survey.guns[0];
    expect(ak.displayName).toBe('AK-74');
    expect(ak.archetype).toBe('magazine');
    expect(ak.magazineType).toBe('MarzGuns.AK74Mag');
    expect(ak.brings).toEqual([
      'MarzGuns.AK74Mag', 'MarzGuns.AK74Scope', 'MarzGuns.AK74Supp', 'MarzGuns.Bullet762x39',
    ]);
    expect(ak.parts.find((p) => p.itemFullType === 'Base.x2Scope')?.inThisMod).toBe(false);
  });

  it('gives a gun with no magazine a feed type that does not need one', async () => {
    const { survey } = await adoptAll();
    const musket = survey.guns.find((g) => g.name === 'Musket')!;
    expect(musket.archetype).toBe('boltactionnomag');
    expect(musket.feedsFromMagazine).toBe(false);
  });

  it('does not call vanilla ammunition or a vanilla magazine another mod\'s', async () => {
    const idx = await buildExternalIndex([memSource({
      'media/scripts/guns.txt': `module NA { item G36C { ItemType = base:weapon, WeaponSprite = G36C,
        Ranged = true, AmmoType = base:bullets_556, MagazineType = Base.556Clip, } }`,
    })], { keepProps: true });
    const [gun] = surveyMod(idx).guns;
    expect(gun.notes.filter((n) => /another mod|other mod/.test(n))).toEqual([]);
  });

  it('reports the mod\'s own Gunworks registrations rather than pretending to read them', async () => {
    const { survey } = await adoptAll();
    const gw = survey.registrations.find((r) => r.fn === 'RegisterWeapon');
    expect(gw).toMatchObject({ system: 'Gunworks', found: 1, readable: 1 });
  });

  it('lists the files an adoption has to read', async () => {
    const { idx, survey } = await adoptAll();
    const refs = assetRefs(idx, survey.guns.map((g) => g.fullType));
    expect(refs.meshes).toContain('weapons/marz/AK74');
    expect(refs.meshes).toContain('weapons/marz/AK74_SCOPE');
    expect(refs.textures).toEqual(['marz/AK74']);
    expect(refs.icons).toEqual(['AK74', 'AK74Mag', 'Bullet762']);
  });
});

describe('adoptMod', () => {
  it('brings the round its own model, so a reload that puts one in a hand shows it', async () => {
    const files = {
      ...MOD_FILES,
      'media/scripts/MarzGuns/weapons.txt': MOD_FILES['media/scripts/MarzGuns/weapons.txt']
        .replace('Icon = Bullet762,', 'Icon = Bullet762,\n            StaticModel = Bullet762Model,'),
      'media/scripts/MarzGuns/rounds.txt': 'module MarzGuns { model Bullet762Model { mesh = weapons/marz/Bullet762, } }',
    };
    const idx = await buildExternalIndex([memSource(files)], { keepProps: true });
    const survey = surveyMod(idx);
    expect(assetRefs(idx, ['MarzGuns.AK74']).meshes).toContain('weapons/marz/Bullet762');
    const { project } = adoptMod({ index: idx, survey, picks: ['MarzGuns.AK74'], layout: {} });
    expect(project.scripts.models.Bullet762Model).toBeDefined();
    expect(project.scripts.items['MarzGuns.Bullet762x39']?.staticModel).toBe('Bullet762Model');
  });

  it('keeps the pack identity the other mods already reference', async () => {
    const idx = await indexOfMod();
    const survey = surveyMod(idx, { modId: 'N-A-Guns', name: 'N-A Guns' });
    const { project } = adoptMod({ index: idx, survey, picks: [], layout: { kind: 'repo', buildFolder: '42.16' } });
    expect(project.meta.modId).toBe('N-A-Guns');
    expect(project.layout).toMatchObject({ kind: 'repo', buildFolder: '42.16', defaultModule: 'MarzGuns' });
  });

  it('brings a gun across field for field', async () => {
    const { project } = await adoptAll();
    const ak = project.scripts.items['MarzGuns.AK74'];
    expect(isWeapon(ak)).toBe(true);
    if (!isWeapon(ak)) return;

    expect(ak.displayName).toBe('AK-74');
    expect(ak.weight).toBe(3.4);
    expect(ak.ammoType).toBe('marz:762x39');
    expect(ak.magazineType).toBe('MarzGuns.AK74Mag');
    expect(ak.maxAmmo).toBe(30);
    expect(ak.stats.MaxDamage).toBe(1.9);
    expect(ak.stats.RecoilDelay).toBe(14);
    expect(ak.sounds.swing).toBe('M16Shoot');
    expect(ak.fireModePossibilities).toEqual(['Auto', 'Single']);
    expect(ak.raw.SomethingWeDoNotModel).toEqual([42]);
    expect(ak.raw.TwoHandWeapon).toEqual([true]);
  });

  it('rebuilds the mount points from the ModelWeaponPart lines', async () => {
    const { project } = await adoptAll();
    const ak = project.scripts.items['MarzGuns.AK74'];
    if (!isWeapon(ak)) throw new Error('not a weapon');

    const rails = ak.attachments.filter((s) => s.attachmentNameParent === 'rail_up');
    expect(rails.map((s) => s.attachmentNameSelf).sort()).toEqual(['scope', 'scope_mount']);

    const ours = rails.find((s) => s.attachmentNameSelf === 'scope_mount')!;
    expect(ours.partType).toBe('Scope');
    expect(ours.parts).toEqual([{ itemFullType: 'MarzGuns.AK74Scope', modelId: 'AK74_SCOPE' }]);
    const theirs = rails.find((s) => s.attachmentNameSelf === 'scope')!;
    expect(theirs.parts).toEqual([{ itemFullType: 'Base.x2Scope', modelId: 'Base.x2Scope' }]);

    const muzzle = ak.attachments.find((s) => s.attachmentNameParent === 'muzzle')!;
    expect(muzzle.attachmentNameSelf).toBe('none');
    expect(muzzle.partType).toBe('Canon');
  });

  it('keeps a borrowed model pointing at the mod that owns it', async () => {
    const { project } = await adoptAll();
    const spear = project.scripts.items['MarzGuns.Spear'];
    if (!isWeapon(spear)) throw new Error('not a weapon');
    expect(spear.modelId).toBe('Base.SpearHuntingKnife');
    expect(project.scripts.models['Base.SpearHuntingKnife']).toBeUndefined();

    const text = emitItemScript('MarzGuns', [spear]);
    expect(text).toContain('WeaponSprite = Base.SpearHuntingKnife');
  });

  it('brings the model script with its mount transforms', async () => {
    const { project } = await adoptAll();
    const model = project.scripts.models.AK74;
    expect(model.scale).toBe(0.9);
    expect(model.attachments.rail_up.offset).toEqual([0, 0.21, 0]);
    expect(project.scripts.models.AK74_SUPP.isStatic).toBe(true);
    expect(project.assets.records[model.meshAssetId].externalPath).toBe('weapons/marz/AK74');
  });

  it('matches an ammo type whatever case it was written in', async () => {
    const files = {
      ...MOD_FILES,
      'media/registries.lua': 'AmmoType.register("marz:762X39", "MarzGuns.Bullet762x39")',
    };
    const idx = await buildExternalIndex([memSource(files)], { keepProps: true });
    const survey = surveyMod(idx, { modId: 'MarzGuns', name: 'Guns of Marz' });
    const { project, notes } = adoptMod({
      index: idx, survey, picks: ['MarzGuns.AK74'], layout: {},
    });
    expect(project.scripts.registries.ammoTypes.map((a) => a.id)).toEqual(['marz:762X39']);
    expect(notes.filter((n) => n.includes('never declares'))).toEqual([]);
    expect(validate(project).filter((f) => f.rule === 'PACK003')).toEqual([]);
  });

  it('only notes a model it cannot read when nothing else holds it', async () => {
    const idx = await indexOfMod();
    const survey = surveyMod(idx, { modId: 'MarzGuns', name: 'Guns of Marz' });
    const unread = (borrowed: string[]) => adoptMod({
      index: idx, survey, picks: ['MarzGuns.AK74'], layout: {}, assets: { meshes: {}, textures: {}, icons: {}, borrowed },
    }).notes.filter((n) => n.includes('weapons/marz/AK74)'));
    expect(unread([])).toHaveLength(1);
    expect(unread(['weapons/marz/ak74'])).toEqual([]);
  });

  it('wires the magazine and the ammunition from the item scripts', async () => {
    const { project } = await adoptAll();
    expect(project.gunworks.magazines.profiles.AK74_mags).toEqual(['MarzGuns.AK74Mag']);
    expect(project.gunworks.magazines.weaponProfiles.AK74_mags).toEqual(['MarzGuns.AK74']);
    expect(project.gunworks.ammo.itemFamilies).toEqual({});
    expect(validate(project).filter((f) => f.rule === 'GW017')).toEqual([]);
    expect(project.scripts.registries.ammoTypes)
      .toEqual([{ id: 'marz:762x39', item: 'MarzGuns.Bullet762x39' }]);
  });

  it('registers every gun with Gunworks on its existing reload', async () => {
    const { project } = await adoptAll();
    const entry = project.gunworks.weapons['MarzGuns.AK74'];
    expect(entry.reload[0].archetype).toBe('magazine');
    expect(entry.reload[0].style).toBe('none');
    expect(Object.keys(entry.reload[0].stages)).toEqual([]);
  });

  it('opens without a single blocker, and without a wall of name warnings', async () => {
    const { project } = await adoptAll();
    const findings = validate(project);
    const blockers = findings.filter((f) => f.severity === 'blocker');
    expect(blockers.map((f) => `${f.rule} ${f.title}`)).toEqual([]);
    expect(findings.filter((f) => f.rule === 'TEXT001')).toEqual([]);
  });

  it('re-emits the item script as the mod wrote it', async () => {
    const { project } = await adoptAll();
    const items = Object.values(project.scripts.items).filter((i) => i.module === 'MarzGuns');
    const text = emitItemScript('MarzGuns', items);
    const back = parseScriptFile(text, 'weapons.txt', 'MarzGuns', { keepProps: true });

    const ak = back.items.find((i) => i.name === 'AK74')!;
    expect(ak.props!.TwoHandWeapon).toEqual([true]);
    expect(ak.props!.MagazineType).toEqual(['MarzGuns.AK74Mag']);
    expect(ak.props!.FireModePossibilities).toEqual(['Auto/Single']);
    expect(ak.props!.MaxDamage).toEqual([1.9]);
    expect(ak.props!.ItemType).toEqual(['base:weapon']);
    expect(ak.parts!.map((p) => `${p.partItem} ${p.partModel} ${p.attachSelf ?? 'none'} ${p.attachParent}`))
      .toEqual([
        'MarzGuns.AK74Scope MarzGuns.AK74_SCOPE scope_mount rail_up',
        'Base.x2Scope Base.x2Scope scope rail_up',
        'MarzGuns.AK74Supp MarzGuns.AK74_SUPP none muzzle',
      ]);

    const mag = back.items.find((i) => i.name === 'AK74Mag')!;
    expect(mag.props!.ItemType).toEqual(['base:normal']);
    expect(mag.props!.DisplayCategory).toEqual(['Ammo']);
    expect(mag.props!.GunType).toEqual(['MarzGuns.AK74']);
  });

  it('exports without asking for anything the import did not provide', async () => {
    const { project } = await adoptAll();
    const { files, notes } = planFiles(project);
    const paths = files.map((f) => f.path);
    expect(paths).toContain('Contents/mods/MarzGuns/42.13/media/scripts/MarzGuns/items/weapons.txt');
    expect(paths).toContain('Contents/mods/MarzGuns/42.13/media/scripts/MarzGuns/models/models.txt');
    expect(paths).toContain('Contents/mods/MarzGuns/42.13/media/registries.lua');
    expect(notes.filter((n) => n.includes('could not be read'))).toEqual([]);
  });
});

function fsSource(root: string, opts: Partial<ScanSource> = {}): ScanSource {
  return {
    id: opts.id ?? root, isMod: opts.isMod ?? true, modId: opts.modId, modName: opts.modName,
    async listDir(relDir) {
      try {
        return fs.readdirSync(path.join(root, relDir), { withFileTypes: true })
          .map((e) => ({ name: e.name, kind: e.isDirectory() ? 'dir' as const : 'file' as const }));
      } catch { return []; }
    },
    async readText(relPath) { return fs.readFileSync(path.join(root, relPath), 'utf8'); },
  };
}

function modRoots(dir: string): string[] {
  const out: string[] = [];
  let entries: string[];
  try { entries = fs.readdirSync(dir); } catch { return out; }
  const versions = entries.filter((e) => /^\d+(\.\d+)*$/.test(e)).sort();
  for (const sub of [...versions.reverse(), 'common', '']) {
    const cand = sub ? path.join(dir, sub) : dir;
    try { if (fs.statSync(path.join(cand, 'media')).isDirectory()) out.push(cand); } catch {  }
  }
  return out;
}

const PACKS = [
  { name: 'GunsOfMarz', dir: 'c:/dev/mods/GunsOfMarz' },
  { name: 'Gunsmithing', dir: 'c:/dev/mods/Gunsmithing/Contents/mods/Gunsmithing' },
];

for (const pack of PACKS) {
  const roots = fs.existsSync(pack.dir) ? modRoots(pack.dir) : [];

  describe.runIf(roots.length)(`importing ${pack.name}`, () => {
    it('surveys and adopts every gun it ships', async () => {
      const idx = await buildExternalIndex(
        roots.map((r, i) => fsSource(r, { id: `${pack.name}:${i}`, modId: pack.name, modName: pack.name })),
        { keepProps: true, skipAnimSets: true },
      );
      const survey = surveyMod(idx, { modId: pack.name, name: pack.name });
      const picks = survey.guns.map((g) => g.fullType);
      const { project, notes } = adoptMod({ index: idx, survey, picks, layout: {} });

      const findings = validate(project);
      const blockers = findings.filter((f) => f.severity === 'blocker');
      const adopted = Object.values(project.scripts.items).filter(isWeapon);
      const withModel = adopted.filter((g) => project.scripts.models[g.modelId]).length;
      const dangling = adopted.filter((g) => !project.scripts.models[g.modelId] && !g.modelId.includes('.'));
      const slots = Object.values(project.scripts.items).filter(isWeapon)
        .reduce((n, g) => n + g.attachments.length, 0);

      console.log(`  ${pack.name}: ${survey.guns.length} guns, ${withModel} with a model,`,
        `${slots} mount points, ${Object.keys(project.scripts.items).length} items,`,
        `${survey.counts.gunworksCalls} GW calls, ${blockers.length} blockers, ${notes.length} notes`);
      for (const f of blockers.slice(0, 6)) console.log(`    BLOCKER ${f.rule}: ${f.detail ?? f.title}`);

      expect(survey.guns.length).toBeGreaterThan(0);
      expect(withModel).toBeGreaterThanOrEqual(survey.guns.length - 1);
      expect(dangling.map((g) => `${g.id} -> ${g.modelId}`)).toEqual([]);
      expect(slots).toBeGreaterThan(0);
      expect(blockers).toEqual([]);
      expect(planFiles(project).files.length).toBeGreaterThan(3);
    }, 120_000);
  });
}
