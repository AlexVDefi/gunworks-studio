import { safeName } from './defaults';
import type { Op, Patch } from './patch';
import { isWeapon, type GunworksModel, type ItemDef, type WeaponPackProject } from './project';
import { gunMagazines } from './ammo';

export type NewItemKind = 'ammo' | 'magazine' | 'weaponPart' | 'generic';

export const AMMO_TAG = 'base:ammo';

export const ITEM_KIND_LABEL: Record<NewItemKind, string> = {
  ammo: 'A round',
  magazine: 'A magazine',
  weaponPart: 'A gun part',
  generic: 'Something else',
};

export interface NewItemOptions {
  kind: NewItemKind;
  displayName: string;
  modelId?: string;
}

const qualified = (ref: string, module: string): string => (ref.includes('.') ? ref : `${module}.${ref}`);

export const roundOf = (p: WeaponPackProject, ammoType: string | undefined): string | undefined =>
  (ammoType ? p.scripts.registries.ammoTypes.find((a) => a.id.toLowerCase() === ammoType.toLowerCase())?.item : undefined);

export function newItemPatch(p: WeaponPackProject, o: NewItemOptions): { patch: Patch; fullType: string } {
  const module = p.layout.defaultModule;
  let name = safeName(o.displayName);
  for (let n = 2; p.scripts.items[`${module}.${name}`]; n++) name = `${safeName(o.displayName)}${n}`;
  const fullType = `${module}.${name}`;
  const model = o.modelId ? { staticModel: o.modelId, worldStaticModel: o.modelId } : {};

  const base = { id: fullType, module, name, displayName: o.displayName, icon: name, tags: [] as string[], ...model };
  const ops: Op[] = [];
  let item: ItemDef;
  if (o.kind === 'ammo') {
    item = { ...base, kind: 'ammo', weight: 0.01, tags: [AMMO_TAG], raw: { CanStack: [true], Count: [5] } };
    const types = p.scripts.registries.ammoTypes;
    ops.push({ op: 'set', path: ['scripts', 'registries', 'ammoTypes'], value: [...types, { id: `${module.toLowerCase()}:${name.toLowerCase()}`, item: fullType }] });
  } else if (o.kind === 'magazine') {
    item = { ...base, kind: 'magazine', weight: 0.3, raw: { MaxAmmo: [30], CanStack: [false] } };
  } else if (o.kind === 'weaponPart') {
    item = { ...base, kind: 'weaponPart', weight: 0.3, partType: '', mountOn: [], raw: {} };
  } else {
    item = { ...base, kind: 'generic', weight: 0.1, raw: {} };
  }
  ops.unshift({ op: 'set', path: ['scripts', 'items', fullType], value: item });
  ops.push({ op: 'set', path: ['i18n', 'entries', 'ItemName', fullType], value: { EN: o.displayName } });
  return { patch: { label: `Add ${o.displayName}`, ops }, fullType };
}

export function renameItemPatch(p: WeaponPackProject, fullType: string, displayName: string): Patch {
  const names = p.i18n.entries.ItemName?.[fullType] ?? {};
  return {
    label: 'Rename the item',
    coalesceKey: `rename:${fullType}`,
    ops: [
      { op: 'set', path: ['scripts', 'items', fullType, 'displayName'], value: displayName },
      { op: 'set', path: ['i18n', 'entries', 'ItemName', fullType], value: { ...names, EN: displayName } },
    ],
  };
}

const COMPANIONS = ['_Fitted', '_Folded'];

export function setItemModelPatch(fullType: string, modelId: string | undefined, p?: WeaponPackProject): Patch {
  const ops: Op[] = [];
  const ids = [fullType, ...COMPANIONS.map((s) => `${fullType}${s}`).filter((id) => p?.scripts.items[id])];
  for (const id of ids) {
    ops.push({ op: 'set', path: ['scripts', 'items', id, 'staticModel'], value: modelId });
    ops.push({ op: 'set', path: ['scripts', 'items', id, 'worldStaticModel'], value: modelId });
  }
  if (p && modelId) {
    for (const gun of Object.values(p.scripts.items)) {
      if (!isWeapon(gun) || !gun.attachments.some((s) => s.parts.some((x) => ids.includes(qualified(x.itemFullType, gun.module)) && x.modelId !== modelId))) continue;
      const slots = gun.attachments.map((s) => ({
        ...s, parts: s.parts.map((x) => (ids.includes(qualified(x.itemFullType, gun.module)) ? { ...x, modelId } : x)),
      }));
      ops.push({ op: 'set', path: ['scripts', 'items', gun.id, 'attachments'], value: slots });
    }
  }
  return { label: modelId ? 'Give the item a model' : 'Take the model off the item', ops };
}

