import type { Op, Patch } from './patch';
import { isWeapon, type WeaponPackProject } from './project';

export const gunProfile = (p: WeaponPackProject, gun: string): string | undefined =>
  Object.keys(p.gunworks.magazines.weaponProfiles).find((k) => p.gunworks.magazines.weaponProfiles[k].includes(gun));

export function gunMagazines(p: WeaponPackProject, gun: string): string[] {
  const profile = gunProfile(p, gun);
  const listed = profile ? p.gunworks.magazines.profiles[profile] ?? [] : [];
  if (listed.length) return listed;
  const item = p.scripts.items[gun];
  return item && isWeapon(item) && item.magazineType ? [item.magazineType] : [];
}

const magRoundOps = (p: WeaponPackProject, mags: string[], ammoType: string | undefined, force: boolean): Op[] => {
  const ops: Op[] = [];
  if (!ammoType) return ops;
  for (const m of mags) {
    const item = p.scripts.items[m];
    if (!item || item.kind !== 'magazine') continue;
    if (!force && item.raw.AmmoType?.[0]) continue;
    if (item.raw.AmmoType?.[0] !== ammoType) ops.push({ op: 'set', path: ['scripts', 'items', m, 'raw', 'AmmoType'], value: [ammoType] });
  }
  return ops;
};

const capacityOps = (p: WeaponPackProject, gun: string, rounds: number): Op[] => {
  const item = p.scripts.items[gun];
  if (!item || !isWeapon(item) || !Number.isFinite(rounds) || rounds <= 0) return [];
  const ops: Op[] = [];
  if (item.maxAmmo !== rounds) ops.push({ op: 'set', path: ['scripts', 'items', gun, 'maxAmmo'], value: rounds });
  if (item.stats.MaxAmmo !== undefined && item.stats.MaxAmmo !== rounds) ops.push({ op: 'set', path: ['scripts', 'items', gun, 'stats', 'MaxAmmo'], value: rounds });
  return ops;
};

export function setMagazineRoundsPatch(p: WeaponPackProject, magazine: string, rounds: number): Patch {
  const ops: Op[] = [{ op: 'set', path: ['scripts', 'items', magazine, 'raw', 'MaxAmmo'], value: [rounds] }];
  for (const gun of Object.values(p.scripts.items)) {
    if (isWeapon(gun) && gun.magazineType === magazine) ops.push(...capacityOps(p, gun.id, rounds));
  }
  return { label: 'Change how many it holds', coalesceKey: `rounds:${magazine}`, ops };
}

export const gunFamily = (p: WeaponPackProject, gun: string): string | undefined =>
  Object.keys(p.gunworks.ammo.itemFamilies).find((k) => p.gunworks.ammo.itemFamilies[k].includes(gun));

export function setGunFamilyPatch(p: WeaponPackProject, gun: string, family: string | null, from?: string): Patch {
  const members = [gun, ...gunMagazines(p, gun).filter((m) => p.scripts.items[m])];
  const families: Record<string, string[]> = {};
  for (const [k, items] of Object.entries(p.gunworks.ammo.itemFamilies)) {
    const kept = items.filter((i) => !members.includes(i));
    if (kept.length) families[k] = kept;
  }
  if (family) families[family] = [...new Set([...(families[family] ?? []), ...members])];
  const sources: Record<string, string> = {};
  for (const [k, mod] of Object.entries(p.gunworks.ammo.familySources ?? {})) if (families[k]) sources[k] = mod;
  if (family && from) sources[family] = from;
  return {
    label: family ? 'Change the round family' : 'Take it out of its round family',
    ops: [
      { op: 'set', path: ['gunworks', 'ammo', 'itemFamilies'], value: families },
      { op: 'set', path: ['gunworks', 'ammo', 'familySources'], value: sources },
    ],
  };
}

export function setGunRoundPatch(p: WeaponPackProject, gun: string, ammoType: string | undefined): Patch {
  return {
    label: 'Change the round',
    ops: [
      { op: 'set', path: ['scripts', 'items', gun, 'ammoType'], value: ammoType },
      ...magRoundOps(p, gunMagazines(p, gun), ammoType, true),
    ],
  };
}

export function setGunMagazinesPatch(p: WeaponPackProject, gun: string, mags: string[], label: string): Patch | null {
  const item = p.scripts.items[gun];
  if (!item || !isWeapon(item)) return null;
  const { profiles, weaponProfiles } = p.gunworks.magazines;
  const nextProfiles = { ...profiles };
  const nextWeapons = { ...weaponProfiles };

  const old = gunProfile(p, gun);
  if (old) {
    const rest = weaponProfiles[old].filter((g) => g !== gun);
    if (rest.length) nextWeapons[old] = rest;
    else { delete nextWeapons[old]; delete nextProfiles[old]; }
  }
  if (mags.length) {
    let name = `${item.name}_mags`;
    for (let n = 2; nextProfiles[name]; n++) name = `${item.name}_mags${n}`;
    nextProfiles[name] = mags;
    nextWeapons[name] = [gun];
  }

  const families = { ...p.gunworks.ammo.itemFamilies };
  const family = Object.keys(families).find((k) => families[k].includes(gun));
  if (family) {
    const before = new Set(gunMagazines(p, gun));
    const kept = families[family].filter((x) => !before.has(x) || mags.includes(x));
    families[family] = [...new Set([...kept, ...mags])];
  }

  return {
    label,
    ops: [
      { op: 'set', path: ['scripts', 'items', gun, 'magazineType'], value: mags[0] },
      { op: 'set', path: ['gunworks', 'magazines'], value: { profiles: nextProfiles, weaponProfiles: nextWeapons } },
      { op: 'set', path: ['gunworks', 'ammo', 'itemFamilies'], value: families },
      ...magRoundOps(p, mags, item.ammoType, false),
      ...capacityOps(p, gun, Number(p.scripts.items[mags[0]]?.raw.MaxAmmo?.[0])),
    ],
  };
}
