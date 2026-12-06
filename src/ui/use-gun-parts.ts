import { useCallback } from 'react';
import { useProjectSelector } from '../state/project-context';
import { isWeapon } from '@core/model/project';

export interface GunParts {
  items: string[];
  partTypes: string[];
  allItems: string[];
}

export function useGunParts(fullType: string): GunParts {
  return useProjectSelector(['scripts', 'items'], useCallback((p) => {
    const gun = p.scripts.items[fullType];
    const items = new Set<string>();
    const partTypes = new Set<string>();
    if (gun && isWeapon(gun)) {
      for (const slot of gun.attachments) {
        partTypes.add(slot.partType);
        for (const part of slot.parts) items.add(part.itemFullType);
      }
    }
    const allItems = new Set<string>();
    for (const item of Object.values(p.scripts.items)) {
      if (item.kind === 'weaponPart' || item.partType) allItems.add(item.id);
      if (!isWeapon(item)) continue;
      for (const slot of item.attachments) for (const part of slot.parts) allItems.add(part.itemFullType);
    }
    return {
      items: [...items].sort(),
      partTypes: [...partTypes].sort(),
      allItems: [...allItems].sort(),
    };
  }, [fullType]));
}

export function useGunList(): Array<{ fullType: string; displayName: string }> {
  return useProjectSelector(['scripts', 'items'], useCallback((p) => (
    Object.values(p.scripts.items)
      .filter(isWeapon)
      .map((g) => ({ fullType: g.id, displayName: g.displayName || g.name }))
      .sort((a, b) => a.fullType.localeCompare(b.fullType))
  ), []));
}
