import { describe, expect, it } from 'vitest';
import {
  defaultChoices, gunName, idFromFolder, looseProject, nameFromPath, prettyName, surveyLooseFolder,
  type LooseFile, type LooseAssets,
} from '@core/import/loose';
import { validate } from '@core/validate/rules';
import { planFiles } from '@core/emit/plan';
import { isWeapon } from '@core/model/project';
import type { AssetRecord } from '@core/model/project';

const file = (rel: string, bytes = 1024): LooseFile => ({ rel, bytes });

function assetsFor(rels: string[]): LooseAssets {
  const byRel: Record<string, AssetRecord> = {};
  for (const rel of rels) {
    const name = rel.slice(rel.lastIndexOf('/') + 1);
    const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
    byRel[rel] = {
      id: `id_${rel.replace(/[^a-z0-9]+/gi, '_')}`,
      kind: ['png', 'jpg', 'jpeg'].includes(ext) ? 'texture' : 'mesh',
      name: name.replace(/\.[^.]+$/, ''),
      fileName: name,
      sha256: `sha_${rel}`,
      bytes: 1024,
      origin: 'imported',
    };
  }
  return { byRel };
}

describe('surveyLooseFolder', () => {
  it('pairs a mesh with the texture of the same name', () => {
    const s = surveyLooseFolder([file('AK74.fbx'), file('AK74.png'), file('Notes.txt')]);
    expect(s.meshes).toHaveLength(1);
    expect(s.meshes[0].texture).toBe('AK74.png');
    expect(s.meshes[0].textureWhy).toBe('same name');
    expect(s.counts).toEqual({ files: 3, meshes: 1, images: 1 });
  });

  it('takes the only image in the folder when the names differ', () => {
    const s = surveyLooseFolder([file('gun_final_v3.fbx'), file('texture.png')]);
    expect(s.meshes[0].texture).toBe('texture.png');
    expect(s.meshes[0].textureWhy).toBe('only one here');
  });

  it('falls back to a name that contains the mesh name', () => {
    const s = surveyLooseFolder([
      file('AK74.fbx'), file('Scope.fbx'), file('AK74_diffuse.png'), file('Scope_diffuse.png'),
    ]);
    const ak = s.meshes.find((m) => m.name === 'AK74')!;
    expect(ak.texture).toBe('AK74_diffuse.png');
    expect(ak.textureWhy).toBe('similar name');
  });

  it('never mistakes an inventory icon for a texture', () => {
    const s = surveyLooseFolder([file('AK74.fbx'), file('Item_AK74.png')]);
    expect(s.meshes[0].icon).toBe('Item_AK74.png');
    expect(s.meshes[0].texture).toBeUndefined();
    expect(s.meshes[0].textureWhy).toBe('none');
  });

  it('keeps folders apart and lists images it could not place', () => {
    const s = surveyLooseFolder([
      file('rifles/AK74.fbx'), file('rifles/AK74.png'),
      file('pistols/M9.fbx'), file('pistols/M9.png'),
      file('reference/photo.png'),
    ]);
    expect(s.meshes.map((m) => m.texture)).toEqual(['rifles/AK74.png', 'pistols/M9.png']);
    expect(s.spareImages).toEqual(['reference/photo.png']);
  });

  it('finds textures in a PZ-shaped tree and leaves animations out', () => {
    const s = surveyLooseFolder([
      file('anims_X/Bob/Bob_FAMAS_load.x'),
      file('models_X/weapons/NA_BOLTER.fbx'), file('models_X/weapons/NA_FAMAS_NOMAG.fbx'),
      file('models_X/weapons/NA_FAMAS_MAG.fbx'), file('models_X/weapons/MP5_Body.fbx'),
      file('models_X/weapons/NA_STANAG_MAG.fbx'),
      file('textures/weapons/NA_BOLTER.png'), file('textures/weapons/NA_FAMAS.png'),
      file('textures/weapons/NA_MP5.png'), file('textures/weapons/NA_M4CARBINE.png'),
      file('textures/Item_FAMAS.png'), file('textures/Item_FAMASMagazine.png'), file('textures/Item_MP5.png'),
      file('textures/Item_MP5RetractableStock.png'), file('textures/Item_Bolter.png'), file('textures/Item_BolterBullets.png'),
    ]);
    expect(s.animations).toEqual(['anims_X/Bob/Bob_FAMAS_load.x']);
    expect(Object.fromEntries(s.meshes.map((m) => [m.name, m.icon]))).toEqual({
      MP5_Body: 'textures/Item_MP5.png',
      NA_BOLTER: 'textures/Item_Bolter.png',
      NA_FAMAS_MAG: 'textures/Item_FAMASMagazine.png',
      NA_FAMAS_NOMAG: 'textures/Item_FAMAS.png',
      NA_STANAG_MAG: undefined,
    });
    const tex = Object.fromEntries(s.meshes.map((m) => [m.name, [m.texture, m.textureWhy]]));
    expect(tex).toEqual({
      MP5_Body: ['textures/weapons/NA_MP5.png', 'similar name'],
      NA_BOLTER: ['textures/weapons/NA_BOLTER.png', 'same name'],
      NA_FAMAS_MAG: ['textures/weapons/NA_FAMAS.png', 'similar name'],
      NA_FAMAS_NOMAG: ['textures/weapons/NA_FAMAS.png', 'similar name'],
      NA_STANAG_MAG: [undefined, 'none'],
    });
  });

  it('says so when there is no texture at all', () => {
    const s = surveyLooseFolder([file('AK74.fbx')]);
    expect(s.meshes[0].textureWhy).toBe('none');
    expect(s.meshes[0].texture).toBeUndefined();
  });
});

