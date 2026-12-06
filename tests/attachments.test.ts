import { describe, expect, it } from 'vitest';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import type { WeaponItemDef, WeaponPackProject } from '@core/model/project';
import { newItemPatch } from '@core/model/items';
import { addMountPatch } from '@core/model/mounts';
import { foldPartPatch } from '@core/model/folding';
import { iconParts, shownParts } from '@core/model/fitted';
import { ICON_DEFAULTS, iconSettings } from '@core/model/icon-settings';
import { KNOWN_MOUNTS } from '@core/model/mount-kinds';

const set = (p: WeaponPackProject, path: (string | number)[], v: unknown) => applyPatch(p, setPath('t', path, v)).next;

function gun() {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns' }) as WeaponPackProject;
  const g = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'G36C' });
  p = applyPatch(p, addGunPatch(g, p)).next;
  const made = newItemPatch(p, { kind: 'weaponPart', displayName: 'Stock', modelId: 'StockModel' });
  p = applyPatch(p, made.patch).next;
  p = set(p, ['scripts', 'models', 'StockModel'], {
    id: 'StockModel', module: 'TestGuns', name: 'StockModel', meshAssetId: 'mesh1', scale: 1, isStatic: true,
    attachments: { stock: { offset: [0, 0.01, 0], rotate: [0, 0, 0] } }, raw: {},
  });
  p = applyPatch(p, addMountPatch(p, g.fullType, 'stock', 'Stock')!).next;
  const fit = (q: WeaponPackProject, name: string, parts: Array<{ itemFullType: string; modelId: string }>) => {
    const w = q.scripts.items[g.fullType] as WeaponItemDef;
    return set(q, ['scripts', 'items', g.fullType, 'attachments'], w.attachments.map((s) => (s.attachmentNameParent === name ? { ...s, parts } : s)));
  };
  p = fit(p, 'stock', [{ itemFullType: made.fullType, modelId: 'StockModel' }]);
  if (!(p.scripts.items[g.fullType] as WeaponItemDef).attachments.some((s) => s.attachmentNameParent === 'rail_up')) {
    p = applyPatch(p, addMountPatch(p, g.fullType, 'rail_up')!).next;
  }
  p = fit(p, 'rail_up', [
    { itemFullType: 'Base.x2Scope', modelId: 'Base.x2Scope' },
    { itemFullType: 'Base.x4Scope', modelId: 'Base.x4Scope' },
  ]);
  const slot = (name: string) => (p.scripts.items[g.fullType] as WeaponItemDef).attachments.find((s) => s.attachmentNameParent === name)!.id;
  return { p, fullType: g.fullType, stock: made.fullType, slot };
}

describe('what each spot shows while fitting attachments', () => {
  it('draws a pack part from the pack and a game part from the game folder', () => {
    const { p, fullType, stock, slot } = gun();
    const shown = shownParts(p, fullType);
    const onStock = shown.find((x) => x.slotId === slot('stock'))!;
    expect(onStock).toMatchObject({ item: stock, modelId: 'StockModel', selfName: 'stock' });
    expect(onStock.self).toEqual({ offset: [0, 0.01, 0], rotate: [0, 0, 0] });
    expect(shown.find((x) => x.slotId === slot('rail_up'))).toMatchObject({ item: 'Base.x2Scope', external: 'Base.x2Scope' });
  });

  it('shows the picked attachment, and nothing when the pick is empty', () => {
    const { p, fullType, slot } = gun();
    const rail = slot('rail_up');
    expect(shownParts(p, fullType, { [rail]: 'Base.x4Scope' }).find((x) => x.slotId === rail)?.item).toBe('Base.x4Scope');
    expect(shownParts(p, fullType, { [rail]: '' }).some((x) => x.slotId === rail)).toBe(false);
  });

  it('shows a folding part in the position the gun starts in, unless the other is picked', () => {
    const { p: p0, fullType, stock } = gun();
    const p = applyPatch(p0, foldPartPatch(p0, fullType, 'stock', stock)!).next;
    const twin = (p.scripts.items[fullType] as WeaponItemDef).attachments.find((s) => s.attachmentNameParent === 'stock_folded')!;
    expect(shownParts(p, fullType).some((x) => x.slotId === twin.id)).toBe(false);
    expect(shownParts(p, fullType, { [twin.id]: `${stock}_Folded` }).some((x) => x.slotId === twin.id)).toBe(true);
  });
});

describe('spot part types', () => {
  it('puts lasers and lights on the side and under rails, as the game types them', () => {
    const type = (n: string) => KNOWN_MOUNTS.find((m) => m.name === n)?.partType;
    for (const n of ['rail_left', 'rail_right', 'rail_down', 'muzzle']) expect(type(n)).toBe('Canon');
    expect(type('rail_up')).toBe('Scope');
    expect(type('recoilpad')).toBe('RecoilPad');
    expect(type('sling')).toBe('Sling');
  });

  it('gives a new gun the same types', () => {
    const { p, fullType } = gun();
    for (const s of (p.scripts.items[fullType] as WeaponItemDef).attachments) {
      const known = KNOWN_MOUNTS.find((m) => m.name === s.attachmentNameParent);
      if (known) expect(s.partType).toBe(known.partType);
    }
  });
});

describe('what the icon draws', () => {
  it('shows what the gun is found with unless a spot is picked', () => {
    const { p, fullType, stock, slot } = gun();
    expect(iconParts(p, fullType).map((x) => x.item)).toEqual([stock]);
    const picked = iconParts(p, fullType, { [slot('rail_up')]: 'Base.x4Scope', [slot('stock')]: '' });
    expect(picked.map((x) => x.item)).toEqual(['Base.x4Scope']);
  });

  it('keeps saved settings over the defaults', () => {
    const { p: p0, fullType } = gun();
    expect(iconSettings(p0, fullType)).toEqual(ICON_DEFAULTS);
    const p = set(p0, ['iconSettings', fullType, 'turn'], 30);
    expect(iconSettings(p, fullType)).toMatchObject({ turn: 30, ambient: ICON_DEFAULTS.ambient, parts: {} });
  });
});
