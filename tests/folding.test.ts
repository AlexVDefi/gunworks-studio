import { describe, expect, it } from 'vitest';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch } from '@core/model/patch';
import type { WeaponItemDef, WeaponPackProject } from '@core/model/project';
import { derivedItems, newItemPatch } from '@core/model/items';
import { addMountPatch } from '@core/model/mounts';
import { foldPartPatch, foldableParts, isCompanionItem, removeFoldPatch } from '@core/model/folding';
import { planFiles } from '@core/emit/plan';

function gunWithStock() {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns' }) as WeaponPackProject;
  const g = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'G36C' });
  p = applyPatch(p, addGunPatch(g, p)).next;
  const made = newItemPatch(p, { kind: 'weaponPart', displayName: 'Stock', modelId: 'StockModel' });
  p = applyPatch(p, made.patch).next;
  p = applyPatch(p, addMountPatch(p, g.fullType, 'stock', 'Stock')!).next;
  const gun = p.scripts.items[g.fullType] as WeaponItemDef;
  const slots = gun.attachments.map((s) => (s.attachmentNameParent === 'stock'
    ? { ...s, parts: [{ itemFullType: made.fullType, modelId: 'StockModel' }] } : s));
  p = applyPatch(p, { label: 'fit', ops: [{ op: 'set', path: ['scripts', 'items', g.fullType, 'attachments'], value: slots }] }).next;
  return { p, gun: g.fullType, stock: made.fullType };
}
const text = (p: WeaponPackProject, name: string): string => {
  const f = planFiles(p).files.find((x) => x.path.endsWith(name));
  return f ? new TextDecoder().decode(f.bytes) : '';
};

describe('a part that folds', () => {
  it('offers the parts fitted on the gun', () => {
    const { p, gun, stock } = gunWithStock();
    expect(foldableParts(p, gun)).toEqual([{ item: stock, label: 'Stock', mount: 'stock' }]);
  });

  it('makes the folded twin, its mount and the entry in one step', () => {
    const { p, gun, stock } = gunWithStock();
    const next = applyPatch(p, foldPartPatch(p, gun, 'stock', stock)!).next;
    const twin = `${stock}_Folded`;
    expect(next.scripts.items[twin]).toMatchObject({ kind: 'weaponPart', staticModel: 'StockModel', displayName: 'Stock (folded)' });
    const g = next.scripts.items[gun] as WeaponItemDef;
    const folded = g.attachments.find((s) => s.attachmentNameParent === 'stock_folded')!;
    expect(folded).toMatchObject({ partType: 'Stock', parts: [{ itemFullType: twin, modelId: 'StockModel' }] });
    expect(next.scripts.models[g.modelId].attachments.stock_folded).toEqual({ offset: [0, 0, 0], rotate: [0, 0, 0] });
    expect(next.gunworks.foldingStock[gun]).toEqual({
      initialState: 'deployed', modifiers: { folded: [], deployed: [] },
      attachments: { partType: 'Stock', deployed: stock, folded: twin },
    });
    expect(foldableParts(next, gun).map((c) => c.item)).toEqual([stock]);
    expect(isCompanionItem(next, twin)).toBe(true);
    expect(isCompanionItem(next, stock)).toBe(false);
  });

  it('exports both parts fitting the gun and both positions drawn from the one model', () => {
    const { p, gun, stock } = gunWithStock();
    const next = applyPatch(p, foldPartPatch(p, gun, 'stock', stock)!).next;
    const items = derivedItems(next);
    expect(items[`${stock}_Folded`]).toMatchObject({ partType: 'Stock', mountOn: [gun] });
    expect(items[stock]).toMatchObject({ partType: 'Stock', mountOn: [gun] });
    const lua = text(next, 'RegisterMovingParts.lua');
    expect(lua).toContain(`deployed = "${stock}"`);
    expect(lua).toContain(`folded = "${stock}_Folded"`);
    expect(lua).toContain('partType = "Stock"');
    const all = planFiles(next).files.map((f) => new TextDecoder().decode(f.bytes)).join('\n');
    expect(all).toMatch(/ModelWeaponPart = \S*Stock \S*StockModel stock stock,/);
    expect(all).toMatch(/ModelWeaponPart = \S*Stock_Folded \S*StockModel stock stock_folded,/);
  });

  it('writes what folding changes under the position it applies in, where the framework looks', () => {
    const { p, gun, stock } = gunWithStock();
    let next = applyPatch(p, foldPartPatch(p, gun, 'stock', stock)!).next;
    next = applyPatch(next, { label: 'mod', ops: [{ op: 'set', path: ['gunworks', 'foldingStock', gun, 'modifiers', 'folded'], value: [{ op: 'adjust', stat: 'HitChance', offset: -10 }] }] }).next;
    const lua = text(next, 'RegisterMovingParts.lua').replace(/\s+/g, ' ');
    expect(lua).toContain('modifiers = { folded = { StatsFactory.Adjust("HitChance", -10) }, }');
  });

  it('is undone completely', () => {
    const { p, gun, stock } = gunWithStock();
    const folded = applyPatch(p, foldPartPatch(p, gun, 'stock', stock)!).next;
    const back = applyPatch(folded, removeFoldPatch(folded, gun, 'stock')!).next;
    expect(back.gunworks.foldingStock[gun]).toBeUndefined();
    expect(back.scripts.items[`${stock}_Folded`]).toBeUndefined();
    expect((back.scripts.items[gun] as WeaponItemDef).attachments.map((s) => s.attachmentNameParent)).not.toContain('stock_folded');
    expect(back.scripts.items[stock]).toBeDefined();
  });
});