export function ownModelOps(p: WeaponPackProject, fullType: string): { modelId: string; ops: Op[] } {
  const base = p.scripts.items[fullType]?.name ?? safeName(fullType);
  let modelId = base;
  for (let n = 2; p.scripts.models[modelId]; n++) modelId = `${base}${n}`;
  return {
    modelId,
    ops: [
      { op: 'set', path: ['scripts', 'models', modelId], value: { id: modelId, meshAssetId: '', scale: 1, isStatic: true, attachments: {} } },
      ...setItemModelPatch(fullType, modelId, p).ops,
    ],
  };
}

export function shownMagazine(p: WeaponPackProject, gun: string): ItemDef | undefined {
  const item = p.scripts.items[gun];
  const mag = item && isWeapon(item) && item.magazineType ? p.scripts.items[item.magazineType] : undefined;
  return mag && mag.staticModel && p.scripts.models[mag.staticModel] ? mag : undefined;
}

export const MAGAZINE_MOUNT_KIND = 'Clip';

export function showsMagazine(p: WeaponPackProject, gun: string): boolean {
  const profile = p.gunworks.weapons[gun]?.reload[0];
  const key = profile?.style === 'attachments' ? profile.attachments?.magPart : undefined;
  return Boolean(key && profile!.attachments?.parts?.[key]?.itemType);
}

export function fitMagazinePatch(p: WeaponPackProject, gun: string, accepted?: string[]): Patch | null {
  const item = p.scripts.items[gun];
  const profile = p.gunworks.weapons[gun]?.reload[0];
  if (!item || !isWeapon(item) || !profile) return null;
  const mags = (accepted ?? gunMagazines(p, gun)).filter((m) => {
    const it = p.scripts.items[m];
    return it && it.kind === 'magazine' && it.staticModel && p.scripts.models[it.staticModel];
  });
  if (!mags.length) return null;
  const ops: Op[] = [];

  let slots = item.attachments;
  let slot = slots.find((s) => s.attachmentNameParent === 'magazine') ?? slots.find((s) => s.partType === MAGAZINE_MOUNT_KIND);
  if (!slot) {
    slot = { id: `slot_mag_${item.name}`, partType: MAGAZINE_MOUNT_KIND, attachmentNameSelf: 'magazine', attachmentNameParent: 'magazine', parts: [] };
    slots = [...slots, slot];
    if (!p.scripts.models[item.modelId]?.attachments.magazine) {
      ops.push({ op: 'set', path: ['scripts', 'models', item.modelId, 'attachments', 'magazine'], value: { offset: [0, 0, 0], rotate: [0, 0, 0] } });
    }
  }
  const slotId = slot.id;
  const magazineLike = (ref: string): boolean => {
    const id = qualified(ref, item.module);
    return p.scripts.items[id]?.kind === 'magazine' || id.endsWith('_Fitted');
  };
  const parts = [
    ...slot.parts.filter((x) => !magazineLike(x.itemFullType)),
    ...mags.map((m) => ({ itemFullType: m, modelId: p.scripts.items[m].staticModel! })),
  ];
  slots = slots.map((s) => (s.id === slotId ? { ...s, partType: MAGAZINE_MOUNT_KIND, parts } : s));
  ops.push({ op: 'set', path: ['scripts', 'items', gun, 'attachments'], value: slots });
  ops.push({
    op: 'set',
    path: ['gunworks', 'weapons', gun, 'reload', 0],
    value: {
      ...profile, style: 'attachments', sprite: undefined, magItem: mags[0],
      attachments: { ...profile.attachments, magPart: 'mag', parts: { ...profile.attachments?.parts, mag: { partType: MAGAZINE_MOUNT_KIND, itemType: mags[0] } } },
    },
  });

  for (const old of Object.keys(p.scripts.items).filter((id) => id.endsWith('_Fitted') && p.scripts.items[id.slice(0, -7)])) {
    const elsewhere = Object.values(p.scripts.items).some((g) => isWeapon(g) && g.id !== gun
      && g.attachments.some((sl) => sl.parts.some((x) => qualified(x.itemFullType, g.module) === old)));
    if (elsewhere) continue;
    ops.push({ op: 'delete', path: ['scripts', 'items', old] });
    if (p.i18n.entries.ItemName?.[old]) ops.push({ op: 'delete', path: ['i18n', 'entries', 'ItemName', old] });
  }
  return { label: 'Show the magazine on the gun', ops };
}