describe('gunName', () => {
  it('drops export suffixes but never empties the name', () => {
    expect(gunName('NA_FAMAS_NOMAG')).toBe('NA FAMAS');
    expect(gunName('MP5_Body')).toBe('MP5');
    expect(gunName('Body')).toBe('Body');
    expect(gunName('AK74')).toBe('AK74');
  });
});

describe('nameFromPath', () => {
  it('skips the generic folders of a mod tree', () => {
    expect(nameFromPath('C:\\Users\\me\\Zomboid\\mods\\NAGuns\\common\\media', 'media')).toBe('NAGuns');
    expect(nameFromPath('/home/me/NAGuns/42.13/media/models_X/weapons', 'weapons')).toBe('NAGuns');
    expect(nameFromPath('D:/Art/My Rifles', 'My Rifles')).toBe('My Rifles');
    expect(nameFromPath(null, 'media')).toBe('media');
  });
});

describe('looseProject', () => {
  const FILES = [file('AK74.fbx'), file('AK74.png'), file('Item_AK74.png'), file('Scope.fbx')];
  const survey = surveyLooseFolder(FILES, 'My Weapons');
  const assets = assetsFor(FILES.map((f) => f.rel));

  const build = (choices = defaultChoices(survey)) => looseProject({
    survey, choices, assets, modId: 'MyWeapons', packName: 'My Weapons', author: 'me',
  });

  it('makes each chosen mesh a complete, playable gun', () => {
    const { project } = build(defaultChoices(survey).map((c) => ({ ...c, recipeId: 'assault-rifle' })));
    const guns = Object.values(project.scripts.items).filter(isWeapon);
    expect(guns.map((g) => g.displayName).sort()).toEqual(['AK74', 'Scope']);

    const ak = guns.find((g) => g.name === 'AK74')!;
    expect(ak.stats.MaxDamage).toBe(1.8);
    expect(ak.magazineType).toBe('MyWeapons.AK74Magazine');
    expect(project.gunworks.weapons[ak.id].reload[0].archetype).toBe('magazine');
    expect(project.scripts.models[ak.modelId].meshAssetId).toBe(assets.byRel['AK74.fbx'].id);
    expect(project.scripts.models[ak.modelId].textureAssetId).toBe(assets.byRel['AK74.png'].id);
  });

  it('uses the icon the artist drew', () => {
    const { project } = build();
    const ak = Object.values(project.scripts.items).filter(isWeapon).find((g) => g.name === 'AK74')!;
    expect(ak.iconAssetId).toBe(assets.byRel['Item_AK74.png'].id);
  });

  it('brings a mesh in as a model when it is not made a gun', () => {
    const choices = defaultChoices(survey).map((c) => (c.key === 'Scope.fbx' ? { ...c, recipeId: null } : c));
    const { project } = build(choices);
    expect(Object.values(project.scripts.items).filter(isWeapon)).toHaveLength(1);
    expect(project.scripts.models.Scope.meshAssetId).toBe(assets.byRel['Scope.fbx'].id);
  });

  it('guesses that a magazine, stock or scope mesh is not a gun', () => {
    const s = surveyLooseFolder([file('NA_M4_NOMAG.fbx'), file('NA_STANAG_MAG.fbx'), file('NA_MP5_STOCK.fbx'), file('Scope.fbx'), file('Magnum.fbx')]);
    const kinds = Object.fromEntries(defaultChoices(s).map((c) => [c.key, c.recipeId]));
    expect(kinds).toEqual({
      'NA_M4_NOMAG.fbx': 'assault-rifle', 'NA_STANAG_MAG.fbx': null, 'NA_MP5_STOCK.fbx': null, 'Scope.fbx': null, 'Magnum.fbx': 'assault-rifle',
    });
  });

  it('names a model after what the user typed, and wears the texture they picked', () => {
    const s = surveyLooseFolder([file('NA_STANAG_MAG.fbx'), file('NA_G36C.png'), file('NA_M4.png')]);
    const { project } = looseProject({
      survey: s,
      choices: [{ key: 'NA_STANAG_MAG.fbx', recipeId: null, displayName: 'STANAG Mag', texture: 'NA_G36C.png' }],
      assets: assetsFor(['NA_STANAG_MAG.fbx', 'NA_G36C.png']),
      modId: 'MyWeapons',
      packName: 'My Weapons',
    });
    expect(project.scripts.models.STANAGMag.textureAssetId).toBe(assetsFor(['NA_G36C.png']).byRel['NA_G36C.png'].id);
  });

  it('adds to an open pack without disturbing what is in it', () => {
    const first = build(defaultChoices(survey).map((c) => ({ ...c, recipeId: 'assault-rifle' }))).project;
    const more = surveyLooseFolder([file('M4.fbx')]);
    const { project } = looseProject({
      survey: more, choices: defaultChoices(more), assets: assetsFor(['M4.fbx']), modId: 'Ignored', packName: 'Ignored', into: first,
    });
    expect(project.meta.modId).toBe('MyWeapons');
    expect(Object.values(project.scripts.items).filter(isWeapon).map((g) => g.name).sort()).toEqual(['AK74', 'M4', 'Scope']);
    expect(project.i18n.entries.ItemName['MyWeapons.M4']).toEqual({ EN: 'M4' });
  });

  it('keeps two files of the same name from claiming one item id', () => {
    const dup = surveyLooseFolder([file('a/AK74.fbx'), file('b/AK74.fbx')]);
    const { project } = looseProject({
      survey: dup,
      choices: defaultChoices(dup),
      assets: assetsFor(['a/AK74.fbx', 'b/AK74.fbx']),
      modId: 'MyWeapons',
      packName: 'My Weapons',
    });
    const ids = Object.values(project.scripts.items).filter(isWeapon).map((g) => g.id).sort();
    expect(ids).toEqual(['MyWeapons.AK74', 'MyWeapons.AK742']);
  });

  it('says what it could not do rather than doing it quietly', () => {
    const { notes } = looseProject({
      survey, choices: defaultChoices(survey), assets: { byRel: {} },
      modId: 'MyWeapons', packName: 'My Weapons',
    });
    expect(notes.some((n) => n.includes("Couldn't read"))).toBe(true);
  });

  it('opens with no blockers and exports', () => {
    const { project } = build();
    expect(validate(project).filter((f) => f.severity === 'blocker')).toEqual([]);
    const paths = planFiles(project).files.map((f) => f.path);
    expect(paths).toContain('Contents/mods/MyWeapons/42.13/mod.info');
    expect(paths).toContain('Contents/mods/MyWeapons/42.13/media/scripts/MyWeapons/items/weapons.txt');
    expect(paths).toContain('Contents/mods/MyWeapons/42.13/media/scripts/MyWeapons/models/models.txt');
  });
});

