import { parseScriptFile } from '../scripts/item-parse';
import type { CatalogueSource, ScriptText } from './model-catalogue';

export const COPYABLE_STATS = [
  'MaxDamage', 'MinDamage', 'MaxRange', 'MinRange', 'AimingTime', 'RecoilDelay', 'MinAngle',
  'ConditionMax', 'ConditionLowerChanceOneIn', 'MaxSightRange', 'MinSightRange', 'SwingTime',
  'ReloadTime', 'HitChance', 'CriticalChance', 'MaxHitCount', 'ProjectileCount', 'JamGunChance',
  'KnockdownMod', 'PushBackMod', 'SoundRadius', 'SoundVolume', 'AimingPerkCritModifier',
  'AimingPerkHitChanceModifier', 'AimingPerkRangeModifier', 'AimingPerkMinAngleModifier',
  'ClipSize', 'RecoilDelayModifier', 'SplatNumber', 'WeaponWeight', 'Weight',
] as const;

export type CopyableStat = (typeof COPYABLE_STATS)[number];

export interface GunRef {
  key: string;
  fullType: string;
  name: string;
  label: string;
  source: string;
  isMod: boolean;
  magFed: boolean;
  ammoType?: string;
  magazineType?: string;
  stats: Partial<Record<CopyableStat, number>>;
  modelName?: string;
}

const COPYABLE = new Set<string>(COPYABLE_STATS);

export const spaceWords = (s: string): string =>
  s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Za-z])(\d)/g, '$1 $2');

const numOf = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').trim());
  return Number.isFinite(n) ? n : undefined;
};

export function buildGunCatalogue(files: ScriptText[], sources: CatalogueSource[]): GunRef[] {
  const out: GunRef[] = [];
  const seen = new Set<string>();

  for (const file of files) {
    const src = sources[file.sourceIndex];
    if (!src) continue;
    const parsed = parseScriptFile(file.text, file.rel, src.label, { keepProps: true });

    for (const item of parsed.items) {
      if (item.kind !== 'weapon') continue;
      const props = (item as { props?: Record<string, unknown> }).props ?? {};
      const sub = String(props.SubCategory ?? '').toLowerCase();
      if (sub !== 'firearm') continue;

      if (seen.has(item.fullType)) continue;
      seen.add(item.fullType);

      const stats: Partial<Record<CopyableStat, number>> = {};
      for (const [k, v] of Object.entries(props)) {
        if (!COPYABLE.has(k)) continue;
        const n = numOf(Array.isArray(v) ? v[0] : v);
        if (n !== undefined) stats[k as CopyableStat] = n;
      }

      const magazineType = props.MagazineType ? String(props.MagazineType) : undefined;
      out.push({
        key: `${src.label}:${item.fullType}`,
        fullType: item.fullType,
        name: item.name,
        label: String(props.DisplayName ?? '').trim() || spaceWords(item.name),
        source: src.label,
        isMod: src.isMod,
        magFed: Boolean(magazineType),
        ammoType: props.AmmoType ? String(props.AmmoType) : undefined,
        magazineType,
        stats,
        modelName: item.weaponSprite ?? undefined,
      });
    }
  }

  return out.sort((a, b) =>
    (Number(a.isMod) - Number(b.isMod)) || a.label.localeCompare(b.label));
}

export function statsToCopy(
  ref: GunRef,
  skip: readonly CopyableStat[] = [],
): Partial<Record<CopyableStat, number>> {
  const drop = new Set<string>(skip);
  const out: Partial<Record<CopyableStat, number>> = {};
  for (const [k, v] of Object.entries(ref.stats)) {
    if (drop.has(k)) continue;
    out[k as CopyableStat] = v as number;
  }
  return out;
}

export function searchGuns(refs: GunRef[], query: string): GunRef[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return refs;
  return refs.filter((r) => {
    const hay = `${r.label} ${r.name} ${r.fullType} ${r.source}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
