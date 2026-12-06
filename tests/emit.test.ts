import { describe, expect, it } from 'vitest';
import { planFiles } from '@core/emit/plan';
import { emitItemScript, emitModInfo, emitRegistries } from '@core/emit/script-emit';
import { parseScriptFile, modelWeaponParts } from '@core/scripts/item-parse';
import { parseScriptText } from '@core/scripts/script-parser.js';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import type { WeaponPackProject } from '@core/model/project';

const dec = new TextDecoder();

function packWith(recipeId = 'assault-rifle', name = 'AK 74', kind: 'repo' | 'contents' = 'contents') {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns', author: 'me', layoutKind: kind });
  const g = gunFromRecipe(recipeById(recipeId)!, p, { displayName: name, round: null });
  p = applyPatch(p, addGunPatch(g, p)).next;
  return { project: p, gun: g };
}

const fileText = (files: ReturnType<typeof planFiles>['files'], match: string) => {
  const f = files.find((x) => x.path.includes(match));
  return f ? dec.decode(f.bytes) : null;
};

describe('mod.info', () => {
  it('always carries require=SWMG', () => {
    const { project } = packWith();
    const out = emitModInfo(project.meta);
    expect(out).toMatch(/^require=SWMG$/m);
    expect(out).toMatch(/^id=TestGuns$/m);
    expect(out).toMatch(/^modversion=1\.0\.0$/m);
  });

  it('flattens a multi-line description, which the format cannot carry', () => {
    const { project } = packWith();
    const meta = { ...project.meta, description: 'line one\nline two' };
    expect(emitModInfo(meta)).toMatch(/^description=line one line two$/m);
  });
});

describe('item scripts', () => {
  it('round-trips a weapon back through the importer', () => {
    const { project, gun } = packWith();
    const { files } = planFiles(project);
    const src = fileText(files, 'items/weapons.txt')!;

    const back = parseScriptFile(src, 'weapons.txt');
    const item = back.items.find((i) => i.name === 'AK74')!;
    expect(item.kind).toBe('weapon');
    expect(item.fullType).toBe(gun.fullType);
    expect(item.weaponSprite).toBe(gun.model.id);
  });

  it('emits a real engine WeaponReloadType, not the Gunworks archetype', () => {
    const { project } = packWith('pump-shotgun', 'Trench Gun');
    const src = fileText(planFiles(project).files, 'items/weapons.txt')!;
    expect(src).toMatch(/WeaponReloadType = shotgun,/);
    expect(src).not.toMatch(/WeaponReloadType = boltactionnomag/);
  });

  it('emits base:weapon for a gun', () => {
    const { files } = planFiles(packWith().project);
    expect(fileText(files, 'items/weapons.txt')!).toMatch(/ItemType = base:weapon,/);
  });

  it('separates weapons, magazines and parts into their own files', () => {
    const { files } = planFiles(packWith().project);
    const paths = files.map((f) => f.path);
    expect(paths.some((p) => p.endsWith('items/weapons.txt'))).toBe(true);
    expect(paths.some((p) => p.endsWith('items/magazines.txt'))).toBe(true);
  });

  it('emits one ModelWeaponPart line per installed part, with both socket tokens', () => {
    let { project, gun } = packWith();
    const slot = gun.weapon.attachments.find((a) => a.attachmentNameParent === 'rail_up')!;
    project = applyPatch(project, setPath('add part',
      ['scripts', 'items', gun.fullType, 'attachments'],
      gun.weapon.attachments.map((a) => a.id === slot.id
        ? { ...a, parts: [{ itemFullType: 'TestGuns.Scope', modelId: 'Scope' }] }
        : a),
    )).next;

    const src = fileText(planFiles(project).files, 'items/weapons.txt')!;
    const blocks = parseScriptText(src) as Array<{ children: Array<{ name: string }> }>;
    const module = blocks[0] as unknown as { children: Array<{ name: string; props: Map<string, string[]> }> };
    const ak = module.children.find((c) => c.name === 'AK74')!;
    const parts = modelWeaponParts(ak as never);
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({ partName: 'Scope', modelName: 'Scope', attachSelf: 'rail_up', attachParent: 'rail_up' });
  });

  it('gives an attachable part StaticModel, not only WorldStaticModel', () => {
    const { project } = packWith();
    const withPart = applyPatch(project, setPath('add', ['scripts', 'items', 'TestGuns.Scope'], {
      id: 'TestGuns.Scope', module: 'TestGuns', name: 'Scope', kind: 'weaponPart',
      displayName: 'Scope', icon: 'Scope', weight: 0.3, tags: [], raw: {},
      partType: 'Scope', staticModel: 'Scope', mountOn: ['TestGuns.AK74'],
    })).next;
    const src = fileText(planFiles(withPart).files, 'items/parts.txt')!;
    expect(src).toMatch(/StaticModel = Scope,/);
    expect(src).toMatch(/PartType = Scope,/);
    expect(src).toMatch(/MountOn = TestGuns\.AK74,/);
  });
});

