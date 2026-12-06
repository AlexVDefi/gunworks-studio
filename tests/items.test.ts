import { describe, expect, it } from 'vitest';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import type { WeaponItemDef, WeaponPackProject } from '@core/model/project';
import {
  deleteItemPatch, derivedItems, fitMagazinePatch, itemUsers, newItemPatch, ownModelOps, renameItemPatch, setItemModelPatch, showsMagazine,
} from '@core/model/items';
import { validate } from '@core/validate/rules';
import { fixFor } from '@core/validate/fixes';
import { gunMagazines, setGunMagazinesPatch, setGunRoundPatch } from '@core/model/ammo';
import { addMountPatch, removeMountPatch } from '@core/model/mounts';
import { emitForeignMounts, foreignMounts } from '@core/emit/mounts-emit';
import { emitPublish } from '@core/emit/publish-emit';
import { planFiles } from '@core/emit/plan';
import { planExport } from '@core/emit/ownership';
import { emptyManifest } from '@core/model/persist';

function pack(...guns: Array<[string, string]>) {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns' }) as WeaponPackProject;
  const ids: string[] = [];
  for (const [recipe, name] of guns) {
    const g = gunFromRecipe(recipeById(recipe)!, p, { displayName: name });
    p = applyPatch(p, addGunPatch(g, p)).next;
    ids.push(g.fullType);
  }
  return { p, ids };
}
const gun = (p: WeaponPackProject, id: string) => p.scripts.items[id] as WeaponItemDef;
const model = (id: string) => ({ id, meshAssetId: 'mesh', scale: 1, isStatic: true, attachments: {} });

describe('items', () => {
  it('adds a round that guns can name straight away', () => {
    const { p } = pack(['assault-rifle', 'M4']);
    const made = newItemPatch(p, { kind: 'ammo', displayName: '5.7 Rounds' });
    const next = applyPatch(p, made.patch).next;
    expect(made.fullType).toBe('TestGuns._57Rounds');
    expect(next.scripts.registries.ammoTypes).toContainEqual({ id: 'testguns:_57rounds', item: 'TestGuns._57Rounds' });
    expect(next.i18n.entries.ItemName['TestGuns._57Rounds']).toEqual({ EN: '5.7 Rounds' });
  });

  it('gives a new item the model for the hand and the ground at once', () => {
    const { p } = pack(['assault-rifle', 'M4']);
    const made = newItemPatch(p, { kind: 'weaponPart', displayName: 'Stock', modelId: 'StockModel' });
    const item = applyPatch(p, made.patch).next.scripts.items[made.fullType];
    expect(item).toMatchObject({ kind: 'weaponPart', staticModel: 'StockModel', worldStaticModel: 'StockModel' });
  });

  it('renames in the item and in the translation the game reads', () => {
    const { p, ids } = pack(['assault-rifle', 'M4']);
    const mag = gun(p, ids[0]).magazineType!;
    const next = applyPatch(p, renameItemPatch(p, mag, 'STANAG Magazine')).next;
    expect(next.scripts.items[mag].displayName).toBe('STANAG Magazine');
    expect(next.i18n.entries.ItemName[mag].EN).toBe('STANAG Magazine');
  });

  it('refuses to delete what a gun still feeds from, and says why', () => {
    const { p, ids } = pack(['assault-rifle', 'M4']);
    const mag = gun(p, ids[0]).magazineType!;
    expect(itemUsers(p, mag)).toEqual(['M4 feeds from it']);
    expect(deleteItemPatch(p, mag)).toBeNull();
  });

  it('deletes a gun with every record that named it, and frees its round and magazine', () => {
    const { p, ids } = pack(['assault-rifle', 'M4'], ['smg', 'MP5']);
    const mag = gun(p, ids[0]).magazineType!;
    const next = applyPatch(p, deleteItemPatch(p, ids[0])!).next;
    expect(next.scripts.items[ids[0]]).toBeUndefined();
    expect(next.gunworks.weapons[ids[0]]).toBeUndefined();
    expect(next.gunworks.rateOfFire.weapons[ids[0]]).toBeUndefined();
    expect(JSON.stringify(next.gunworks.magazines)).not.toContain(ids[0]);
    expect(next.gunworks.weapons[ids[1]]).toBeDefined();
    expect(itemUsers(next, mag)).toEqual([]);
    const gone = applyPatch(next, deleteItemPatch(next, mag)!).next;
    expect(gone.scripts.items[mag]).toBeUndefined();
    expect(JSON.stringify(gone.gunworks)).not.toContain(mag);
  });

  it('gives an item a model script of its own rather than editing a shared one', () => {
    let { p, ids } = pack(['assault-rifle', 'M4']);
    const mag = gun(p, ids[0]).magazineType!;
    p = applyPatch(p, setPath('m', ['scripts', 'models', 'M4Magazine'], model('M4Magazine'))).next;
    const own = ownModelOps(p, mag);
    expect(own.modelId).toBe('M4Magazine2');
    const next = applyPatch(p, { label: 'x', ops: own.ops }).next;
    expect(next.scripts.items[mag].staticModel).toBe('M4Magazine2');
  });
});