describe('names', () => {
  it('turns a file name into something readable', () => {
    expect(prettyName('AK74_Body')).toBe('AK74 Body');
    expect(prettyName('assault-rifle')).toBe('assault rifle');
    expect(prettyName('M16A1')).toBe('M16A1');
  });

  it('makes a mod id a bare identifier', () => {
    expect(idFromFolder('My Weapons')).toBe('MyWeapons');
    expect(idFromFolder('guns-of-marz')).toBe('gunsofmarz');
  });
});

describe('magazine models', () => {
  it('spots a magazine file, camelCase included, and pairs it with its gun by name', () => {
    const s = surveyLooseFolder([file('AK74.fbx'), file('AK74Mag.fbx'), file('M4.fbx'), file('M4_Magazine.fbx')]);
    const by = Object.fromEntries(defaultChoices(s).map((c) => [c.key, c]));
    expect(by['AK74Mag.fbx'].recipeId).toBeNull();
    expect(by['AK74Mag.fbx'].magazineFor).toBe('AK74.fbx');
    expect(by['M4_Magazine.fbx'].magazineFor).toBe('M4.fbx');
    expect(by['AK74.fbx'].magazineFor).toBeUndefined();
  });

  it('gives the gun its magazine model and draws it on the gun', () => {
    const s = surveyLooseFolder([file('AK74.fbx'), file('AK74_Mag.fbx')]);
    const { project } = looseProject({
      survey: s, choices: defaultChoices(s), assets: assetsFor(['AK74.fbx', 'AK74_Mag.fbx']), modId: 'MyWeapons', packName: 'My Weapons',
    });
    const gun = Object.values(project.scripts.items).find(isWeapon)!;
    const mag = project.scripts.items[gun.magazineType!];
    expect(mag.staticModel).toBeDefined();
    expect(project.scripts.models[mag.staticModel!].meshAssetId).toBe('id_AK74_Mag_fbx');
    expect(project.gunworks.weapons[gun.id].reload[0].style).toBe('attachments');
    expect(gun.attachments.find((a) => a.partType === 'Clip')?.parts.map((x) => x.itemFullType)).toContain(mag.id);
    expect(validate(project).filter((f) => f.severity === 'blocker')).toEqual([]);
  });

  it('gives a magazine the icon drawn for it', () => {
    const rels = ['AK74.fbx', 'AK74_Mag.fbx', 'Item_AK74.png', 'Item_AK74Magazine.png'];
    const s = surveyLooseFolder(rels.map((r) => file(r)));
    const { project } = looseProject({ survey: s, choices: defaultChoices(s), assets: assetsFor(rels), modId: 'MyWeapons', packName: 'My Weapons' });
    const gun = Object.values(project.scripts.items).find(isWeapon)!;
    expect(gun.iconAssetId).toBe('id_Item_AK74_png');
    expect(project.scripts.items[gun.magazineType!].iconAssetId).toBe('id_Item_AK74Magazine_png');
  });

  it('makes a magazine item of its own when it is for no gun', () => {
    const s = surveyLooseFolder([file('Drum_Mag.fbx')]);
    const { project } = looseProject({
      survey: s, choices: defaultChoices(s), assets: assetsFor(['Drum_Mag.fbx']), modId: 'MyWeapons', packName: 'My Weapons',
    });
    const mags = Object.values(project.scripts.items).filter((i) => i.kind === 'magazine');
    expect(mags.map((m) => m.staticModel)).toEqual(['DrumMag']);
  });
});