export function itemUsers(p: WeaponPackProject, fullType: string): string[] {
  const out: string[] = [];
  const target = p.scripts.items[fullType];
  if (!target || isWeapon(target)) return out;
  for (const it of Object.values(p.scripts.items)) {
    if (it.id === fullType) continue;
    if (isWeapon(it)) {
      if (it.magazineType === fullType) out.push(`${it.displayName} feeds from it`);
      if (roundOf(p, it.ammoType) === fullType) out.push(`${it.displayName} fires it`);
      if (it.attachments.some((s) => s.parts.some((x) => qualified(x.itemFullType, it.module) === fullType))) out.push(`It fits on ${it.displayName}`);
    } else if (it.kind === 'magazine' && roundOf(p, String(it.raw.AmmoType?.[0] ?? '')) === fullType) {
      out.push(`${it.displayName} holds it`);
    }
  }
  for (const [gun, entry] of Object.entries(p.gunworks.weapons)) {
    const name = p.scripts.items[gun]?.displayName ?? gun;
    const r = entry.reload[0];
    if (r?.consumes?.includes(fullType)) out.push(`${name} uses one up per round`);
    if (r?.magItem === fullType) out.push(`${name} shows it during the reload`);
  }
  for (const [gun, e] of [...Object.entries(p.gunworks.foldingStock), ...Object.entries(p.gunworks.foldingBipod)]) {
    if (e.attachments?.folded === fullType || e.attachments?.deployed === fullType) out.push(`${p.scripts.items[gun]?.displayName ?? gun} folds it`);
  }
  for (const clip of Object.values(p.anims.clips)) {
    if (clip.events.some((e) => e.value === fullType || e.value?.endsWith(`=${fullType}`))) { out.push('A reload animation moves it'); break; }
  }
  return [...new Set(out)];
}

export function derivedItems(p: WeaponPackProject): Record<string, ItemDef> {
  const out: Record<string, ItemDef> = { ...p.scripts.items };
  for (const item of Object.values(out)) {
    const base = COMPANIONS.filter((s) => item.id.endsWith(s)).map((s) => out[item.id.slice(0, -s.length)])[0];
    if (base && !isWeapon(item)) out[item.id] = { ...item, icon: base.icon, iconAssetId: base.iconAssetId, weight: base.weight };
  }
  for (const gun of Object.values(p.scripts.items)) {
    if (!isWeapon(gun)) continue;
    for (const slot of gun.attachments) {
      for (const part of slot.parts) {
        const id = qualified(part.itemFullType, gun.module);
        const item = out[id];
        if (!item || isWeapon(item)) continue;
        const mountOn = item.mountOn ?? [];
        out[id] = {
          ...item,
          partType: item.partType || slot.partType,
          mountOn: mountOn.includes(gun.id) ? mountOn : [...mountOn, gun.id],
          staticModel: item.staticModel ?? (p.scripts.models[part.modelId] ? part.modelId : undefined),
        };
      }
    }
  }
  return out;
}

const omit = <T>(rec: Record<string, T>, key: string): Record<string, T> => {
  if (!(key in rec)) return rec;
  const { [key]: _gone, ...rest } = rec;
  return rest;
};
const lists = (rec: Record<string, string[]>, ft: string): Record<string, string[]> =>
  Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, v.filter((x) => x !== ft)] as const).filter(([, v]) => v.length));
const pairs = (list: Array<[string, string]>, ft: string) => list.filter(([a, b]) => a !== ft && b !== ft);