describe('model scripts', () => {
  it('round-trips sockets through the importer', () => {
    let { project, gun } = packWith();
    project = applyPatch(project, setPath('place muzzle',
      ['scripts', 'models', gun.model.id, 'attachments', 'muzzle'],
      { offset: [0, 0.4966, 0.0247], rotate: [-90, 0, -180], scale: 1 })).next;

    const src = fileText(planFiles(project).files, 'models/models.txt')!;
    const back = parseScriptFile(src, 'models.txt');
    const m = back.models.find((x) => x.name === 'AK74')!;
    expect(m.attachments.muzzle.offset[1]).toBeCloseTo(0.4966, 4);
    expect(m.attachments.muzzle.rotate).toEqual([-90, 0, -180]);
  });

  it('writes mesh paths without the models_X prefix or an extension', () => {
    let { project, gun } = packWith();
    project = applyPatch(project, setPath('asset', ['assets', 'records', 'm1'], {
      id: 'm1', kind: 'mesh', name: 'AK74', fileName: 'AK74.fbx', sha256: 'x', bytes: 1, origin: 'imported',
    })).next;
    project = applyPatch(project, setPath('link', ['scripts', 'models', gun.model.id, 'meshAssetId'], 'm1')).next;

    const src = fileText(planFiles(project).files, 'models/models.txt')!;
    expect(src).toMatch(/mesh = weapons\/AK74,/);
    expect(src).not.toMatch(/models_X/);
    expect(src).not.toMatch(/\.fbx/);
  });

  it('uses a borrowed asset path verbatim rather than rebuilding it', () => {
    let { project, gun } = packWith();
    project = applyPatch(project, setPath('asset', ['assets', 'records', 'ext'], {
      id: 'ext', kind: 'mesh', name: 'M16', fileName: 'AssaultRifle.X',
      sha256: 'external', bytes: 0, origin: 'external',
      externalPath: 'weapons/firearm/AssaultRifle.X',
    })).next;
    project = applyPatch(project, setPath('link', ['scripts', 'models', gun.model.id, 'meshAssetId'], 'ext')).next;

    const src = fileText(planFiles(project).files, 'models/models.txt')!;
    expect(src).toMatch(/mesh = weapons\/firearm\/AssaultRifle,/);
    expect(src).not.toMatch(/mesh = weapons\/AssaultRifle,/);
  });

  it('says so when a borrowed asset has no path recorded', () => {
    let { project, gun } = packWith();
    project = applyPatch(project, setPath('asset', ['assets', 'records', 'ext'], {
      id: 'ext', kind: 'mesh', name: 'M16', fileName: 'AssaultRifle.X',
      sha256: 'external', bytes: 0, origin: 'external',
    })).next;
    project = applyPatch(project, setPath('link', ['scripts', 'models', gun.model.id, 'meshAssetId'], 'ext')).next;
    expect(planFiles(project).notes.join(' ')).toMatch(/won't show up/);
  });

  it('never copies a borrowed asset into the pack', () => {
    let { project, gun } = packWith();
    project = applyPatch(project, setPath('asset', ['assets', 'records', 'ext'], {
      id: 'ext', kind: 'mesh', name: 'M16', fileName: 'AssaultRifle.X',
      sha256: 'external', bytes: 0, origin: 'external', externalPath: 'weapons/firearm/AssaultRifle.X',
    })).next;
    project = applyPatch(project, setPath('link', ['scripts', 'models', gun.model.id, 'meshAssetId'], 'ext')).next;
    const files = planFiles(project, { assets: () => new Uint8Array([1, 2, 3]) }).files;
    expect(files.some((f) => f.path.includes('models_X'))).toBe(false);
  });

  it('keeps the file|SubMesh form for modular weapon files', () => {
    let { project, gun } = packWith();
    project = applyPatch(project, setPath('asset', ['assets', 'records', 'm1'], {
      id: 'm1', kind: 'mesh', name: 'AK', fileName: 'AK74.fbx', sha256: 'x', bytes: 1, origin: 'imported',
    })).next;
    project = applyPatch(project, setPath('link', ['scripts', 'models', gun.model.id, 'meshAssetId'], 'm1')).next;
    project = applyPatch(project, setPath('sub', ['scripts', 'models', gun.model.id, 'subMesh'], 'AK74_BODY')).next;

    const src = fileText(planFiles(project).files, 'models/models.txt')!;
    expect(src).toMatch(/mesh = weapons\/AK74\|AK74_BODY,/);
    expect(parseScriptFile(src, 'm.txt').models[0].mesh).toBe('weapons/AK74|AK74_BODY');
  });
});

describe('registries.lua', () => {
  it('is omitted when the pack registers nothing', () => {
    const empty = emptyProject({ modId: 'TestGuns', name: 'Test Guns', author: 'me' });
    expect(emitRegistries(empty)).toBeNull();
  });

  it('declares the round every new gun comes with', () => {
    const { project } = packWith();
    const out = emitRegistries(project)!;
    expect(out).toMatch(/AmmoType\.register\("testguns:ak74", "TestGuns\.AK74Bullets"\)/);
  });

  it('always passes the item full type, because an id alone resolves to nothing', () => {
    const { project } = packWith();
    for (const line of emitRegistries(project)!.split(/\r?\n/)) {
      if (!line.startsWith('AmmoType.register')) continue;
      expect(line).toMatch(/AmmoType\.register\("[^"]+", "[^"]+"\)/);
    }
  });

  it('emits registrations sorted', () => {
    let { project } = packWith();
    project = applyPatch(project, setPath('ammo', ['scripts', 'registries', 'ammoTypes'], [
      { id: 'testguns:bullet_b', item: 'TestGuns.B' },
      { id: 'testguns:bullet_a', item: 'TestGuns.A' },
    ])).next;
    const out = emitRegistries(project)!;
    expect(out.indexOf('bullet_a')).toBeLessThan(out.indexOf('bullet_b'));
  });

  it('lands at media/registries.lua exactly', () => {
    const { project } = packWith();
    const f = planFiles(project).files.find((x) => x.path.endsWith('registries.lua'))!;
    expect(f.path).toBe('Contents/mods/TestGuns/42.13/media/registries.lua');
  });
});

describe('magazines', () => {
  it('are ammunition, matching vanilla', () => {
    const { project } = packWith();
    const src = fileText(planFiles(project).files, 'items/magazines.txt')!;
    expect(src).toMatch(/ItemType = base:normal,/);
    expect(src).toMatch(/DisplayCategory = Ammo,/);
    expect(src).not.toMatch(/base:magazine/);
    expect(src).not.toMatch(/ItemType = base:weaponpart/);
  });

  it('carry the fields that make them usable', () => {
    const { project } = packWith();
    const src = fileText(planFiles(project).files, 'items/magazines.txt')!;
    expect(src).toMatch(/AmmoType = testguns:ak74,/);
    expect(src).toMatch(/GunType = TestGuns\.AK74,/);
    expect(src).toMatch(/MaxAmmo = 30,/);
    expect(src).toMatch(/CanStack = false,/);
  });
});

describe('plan', () => {
  it('marks generated text files and leaves mod.info unmarked', () => {
    const { files } = planFiles(packWith().project);
    const weapons = files.find((f) => f.path.endsWith('items/weapons.txt'))!;
    expect(dec.decode(weapons.bytes)).toMatch(/^\/\* AUTO-GENERATED/);
    const info = files.find((f) => f.path.endsWith('mod.info'))!;
    expect(info.markerStyle).toBe('none');
    expect(dec.decode(info.bytes).startsWith('name=')).toBe(true);
  });

  it('still parses after the marker is prepended', () => {
    const { files } = planFiles(packWith().project);
    const src = fileText(files, 'items/weapons.txt')!;
    expect(parseScriptFile(src, 'w.txt').items.length).toBeGreaterThan(0);
  });

  it('honours both folder layouts', () => {
    const contents = planFiles(packWith('pistol', 'M9', 'contents').project).files.map((f) => f.path);
    expect(contents.some((p) => p.startsWith('Contents/mods/TestGuns/42.13/'))).toBe(true);

    const repo = planFiles(packWith('pistol', 'M9', 'repo').project).files.map((f) => f.path);
    expect(repo.some((p) => p.startsWith('42.13/media/'))).toBe(true);
    expect(repo.every((p) => !p.startsWith('Contents/'))).toBe(true);
  });

  it('copies an image that is both an icon and a texture to BOTH places', () => {
    const { project, gun } = packWith();
    const shared = {
      id: 'shared_img', kind: 'texture', name: 'Shared', fileName: 'Shared.png',
      sha256: 'shared', bytes: 4, origin: 'imported',
    };
    let p = applyPatch(project, {
      label: 'shared image',
      ops: [
        { op: 'set', path: ['assets', 'records', 'shared_img'], value: shared },
        { op: 'set', path: ['scripts', 'items', gun.fullType, 'icon'], value: 'MyIcon' },
        { op: 'set', path: ['scripts', 'items', gun.fullType, 'iconAssetId'], value: 'shared_img' },
        { op: 'set', path: ['scripts', 'models', gun.model.id, 'textureAssetId'], value: 'shared_img' },
      ],
    }).next;

    const paths = planFiles(p, { assets: () => new Uint8Array([1, 2, 3, 4]) }).files.map((f) => f.path);
    expect(paths.some((x) => x.endsWith('textures/Item_MyIcon.png'))).toBe(true);
    expect(paths.some((x) => x.endsWith('textures/weapons/Shared.png'))).toBe(true);
  });

  it('produces byte-identical output for an unchanged project', () => {
    const { project } = packWith();
    const a = planFiles(project).files;
    const b = planFiles(project).files;
    expect(a.map((f) => f.path)).toEqual(b.map((f) => f.path));
    for (let i = 0; i < a.length; i++) expect([...a[i].bytes]).toEqual([...b[i].bytes]);
  });

  it('never copies an asset borrowed from the game or another mod', () => {
    let { project } = packWith();
    project = applyPatch(project, setPath('ext', ['assets', 'records', 'v1'], {
      id: 'v1', kind: 'mesh', name: 'VanillaScope', fileName: 'Scope.fbx', sha256: 'x', bytes: 1,
      origin: 'external', externalPath: 'media/models_X/weapons/Scope.fbx',
    })).next;
    const { files } = planFiles(project, { assets: () => new Uint8Array([1, 2, 3]) });
    expect(files.some((f) => f.path.includes('Scope.fbx'))).toBe(false);
  });

  it('notes an unreadable asset instead of writing a broken pack silently', () => {
    let { project } = packWith();
    project = applyPatch(project, setPath('a', ['assets', 'records', 'm1'], {
      id: 'm1', kind: 'mesh', name: 'AK', fileName: 'AK.fbx', sha256: 'x', bytes: 1, origin: 'imported',
    })).next;
    project = applyPatch(project, setPath('use', ['scripts', 'models', 'AK74', 'meshAssetId'], 'm1')).next;
    const { notes } = planFiles(project, { assets: () => null });
    expect(notes.join(' ')).toMatch(/couldn't read/i);
  });

  it('warns when a model has no mesh yet', () => {
    const { notes } = planFiles(packWith().project);
    expect(notes.join(' ')).toMatch(/no model file yet/i);
  });
});

describe('a whole fresh pack', () => {
  it('emits every file a one-weapon pack needs', () => {
    const { project } = packWith();
    const { files } = planFiles(project);
    const names = files.map((f) => f.path.split('/').pop());
    expect(names).toContain('mod.info');
    expect(names).toContain('weapons.txt');
    expect(names).toContain('magazines.txt');
    expect(names).toContain('models.txt');
  });

  it('re-imports into an index that sees the gun', async () => {
    const { project, gun } = packWith();
    const { files } = planFiles(project);
    let items = 0;
    let found = false;
    for (const f of files) {
      if (!f.path.endsWith('.txt')) continue;
      const parsed = parseScriptFile(dec.decode(f.bytes), f.path);
      items += parsed.items.length;
      if (parsed.items.some((i) => i.fullType === gun.fullType && i.kind === 'weapon')) found = true;
    }
    expect(found).toBe(true);
    expect(items).toBeGreaterThanOrEqual(2);
  });
});

describe('item script formatting', () => {
  it('is stable under key insertion order', () => {
    const base: WeaponPackProject = packWith().project;
    const items = Object.values(base.scripts.items);
    const a = emitItemScript('TestGuns', items);
    const b = emitItemScript('TestGuns', [...items].reverse());
    expect(a).toBe(b);
  });
});
