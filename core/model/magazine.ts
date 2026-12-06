import { setGunMagazinesPatch } from './ammo';
import { applyPatch, type Patch } from './patch';
import { isWeapon, type ItemDef, type WeaponPackProject } from './project';
import { GUN_TYPE_RECIPES } from './recipes';

export function gunMagazinePatch(p: WeaponPackProject, fullType: string): Patch | null {
  const gun = p.scripts.items[fullType];
  if (!gun || !isWeapon(gun)) return null;
  const made = Object.values(p.scripts.items).find((i) => i.kind === 'magazine' && (i.raw.GunType ?? []).includes(fullType));
  if (made) return setGunMagazinesPatch(p, fullType, [made.id], 'Give it its magazine back');

  const archetype = p.gunworks.weapons[fullType]?.reload?.[0]?.archetype;
  const capacity = GUN_TYPE_RECIPES.find((r) => r.archetype === archetype && r.magazineCapacity != null)?.magazineCapacity ?? 30;
  let name = `${gun.name}Magazine`;
  for (let n = 2; p.scripts.items[`${gun.module}.${name}`]; n++) name = `${gun.name}Magazine${n}`;
  const magazine: ItemDef = {
    id: `${gun.module}.${name}`,
    module: gun.module,
    name,
    kind: 'magazine',
    displayName: `${gun.displayName} Magazine`,
    icon: name,
    weight: 0.3,
    tags: [],
    raw: {
      MaxAmmo: [capacity],
      ...(gun.ammoType ? { AmmoType: [gun.ammoType] } : {}),
      GunType: [fullType],
      CanStack: [false],
    },
  };
  const create: Patch = { label: 'Create a magazine', ops: [{ op: 'set', path: ['scripts', 'items', magazine.id], value: magazine }] };
  const link = setGunMagazinesPatch(applyPatch(p, create).next, fullType, [magazine.id], 'Create a magazine');
  return link ? { label: 'Create a magazine', ops: [...create.ops, ...link.ops] } : null;
}