function scrub(gw: GunworksModel, ft: string): GunworksModel {
  const profiles = lists(gw.magazines.profiles, ft);
  const weaponProfiles = Object.fromEntries(Object.entries(lists(gw.magazines.weaponProfiles, ft)).filter(([k]) => profiles[k]));
  return {
    ...gw,
    weapons: omit(gw.weapons, ft),
    ammo: {
      families: Object.fromEntries(Object.entries(gw.ammo.families).map(([k, v]) => [k, v.filter((b) => b.type !== ft)] as const).filter(([, v]) => v.length)),
      itemFamilies: lists(gw.ammo.itemFamilies, ft),
      ammoStats: gw.ammo.ammoStats,
    },
    magazines: { profiles: Object.fromEntries(Object.entries(profiles).filter(([k]) => weaponProfiles[k])), weaponProfiles },
    speedLoaders: lists(omit(gw.speedLoaders, ft), ft),
    rateOfFire: { weapons: omit(gw.rateOfFire.weapons, ft), spreadParts: omit(gw.rateOfFire.spreadParts, ft), spreadAmmo: omit(gw.rateOfFire.spreadAmmo, ft) },
    railing: { railings: lists(gw.railing.railings, ft), weaponExclusions: lists(omit(gw.railing.weaponExclusions, ft), ft), exclusives: pairs(gw.railing.exclusives, ft) },
    partStats: omit(gw.partStats, ft),
    universal: { outcomes: gw.universal.outcomes.filter((o) => o.weaponType !== ft && o.genericItemType !== ft).map((o) => ({ ...o, outcomes: o.outcomes.filter((x) => x !== ft) })) },
    dynamicPairs: pairs(gw.dynamicPairs, ft),
    upgradeExclusives: pairs(gw.upgradeExclusives, ft),
    requiredAttachments: gw.requiredAttachments.filter((r) => r.childType !== ft),
    preventRemoval: gw.preventRemoval.filter((x) => x !== ft),
    foldingBipod: omit(gw.foldingBipod, ft),
    foldingStock: omit(gw.foldingStock, ft),
    bayonets: {
      mountable: lists(gw.bayonets.mountable, ft),
      knives: gw.bayonets.knives.filter((k) => k.knifeType !== ft),
      integrated: omit(gw.bayonets.integrated, ft),
      exclusives: pairs(gw.bayonets.exclusives, ft),
    },
    underbarrels: gw.underbarrels.filter((u) => u.attachmentType !== ft && u.underbarrelType !== ft),
    ordnance: { items: omit(gw.ordnance.items, ft), ammo: omit(gw.ordnance.ammo, ft) },
  };
}

export function deleteItemPatch(p: WeaponPackProject, fullType: string): Patch | null {
  const item = p.scripts.items[fullType];
  if (!item || itemUsers(p, fullType).length) return null;
  const ops: Op[] = [
    { op: 'delete', path: ['scripts', 'items', fullType] },
    { op: 'set', path: ['gunworks'], value: scrub(p.gunworks, fullType) },
  ];
  const types = p.scripts.registries.ammoTypes.filter((a) => a.item !== fullType);
  if (types.length !== p.scripts.registries.ammoTypes.length) ops.push({ op: 'set', path: ['scripts', 'registries', 'ammoTypes'], value: types });
  if (p.i18n.entries.ItemName?.[fullType]) ops.push({ op: 'delete', path: ['i18n', 'entries', 'ItemName', fullType] });
  if (p.recipeDefaults[fullType]) ops.push({ op: 'delete', path: ['recipeDefaults', fullType] });
  const loot = p.world.distribution
    .filter((d) => !((d.op === 'place' || d.op === 'setChance') && d.item === fullType) && !(d.op === 'insert' && d.newItem === fullType))
    .map((d) => (d.op === 'insertMany' ? { ...d, items: d.items.filter((i) => i !== fullType) } : d));
  if (JSON.stringify(loot) !== JSON.stringify(p.world.distribution)) ops.push({ op: 'set', path: ['world', 'distribution'], value: loot });
  for (const [id, r] of Object.entries(p.scripts.recipes ?? {})) {
    if (JSON.stringify(r).includes(`"${fullType}"`)) ops.push({ op: 'delete', path: ['scripts', 'recipes', id] });
  }
  for (const gun of Object.values(p.scripts.items)) {
    if (!isWeapon(gun) || gun.id === fullType) continue;
    const slots = gun.attachments.map((s) => ({ ...s, parts: s.parts.filter((x) => qualified(x.itemFullType, gun.module) !== fullType) }));
    if (slots.some((s, i) => s.parts.length !== gun.attachments[i].parts.length)) ops.push({ op: 'set', path: ['scripts', 'items', gun.id, 'attachments'], value: slots });
  }
  return { label: `Delete ${item.displayName || item.name}`, ops };
}
