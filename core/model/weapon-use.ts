import type { ItemDef, WeaponItemDef } from './project';

export const WEAPON_USES = ['firearm', 'melee', 'thrown', 'spawner', 'other'] as const;
export type WeaponUse = (typeof WEAPON_USES)[number];

export const WEAPON_USE_LABEL: Record<WeaponUse, string> = {
  firearm: 'Firearm', melee: 'Melee weapon', thrown: 'Grenade or explosive', spawner: 'Spawner', other: 'Something else',
};

export function detectWeaponUse(name: string, get: (key: string) => string | undefined, ammoType?: string): WeaponUse {
  const v = (k: string) => (get(k) ?? '').toString().trim().toLowerCase();
  const yes = (k: string) => v(k) === 'true';
  if (/spawner/i.test(name)) return 'spawner';
  if (v('SwingAnim') === 'throw' || v('ExplosionPower') || v('DisplayCategory') === 'explosives' || /explosion/i.test(name)) return 'thrown';
  if (yes('Ranged') || yes('IsAimedFirearm') || v('SubCategory') === 'firearm' || v('Tags').includes('base:firearm') || ammoType) return 'firearm';
  if (!v('WeaponSprite') && !v('MinDamage') && !v('SwingAnim') && !v('SubCategory')) return 'spawner';
  if (v('SubCategory') || v('SwingAnim') || v('Categories')) return 'melee';
  return 'other';
}

const scriptValue = (i: WeaponItemDef, k: string): string | undefined => {
  const s = (i.stats as Record<string, unknown>)[k] ?? i.raw[k]?.[0];
  return s === undefined || s === null ? undefined : String(s);
};

export function weaponUse(i: WeaponItemDef): WeaponUse {
  return i.use ?? detectWeaponUse(i.name, (k) => (k === 'WeaponSprite' ? i.modelId || scriptValue(i, k) : k === 'Tags' ? i.tags.join(';') || scriptValue(i, k) : scriptValue(i, k)), i.ammoType);
}

export const isFirearm = (i: ItemDef): i is WeaponItemDef => i.kind === 'weapon' && weaponUse(i as WeaponItemDef) === 'firearm';