describe('a magazine shown on the gun', () => {
  const shown = () => {
    let { p, ids } = pack(['assault-rifle', 'M4']);
    const mag = gun(p, ids[0]).magazineType!;
    p = applyPatch(p, setPath('m', ['scripts', 'models', 'Stanag'], model('Stanag'))).next;
    p = applyPatch(p, setItemModelPatch(mag, 'Stanag')).next;
    p = applyPatch(p, setPath('stage', ['gunworks', 'weapons', ids[0], 'reload', 0, 'stages'], { load: { clipId: 'c' } })).next;
    p = applyPatch(p, setPath('clip', ['anims', 'clips', 'c'], { id: 'c', animName: 'Bob_M4_load', lengthSeconds: 1.7, source: { kind: 'baseDelta', baseClip: 'x', deltas: {} }, events: [] })).next;
    return { p, gunId: ids[0], mag };
  };
  const dec = new TextDecoder();
  const files = (p: WeaponPackProject) => Object.fromEntries(planFiles(p).files.map((f) => [f.path.split('/').pop()!, dec.decode(f.bytes)]));

  it('needs a magazine with a model', () => {
    const { p, ids } = pack(['assault-rifle', 'M4']);
    expect(fitMagazinePatch(p, ids[0])).toBeNull();
  });

  it('puts the magazine itself on the mount, which is the only thing the framework leaves there', () => {
    const { p, gunId, mag } = shown();
    const next = applyPatch(p, fitMagazinePatch(p, gunId)!).next;
    const slot = gun(next, gunId).attachments.find((s) => s.attachmentNameParent === 'magazine')!;
    expect(slot.partType).toBe('Clip');
    expect(slot.parts).toEqual([{ itemFullType: mag, modelId: 'Stanag' }]);
    expect(next.gunworks.weapons[gunId].reload[0]).toMatchObject({
      style: 'attachments', magItem: mag, attachments: { magPart: 'mag', parts: { mag: { partType: 'Clip', itemType: mag } } },
    });
    expect(next.scripts.items[`${mag}_Fitted`]).toBeUndefined();
    expect(showsMagazine(next, gunId)).toBe(true);
    expect(derivedItems(next)[mag]).toMatchObject({ kind: 'magazine', partType: 'Clip', mountOn: [gunId] });
  });

  it('writes that magazine as a weapon part the player cannot take off by hand', () => {
    const { p, gunId, mag } = shown();
    const next = applyPatch(p, fitMagazinePatch(p, gunId)!).next;
    const out = files(next);
    const name = mag.split('.').pop()!;
    const block = out['magazines.txt'].slice(out['magazines.txt'].indexOf(`item ${name}`));
    expect(block).toContain('ItemType = base:weaponpart,');
    expect(block).toContain('PartType = Clip,');
    expect(block).toContain(`MountOn = ${gunId},`);
    expect(block).toContain('CanAttach = Gunworks_AttachAndDetach.IsMagazine,');
    expect(block).toContain('CanDetach = Gunworks_AttachAndDetach.IsMagazine,');
    expect(block).toContain('MaxAmmo = 30,');
    expect(out['weapons.txt']).toMatch(new RegExp(`ModelWeaponPart = ${mag.replace('.', '\\.')} \\S*Stanag magazine magazine,`));
    expect(out['RegisterWeapons.lua']).toContain(`itemType = "${mag}"`);
  });

  it('seats the magazine during the clip when nobody timed it', () => {
    const { p, gunId, mag } = shown();
    const next = applyPatch(p, fitMagazinePatch(p, gunId)!).next;
    const node = Object.entries(files(next)).find(([k]) => k.endsWith('_Load.xml'))![1];
    expect(node).toContain('<m_EventName>changeWeaponPart</m_EventName>');
    expect(node).toMatch(/<m_TimePc>0\.30*<\/m_TimePc>/);
    expect(node).toContain(`<m_ParameterValue>${mag}</m_ParameterValue>`);
  });

  it('leaves a plain magazine a plain item', () => {
    const { p } = shown();
    expect(files(p)['magazines.txt']).toContain('ItemType = base:normal,');
    expect(files(p)['magazines.txt']).not.toContain('CanDetach');
  });

  it('replaces the copy an older pack fitted, through the fix the app offers', () => {
    const { p, gunId, mag } = shown();
    const copy = `${mag}_Fitted`;
    let old = applyPatch(p, setPath('copy', ['scripts', 'items', copy], { ...p.scripts.items[mag], id: copy, name: `${mag.split('.').pop()}_Fitted`, kind: 'weaponPart', raw: {} })).next;
    old = applyPatch(old, setPath('slots', ['scripts', 'items', gunId, 'attachments'],
      gun(old, gunId).attachments.map((s) => (s.attachmentNameParent === 'magazine' ? { ...s, parts: [{ itemFullType: copy, modelId: 'Stanag' }] } : s)))).next;
    old = applyPatch(old, setPath('profile', ['gunworks', 'weapons', gunId, 'reload', 0], {
      ...old.gunworks.weapons[gunId].reload[0], style: 'attachments', magItem: mag,
      attachments: { magPart: 'mag', parts: { mag: { partType: 'Clip', itemType: copy } } },
    })).next;
    const found = validate(old).filter((f) => f.rule === 'GW018');
    expect(found).toHaveLength(1);
    const next = applyPatch(old, fixFor(old, found[0])!).next;
    expect(next.scripts.items[copy]).toBeUndefined();
    expect(gun(next, gunId).attachments.find((s) => s.attachmentNameParent === 'magazine')!.parts).toEqual([{ itemFullType: mag, modelId: 'Stanag' }]);
    expect(validate(next).filter((f) => f.rule === 'GW018')).toEqual([]);
  });
});

