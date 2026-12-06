import type { ItemDef, WeaponPackProject } from '../model/project';
import { isWeapon } from '../model/project';
import { vanillaAmmo } from '../gunworks/vanilla-ammo';

export interface PropChoice {
  item: string;
  label: string;
  hint?: string;
  kind: ItemDef['kind'];
  role: 'magazine' | 'round' | 'part' | 'other';
  own: boolean;
}

export function propChoices(project: WeaponPackProject, fullType: string): PropChoice[] {
  const items = project.scripts.items;
  const gun = items[fullType];
  const out: PropChoice[] = [];
  const seen = new Set<string>();

  const push = (item: string | undefined, hint: string, own = false, role?: PropChoice['role']) => {
    if (!item || seen.has(item)) return;
    const def = items[item];
    if (!def) return;
    seen.add(item);
    out.push({ item, label: def.displayName || def.name, hint, kind: def.kind, own, role: role ?? (def.kind === 'magazine' ? 'magazine' : def.kind === 'ammo' ? 'round' : def.kind === 'weaponPart' ? 'part' : 'other') });
  };

  if (gun && isWeapon(gun)) {
    push(preferredMagazine(project, gun.magazineType), 'this gun takes it', true, 'magazine');
    push(roundFor(project, gun.ammoType), 'the round it fires', true, 'round');
    const stock = vanillaAmmo(gun.ammoType);
    if (stock && !seen.has(stock.item)) {
      seen.add(stock.item);
      out.push({ item: stock.item, label: stock.label, hint: 'the round it fires', kind: 'ammo', own: true, role: 'round' });
    }
    for (const slot of gun.attachments) {
      for (const p of slot.parts) push(qualifyPart(p.itemFullType, gun.module), `a ${slot.partType.toLowerCase()} for this gun`, true, /mag|clip/i.test(slot.partType) ? 'magazine' : 'part');
    }
  }

  const RANK: Record<string, number> = { magazine: 0, ammo: 1, reloadProp: 2, weaponPart: 3, fakeItem: 4 };
  const rest = Object.entries(items)
    .filter(([id, d]) => !seen.has(id) && d.kind in RANK)
    .sort((a, b) => (RANK[a[1].kind] - RANK[b[1].kind]) || a[0].localeCompare(b[0]));
  for (const [id, d] of rest) push(id, kindHint(d.kind));

  return out;
}

const kindHint = (k: ItemDef['kind']): string =>
  k === 'magazine' ? 'a magazine in this project'
    : k === 'ammo' ? 'a round in this project'
      : k === 'reloadProp' ? 'a reload prop in this project'
        : k === 'weaponPart' ? 'a part in this project'
          : 'in this project';

function preferredMagazine(project: WeaponPackProject, magazineType: string | undefined): string | undefined {
  if (!magazineType) return undefined;
  if (project.scripts.items[magazineType]) return magazineType;
  return project.gunworks.magazines.profiles[magazineType]?.[0];
}

export function magazinePart(
  project: WeaponPackProject,
  fullType: string,
): { partType: string; itemType: string } | null {
  const gun = project.scripts.items[fullType];
  if (!gun || !isWeapon(gun)) return null;
  const mag = project.scripts.items[preferredMagazine(project, gun.magazineType) ?? ''];
  const magModels = new Set([mag?.staticModel, mag?.worldStaticModel].filter(Boolean));
  if (!magModels.size) return null;
  for (const slot of gun.attachments) {
    for (const p of slot.parts) {
      const itemType = qualifyPart(p.itemFullType, gun.module);
      const part = project.scripts.items[itemType];
      const models = [p.modelId, part?.staticModel, part?.worldStaticModel];
      if (models.some((m) => m && magModels.has(m))) {
        return { partType: part?.partType || slot.partType, itemType };
      }
    }
  }
  return null;
}

export const qualifyPart = (item: string, module: string): string =>
  item.includes('.') ? item : `${module}.${item}`;

function roundFor(project: WeaponPackProject, ammoType: string | undefined): string | undefined {
  if (!ammoType) return undefined;
  if (project.scripts.items[ammoType]) return ammoType;
  return project.scripts.registries.ammoTypes.find((a) => a.id === ammoType)?.item;
}

export function substitutesAtRuntime(project: WeaponPackProject, item: string): boolean {
  return project.scripts.items[item]?.kind === 'magazine';
}
