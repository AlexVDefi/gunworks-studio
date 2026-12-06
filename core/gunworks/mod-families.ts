import { captureRegistrationLua } from '../lua/lua-sandbox';
import type { AmmoBullet } from '../model/project';
import type { LootSource } from '../world/loot';

export interface ModFamily {
  bullets: AmmoBullet[];
  items: string[];
  mods: string[];
  modNames: string[];
}

type FamilySource = LootSource & { infoId?: string; modName?: string };

const MENTIONS = /AmmoFamil|ItemsWithFamil|ItemWithFamil/;

export async function scanModFamilies(sources: FamilySource[]): Promise<Record<string, ModFamily>> {
  const out: Record<string, ModFamily> = {};
  const entry = (family: string): ModFamily => (out[family] ??= { bullets: [], items: [], mods: [], modNames: [] });
  for (const src of sources.filter((s) => s.isMod)) {
    const id = src.infoId ?? src.modId ?? src.id;
    const walk = async (dir: string, budget: { left: number }): Promise<void> => {
      let entries: Array<{ name: string; kind: 'file' | 'dir' }>;
      try { entries = await src.listDir(dir); } catch { return; }
      for (const e of entries) {
        if (budget.left-- <= 0) return;
        const rel = `${dir}/${e.name}`;
        if (e.kind === 'dir') { await walk(rel, budget); continue; }
        if (!e.name.toLowerCase().endsWith('.lua')) continue;
        let text: string;
        try { text = await src.readText(rel); } catch { continue; }
        if (!MENTIONS.test(text)) continue;
        const got = captureRegistrationLua(text, rel);
        for (const f of got.families) {
          const fam = entry(f.family);
          for (const b of f.bullets) {
            const i = fam.bullets.findIndex((x) => x.type === b.type);
            if (i >= 0) fam.bullets[i] = b; else fam.bullets.push(b);
          }
          if (f.bullets.length && !fam.mods.includes(id)) { fam.mods.push(id); fam.modNames.push(src.modName ?? id); }
        }
        for (const f of got.itemFamilies) {
          const fam = entry(f.family);
          for (const item of f.items) if (!fam.items.includes(item)) fam.items.push(item);
        }
      }
    };
    await walk('media/lua', { left: 4000 });
  }
  for (const [k, f] of Object.entries(out)) if (!f.bullets.length) delete out[k];
  return out;
}
