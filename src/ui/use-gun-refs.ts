import { useEffect, useMemo, useState } from 'react';
import { loadItemNames } from '@core/i18n/translations.js';
import { useProjectSelector } from '../state/project-context';
import { buildGunCatalogue, COPYABLE_STATS, type CopyableStat, type GunRef } from '@core/browse/gun-catalogue';
import { buildMagazineCatalogue, type MagazineRef } from '@core/browse/magazine-catalogue';
import { isWeapon, type WeaponItemDef } from '@core/model/project';
import type { Workspace } from '../platform/install';

type ItemNames = { get: (name: string, modName: string | null) => string | null };
type Named = { name: string; label: string; source: string; isMod: boolean };

const scriptsOf = (ws: Workspace) => ws.index.scriptFiles as Array<{ rel: string; text: string; sourceIndex: number }>;
const sourcesOf = (ws: Workspace) => ws.index.sources.map((s: { id: string; isMod?: boolean; modName?: string }, index: number) => ({
  index,
  label: s.modName || (s.isMod ? s.id : 'Base game'),
  isMod: !!s.isMod,
}));

function useNamed<T extends Named>(ws: Workspace | null | undefined, list: T[]): T[] {
  const [names, setNames] = useState<ItemNames | null>(null);
  useEffect(() => {
    if (!ws) return;
    let live = true;
    void (loadItemNames(ws.index, 'EN') as Promise<ItemNames>).then((n) => { if (live) setNames(n); }, () => {});
    return () => { live = false; };
  }, [ws]);
  return useMemo<T[]>(() => (names
    ? list.map((r) => { const n = names.get(r.name, r.isMod ? r.source : null); return n ? { ...r, label: n } : r; })
      .sort((a, b) => (Number(a.isMod) - Number(b.isMod)) || a.label.localeCompare(b.label))
    : list), [list, names]);
}

export function useMagazineRefs(ws: Workspace | null | undefined): MagazineRef[] {
  const list = useMemo<MagazineRef[]>(() => (ws ? buildMagazineCatalogue(scriptsOf(ws), sourcesOf(ws)) : []), [ws]);
  return useNamed(ws, list);
}

export function useGunRefs(ws: Workspace | null | undefined): GunRef[] {
  const fromWorkspace = useMemo<GunRef[]>(() => (ws ? buildGunCatalogue(scriptsOf(ws), sourcesOf(ws)) : []), [ws]);
  const named = useNamed(ws, fromWorkspace);

  const fromPack = useProjectSelector(['scripts', 'items'], (p) => {
    const out: GunRef[] = [];
    for (const [fullType, item] of Object.entries(p.scripts.items)) {
      if (!isWeapon(item)) continue;
      const gun = item as WeaponItemDef;
      const stats: Partial<Record<CopyableStat, number>> = {};
      for (const k of COPYABLE_STATS) {
        const v = (gun.stats as Record<string, unknown>)[k];
        if (typeof v === 'number' && Number.isFinite(v)) stats[k] = v;
      }
      out.push({
        key: `pack:${fullType}`,
        fullType,
        name: gun.name,
        label: gun.displayName || gun.name,
        source: 'This project',
        isMod: false,
        magFed: Boolean(gun.magazineType),
        ammoType: gun.ammoType,
        magazineType: gun.magazineType,
        stats,
      });
    }
    return out.sort((a, b) => a.label.localeCompare(b.label));
  });

  return useMemo(() => [...fromPack, ...named], [fromPack, named]);
}
