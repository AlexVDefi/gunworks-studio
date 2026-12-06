import type { Op, Patch } from './patch';
import { isWeapon, type FoldingEntry, type ItemDef, type WeaponPackProject } from './project';

export type FoldSystem = 'stock' | 'bipod';
const KEY = { stock: 'foldingStock', bipod: 'foldingBipod' } as const;

const qualified = (ref: string, module: string): string => (ref.includes('.') ? ref : `${module}.${ref}`);
const twinOf = (part: ItemDef): string => `${part.module}.${part.name}_Folded`;

export function foldableParts(p: WeaponPackProject, gun: string): Array<{ item: string; label: string; mount: string }> {
  const item = p.scripts.items[gun];
  if (!item || !isWeapon(item)) return [];
  const out: Array<{ item: string; label: string; mount: string }> = [];
  for (const slot of item.attachments) {
    for (const x of slot.parts) {
      const id = qualified(x.itemFullType, item.module);
      const part = p.scripts.items[id];
      if (!part || isWeapon(part) || id.endsWith('_Folded') || id.endsWith('_Fitted')) continue;
      out.push({ item: id, label: part.displayName || part.name, mount: slot.attachmentNameParent });
    }
  }
  return out;
}

export function foldPartPatch(p: WeaponPackProject, gun: string, system: FoldSystem, partItem: string): Patch | null {
  const item = p.scripts.items[gun];
  const part = p.scripts.items[partItem];
  if (!item || !isWeapon(item) || !part || isWeapon(part)) return null;
  const slot = item.attachments.find((s) => s.parts.some((x) => qualified(x.itemFullType, item.module) === partItem));
  if (!slot) return null;
  const modelId = slot.parts.find((x) => qualified(x.itemFullType, item.module) === partItem)!.modelId;
  const twinId = twinOf(part);
  const mount = `${slot.attachmentNameParent}_folded`;
  const ops: Op[] = [];

  if (!p.scripts.items[twinId]) {
    const name = `${part.displayName || part.name} (folded)`;
    const twin: ItemDef = {
      id: twinId, module: part.module, name: `${part.name}_Folded`, kind: 'weaponPart', displayName: name,
      icon: part.icon, iconAssetId: part.iconAssetId, weight: part.weight, tags: [],
      staticModel: part.staticModel, worldStaticModel: part.worldStaticModel, raw: {},
    };
    ops.push({ op: 'set', path: ['scripts', 'items', twinId], value: twin });
    ops.push({ op: 'set', path: ['i18n', 'entries', 'ItemName', twinId], value: { EN: name } });
  }

  let slots = item.attachments;
  const there = slots.find((s) => s.attachmentNameParent === mount);
  if (!there) {
    slots = [...slots, {
      id: `slot_fold_${slot.id}`, partType: slot.partType, attachmentNameSelf: slot.attachmentNameSelf,
      attachmentNameParent: mount, parts: [{ itemFullType: twinId, modelId }],
    }];
  } else if (!there.parts.some((x) => qualified(x.itemFullType, item.module) === twinId)) {
    slots = slots.map((s) => (s === there ? { ...s, parts: [...s.parts, { itemFullType: twinId, modelId }] } : s));
  }
  if (slots !== item.attachments) ops.push({ op: 'set', path: ['scripts', 'items', gun, 'attachments'], value: slots });
  if (!p.scripts.models[item.modelId]?.attachments[mount]) {
    const from = p.scripts.models[item.modelId]?.attachments[slot.attachmentNameParent];
    ops.push({
      op: 'set',
      path: ['scripts', 'models', item.modelId, 'attachments', mount],
      value: { offset: [...(from?.offset ?? [0, 0, 0])], rotate: [...(from?.rotate ?? [0, 0, 0])] },
    });
  }

  const old = p.gunworks[KEY[system]][gun];
  const entry: FoldingEntry = {
    initialState: old?.initialState ?? 'deployed',
    modifiers: old?.modifiers ?? { folded: [], deployed: [] },
    attachments: { partType: slot.partType, deployed: partItem, folded: twinId },
  };
  ops.push({ op: 'set', path: ['gunworks', KEY[system], gun], value: entry });
  return { label: `Make the ${part.displayName || part.name} fold`, ops };
}

export function removeFoldPatch(p: WeaponPackProject, gun: string, system: FoldSystem): Patch | null {
  const item = p.scripts.items[gun];
  const entry = p.gunworks[KEY[system]][gun];
  if (!entry) return null;
  const ops: Op[] = [{ op: 'delete', path: ['gunworks', KEY[system], gun] }];
  const twinId = entry.attachments?.folded;
  if (twinId && twinId.endsWith('_Folded') && item && isWeapon(item)) {
    const gone = item.attachments.filter((s) => s.parts.length === 1 && qualified(s.parts[0].itemFullType, item.module) === twinId);
    if (gone.length) {
      ops.push({ op: 'set', path: ['scripts', 'items', gun, 'attachments'], value: item.attachments.filter((s) => !gone.includes(s)) });
      for (const s of gone) {
        if (!p.scripts.models[item.modelId]?.attachments[s.attachmentNameParent]) continue;
        ops.push({ op: 'delete', path: ['scripts', 'models', item.modelId, 'attachments', s.attachmentNameParent] });
      }
    }
    const elsewhere = Object.values(p.scripts.items).some((it) => isWeapon(it) && it.id !== gun
      && it.attachments.some((s) => s.parts.some((x) => qualified(x.itemFullType, it.module) === twinId)));
    if (!elsewhere && p.scripts.items[twinId]) {
      ops.push({ op: 'delete', path: ['scripts', 'items', twinId] });
      if (p.i18n.entries.ItemName?.[twinId]) ops.push({ op: 'delete', path: ['i18n', 'entries', 'ItemName', twinId] });
    }
  }
  return { label: `Remove the folding ${system}`, ops };
}

export const isCompanionItem = (p: WeaponPackProject, fullType: string): boolean => {
  const m = /^(.*)_(Folded|Fitted)$/.exec(fullType);
  return Boolean(m && p.scripts.items[m[1]]);
};