describe('rounds and magazines', () => {
  it('changes what the magazine holds along with the gun', () => {
    const { p, ids } = pack(['assault-rifle', 'M4']);
    const next = applyPatch(p, setGunRoundPatch(p, ids[0], 'base:bullets_556')).next;
    expect(gun(next, ids[0]).ammoType).toBe('base:bullets_556');
    expect(next.scripts.items[gun(next, ids[0]).magazineType!].raw.AmmoType).toEqual(['base:bullets_556']);
  });

  it('lets one gun share another gun\'s magazine and keep an extended one as well', () => {
    const made = pack(['assault-rifle', 'M4'], ['assault-rifle', 'G36C']);
    const ids = made.ids;
    const stanag = gun(made.p, ids[0]).magazineType!;
    const own = gun(made.p, ids[1]).magazineType!;
    const p = applyPatch(made.p, setPath('family', ['gunworks', 'ammo', 'itemFamilies'], { rounds: [ids[1], own] })).next;
    const next = applyPatch(p, setGunMagazinesPatch(p, ids[1], [stanag, own], 'share')!).next;
    expect(gun(next, ids[1]).magazineType).toBe(stanag);
    expect(gunMagazines(next, ids[1])).toEqual([stanag, own]);
    expect(gunMagazines(next, ids[0])).toEqual([stanag]);
    const family = Object.values(next.gunworks.ammo.itemFamilies).find((f) => f.includes(ids[1]))!;
    expect(family).toEqual(expect.arrayContaining([ids[1], stanag, own]));
  });
});

