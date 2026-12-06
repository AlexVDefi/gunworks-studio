import { CLEAN_SUFFIX, PROP_BONES, cleanClipName, despikeBone, renameSet } from './xedit';

export { CLEAN_SUFFIX, cleanClipName };

export interface CleanedClip {
  stockClip: string;
  cleanClip: string;
  text: string;
  despiked: number;
}

export class CleanBaseError extends Error {}

export function cleanBaseClip(stockClip: string, stockText: string): CleanedClip {
  if (!stockClip) throw new CleanBaseError('No clip name given.');
  if (stockClip.endsWith(CLEAN_SUFFIX)) {
    throw new CleanBaseError(`"${stockClip}" is already a cleaned copy. Build from the stock clip instead.`);
  }
  if (!stockText.trim()) throw new CleanBaseError(`"${stockClip}" is empty.`);

  let text = stockText;
  let despiked = 0;
  for (const bone of PROP_BONES) {
    try {
      const r = despikeBone(text, bone, stockClip);
      text = r.text;
      despiked += r.keys;
    } catch {
    }
  }

  const clean = cleanClipName(stockClip);
  let renamed: { text: string; count: number };
  try {
    renamed = renameSet(text, stockClip, clean);
  } catch {
    renamed = { text, count: 0 };
  }
  if (!renamed.count) {
    throw new CleanBaseError(
      `"${stockClip}" contains no animation of that name, so a copy would collide with the original instead of replacing it.`,
    );
  }
  return { stockClip, cleanClip: clean, text: renamed.text, despiked };
}

export interface CleanBatch {
  cleaned: CleanedClip[];
  mapping: Record<string, string>;
  failed: Array<{ stockClip: string; reason: string }>;
}

export function cleanBaseClips(
  stockClips: string[],
  readStock: (clip: string) => string | null,
): CleanBatch {
  const cleaned: CleanedClip[] = [];
  const mapping: Record<string, string> = {};
  const failed: Array<{ stockClip: string; reason: string }> = [];
  const seen = new Set<string>();

  for (const stock of stockClips) {
    if (!stock || stock.endsWith(CLEAN_SUFFIX) || seen.has(stock)) continue;
    seen.add(stock);

    const text = readStock(stock);
    if (text == null) {
      failed.push({ stockClip: stock, reason: 'not found in the game install' });
      continue;
    }
    try {
      const c = cleanBaseClip(stock, text);
      cleaned.push(c);
      mapping[stock] = c.cleanClip;
    } catch (e) {
      failed.push({ stockClip: stock, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return { cleaned, mapping, failed };
}
