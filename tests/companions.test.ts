import { describe, expect, it } from 'vitest';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import type { WeaponItemDef, WeaponPackProject } from '@core/model/project';
import { derivedItems, fitMagazinePatch, setItemModelPatch } from '@core/model/items';
import { planFiles, unusedLooseModels } from '@core/emit/plan';

const model = (id: string, meshAssetId: string) => ({ id, meshAssetId, scale: 1, isStatic: true, attachments: {} });
const loose = (id: string) => ({ id, kind: 'mesh', name: id, fileName: `${id}.fbx`, sha256: id, bytes: 3, origin: 'imported' });

function gunWithFittedMagazine() {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns' }) as WeaponPackProject;
  const g = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'M4' });
  p = applyPatch(p, addGunPatch(g, p)).next;
  const gun = p.scripts.items[g.fullType] as WeaponItemDef;
  const mag = gun.magazineType!;
  for (const id of ['MagA', 'MagB']) {
    p = applyPatch(p, setPath('rec', ['assets', 'records', id], loose(id))).next;
    p = applyPatch(p, setPath('model', ['scripts', 'models', id], model(id, id))).next;
  }
  p = applyPatch(p, setItemModelPatch(mag, 'MagA', p)).next;
  p = applyPatch(p, setPath('stage', ['gunworks', 'weapons', g.fullType, 'reload', 0, 'stages'], { load: { clipId: 'c' } })).next;
  p = applyPatch(p, fitMagazinePatch(p, g.fullType)!).next;
  return { p, gun: g.fullType, mag };
}

describe('the mount that draws an item, and the copy the app makes of one', () => {
  it('change model with the item', () => {
    const { p, gun, mag } = gunWithFittedMagazine();
    const next = applyPatch(p, setItemModelPatch(mag, 'MagB', p)).next;
    const slot = (next.scripts.items[gun] as WeaponItemDef).attachments.find((s) => s.partType === 'Clip')!;
    expect(slot.parts).toEqual([{ itemFullType: mag, modelId: 'MagB' }]);
  });

  it('a copy carries the icon and weight the item has now, not the ones it had when it was made', () => {
    const { p, mag } = gunWithFittedMagazine();
    const copy = `${mag}_Folded`;
    let next = applyPatch(p, setPath('copy', ['scripts', 'items', copy], { ...p.scripts.items[mag], id: copy, kind: 'weaponPart', iconAssetId: 'icon-old', weight: 0.1 })).next;
    next = applyPatch(next, setPath('icon', ['scripts', 'items', mag, 'iconAssetId'], 'icon-new')).next;
    next = applyPatch(next, setPath('w', ['scripts', 'items', mag, 'weight'], 0.7)).next;
    expect(derivedItems(next)[copy]).toMatchObject({ iconAssetId: 'icon-new', weight: 0.7 });
  });
});

describe('a dragged-in model nothing uses', () => {
  it('stays out of the model script and its file stays out of the pack', () => {
    const { p, mag } = gunWithFittedMagazine();
    const next = applyPatch(p, setItemModelPatch(mag, 'MagB', p)).next;
    expect([...unusedLooseModels(next)]).toEqual(['MagA']);
    const { files } = planFiles(next, { assets: () => new Uint8Array([1, 2, 3]) });
    const models = new TextDecoder().decode(files.find((f) => f.path.endsWith('models.txt'))!.bytes);
    expect(models).toContain('model MagB');
    expect(models).not.toContain('model MagA');
    expect(files.some((f) => f.path.endsWith('MagB.fbx'))).toBe(true);
    expect(files.some((f) => f.path.endsWith('MagA.fbx'))).toBe(false);
  });

  it('is kept when the model came with an adopted mod', () => {
    const { p, mag } = gunWithFittedMagazine();
    let next = applyPatch(p, setItemModelPatch(mag, 'MagB', p)).next;
    next = applyPatch(next, setPath('adopted', ['assets', 'records', 'MagA', 'externalPath'], 'weapons/MagA.fbx')).next;
    expect(unusedLooseModels(next).size).toBe(0);
  });
});
