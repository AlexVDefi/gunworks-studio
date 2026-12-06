import type { CatalogueSource, ScriptText } from './model-catalogue';

export interface SoundRef {
  name: string;
  category?: string;
  source: string;
  isMod: boolean;
}

const SOUND_RE = /(?:^|[{;,\s])sound[ \t]+([A-Za-z0-9_]+)/gm;
const CATEGORY_RE = /^[ \t]*category[ \t]*=[ \t]*([A-Za-z0-9_ ]+)/m;

export function buildSoundCatalogue(files: ScriptText[], sources: CatalogueSource[]): SoundRef[] {
  const seen = new Map<string, SoundRef>();

  for (const file of files) {
    const src = sources[file.sourceIndex];
    if (!src) continue;
    if (!file.text.includes('sound ')) continue;

    SOUND_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = SOUND_RE.exec(file.text))) {
      const name = m[1];
      if (seen.has(name)) continue;
      const cat = CATEGORY_RE.exec(file.text.slice(m.index, m.index + 200));
      seen.set(name, {
        name,
        category: cat ? cat[1].trim() : undefined,
        source: src.label,
        isMod: src.isMod,
      });
    }
  }

  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function soundsForSlot(all: SoundRef[], suffix: string, family?: string): SoundRef[] {
  const suf = suffix.toLowerCase();
  const fam = family?.toLowerCase().replace(/[^a-z0-9]/g, '') ?? '';
  const score = (s: SoundRef): number => {
    const n = s.name.toLowerCase();
    const inFamily = fam.length >= 2 && n.startsWith(fam);
    const endsWith = suf.length > 0 && n.endsWith(suf);
    if (inFamily && endsWith) return 0;
    if (endsWith) return 1;
    if (inFamily) return 2;
    return 3;
  };
  return [...all].sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name));
}
