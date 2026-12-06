import { flattenSource } from '@core/anim/flatten';
import { childText } from '@core/anim/xml';
import type { GripCandidate } from '@core/anim/wireset';
import type { AssetSource } from './fsa-source';

const PLAYER_DIR = 'media/AnimSets/player';

async function playerRoots(src: AssetSource): Promise<string[]> {
  const found: string[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 5) return;
    let entries;
    try { entries = await src.listDir(dir); } catch { return; }
    for (const e of entries) {
      if (e.kind !== 'dir') continue;
      const next = dir ? `${dir}/${e.name}` : e.name;
      if (e.name.toLowerCase() === 'player' && dir.toLowerCase().endsWith('animsets')) {
        found.push(next);
      } else {
        await walk(next, depth + 1);
      }
    }
  };
  try {
    if ((await src.listDir(PLAYER_DIR)).length) return [PLAYER_DIR];
  } catch {  }
  await walk('', 0);
  return found;
}

async function xmlUnder(src: AssetSource, root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 6) return;
    let entries;
    try { entries = await src.listDir(dir); } catch { return; }
    for (const e of entries) {
      const next = `${dir}/${e.name}`;
      if (e.kind === 'dir') await walk(next, depth + 1);
      else if (e.name.toLowerCase().endsWith('.xml')) out.push(next);
    }
  };
  await walk(root, 0);
  return out;
}

export async function gripCandidatesFrom(src: AssetSource): Promise<GripCandidate[]> {
  const out: GripCandidate[] = [];
  for (const root of await playerRoots(src)) {
    const read = async (rel: string): Promise<string | null> => {
      try { return await src.readText(`${root}/${rel}`); } catch { return null; }
    };
    for (const abs of await xmlUnder(src, root)) {
      const rel = abs.slice(root.length + 1);
      let text: string;
      try { text = await src.readText(abs); } catch { continue; }
      try {
        const flat = await flattenSource(rel, text, read);
        const name = childText(flat, 'm_Name')?.trim() || rel.replace(/^.*\//, '').replace(/\.xml$/i, '');
        const slash = rel.lastIndexOf('/');
        out.push({
          state: slash < 0 ? '' : rel.slice(0, slash),
          nodeName: name,
          flat,
          modId: src.isMod ? src.modId : undefined,
        });
      } catch {
      }
    }
  }
  return out;
}

export async function gripCandidates(sources: AssetSource[]): Promise<GripCandidate[]> {
  const out: GripCandidate[] = [];
  for (const src of sources) out.push(...await gripCandidatesFrom(src));
  return out;
}