describe('mounts', () => {
  it('adds a mount with its point on the model, and takes both away again', () => {
    const { p, ids } = pack(['assault-rifle', 'M4']);
    const next = applyPatch(p, addMountPatch(p, ids[0], 'stock')!).next;
    const slot = gun(next, ids[0]).attachments.find((s) => s.attachmentNameParent === 'stock')!;
    expect(slot.partType).toBe('Stock');
    expect(next.scripts.models[gun(next, ids[0]).modelId].attachments.stock).toEqual({ offset: [0, 0, 0], rotate: [0, 0, 0] });
    expect(addMountPatch(next, ids[0], 'stock')).toBeNull();
    const back = applyPatch(next, removeMountPatch(next, ids[0], slot.id)!).next;
    expect(gun(back, ids[0]).attachments.some((s) => s.attachmentNameParent === 'stock')).toBe(false);
    expect(back.scripts.models[gun(back, ids[0]).modelId].attachments.stock).toBeUndefined();
  });

  it('extends a vanilla part to accept the pack\'s gun, since MountOn names only vanilla guns', () => {
    const { p, ids } = pack(['assault-rifle', 'M4']);
    expect(emitForeignMounts(p)).toBeNull();
    const slots = gun(p, ids[0]).attachments.map((s) => (s.partType === 'Scope' ? { ...s, parts: [{ itemFullType: 'Base.x4Scope', modelId: 'Base.x4Scope' }] } : s));
    const next = applyPatch(p, setPath('s', ['scripts', 'items', ids[0], 'attachments'], slots)).next;
    expect(foreignMounts(next)).toEqual({ 'Base.x4Scope': [ids[0]] });
    const lua = emitForeignMounts(next)!;
    expect(lua).toContain('["Base.x4Scope"] = { "TestGuns.M4" }');
    expect(lua).toContain('script:DoParam("MountOn = " .. table.concat(names, ";"))');
    expect(lua).not.toMatch(/\bipairs\b|\bpcall\b/);
    expect(planFiles(next).files.some((f) => f.path.endsWith('/lua/shared/TestGuns/ExtendMounts.lua'))).toBe(true);
  });
});

describe('publishing files', () => {
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  it('writes the upload script from the pack\'s own settings', () => {
    let { p } = pack(['assault-rifle', 'M4']);
    p = applyPatch(p, setPath('id', ['publish', 'workshopId'], '123456')).next;
    const files = Object.fromEntries(emitPublish(p).map((f) => [f.path, f]));
    const upload = dec.decode(files['upload.sh'].bytes);
    expect(upload).toContain('MOD_TITLE="Test Guns"');
    expect(upload).toContain('WORKSHOP_ID=123456');
    expect(upload).toContain('VISIBILITY=2');
    expect(upload).toContain('MOD_FOLDER="TestGuns"');
    expect(upload).not.toContain('__');
    expect(dec.decode(files['Steam/description.bbcode'].bytes)).toContain('[h1]Test Guns[/h1]');
    expect(files['lint.sh'].seed).toBe(true);
    expect(files['finish.sh'].seed).toBe(true);
    expect(files['upload.sh'].seed).toBeUndefined();
  });

  it('writes nothing for a mod that keeps its own upload files', () => {
    let { p } = pack(['assault-rifle', 'M4']);
    p = applyPatch(p, setPath('off', ['publish', 'emitUploadScripts'], false)).next;
    expect(emitPublish(p)).toEqual([]);
  });

  it('creates a seeded file once and never owns or rewrites it', async () => {
    const seed = { path: 'lint.sh', bytes: enc.encode('new'), generator: 'publish/lint', markerStyle: 'none' as const, seed: true };
    const fresh = await planExport([seed], emptyManifest('p'), { async readFile() { return null; } }, 'now');
    expect(fresh.toWrite.map((w) => w.action)).toEqual(['create']);
    expect(fresh.nextManifest.files['lint.sh']).toBeUndefined();
    const edited = await planExport([seed], emptyManifest('p'), { async readFile() { return enc.encode('edited by hand'); } }, 'now');
    expect(edited.toWrite).toEqual([]);
    expect(edited.conflicts).toEqual([]);
  });
});
