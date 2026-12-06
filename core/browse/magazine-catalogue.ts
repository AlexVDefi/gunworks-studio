import { parseScriptFile } from '../scripts/item-parse';
import type { CatalogueSource, ScriptText } from './model-catalogue';
import { spaceWords } from './gun-catalogue';

export interface MagazineRef {
  fullType: string;
  name: string;
  label: string;
  ammoType?: string;
  maxAmmo?: number;
  source: string;
  isMod: boolean;
}

export function buildMagazineCatalogue(files: ScriptText[], sources: CatalogueSource[]): MagazineRef[] {
  const out: MagazineRef[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    const src = sources[file.sourceIndex];
    if (!src) continue;
    for (const item of parseScriptFile(file.text, file.rel, src.label, { keepProps: true }).items) {
      if (item.kind !== 'magazine' || seen.has(item.fullType)) continue;
      seen.add(item.fullType);
      const props = (item as { props?: Record<string, unknown> }).props ?? {};
      const first = (v: unknown) => String(Array.isArray(v) ? v[0] : v ?? '').trim();
      const max = Number(first(props.MaxAmmo));
      out.push({
        fullType: item.fullType,
        name: item.name,
        label: first(props.DisplayName) || spaceWords(item.name),
        ammoType: first(props.AmmoType) || undefined,
        maxAmmo: Number.isFinite(max) && max > 0 ? max : undefined,
        source: src.label,
        isMod: src.isMod,
      });
    }
  }
  return out.sort((a, b) => (Number(a.isMod) - Number(b.isMod)) || a.label.localeCompare(b.label));
}
