import { parseScriptText, walkBlocks, prop } from '../scripts/script-parser.js';

const LANG_SEGS = ['media', 'lua', 'shared', 'translate'];

export const LANGUAGE_NAMES = {
  EN: 'English', AR: 'Arabic', CA: 'Catalan', CH: 'Chinese (Traditional)', CN: 'Chinese (Simplified)',
  CS: 'Czech', DA: 'Danish', DE: 'German', ES: 'Spanish', FI: 'Finnish', FR: 'French', HU: 'Hungarian',
  ID: 'Indonesian', IT: 'Italian', JP: 'Japanese', KO: 'Korean', NL: 'Dutch', NO: 'Norwegian',
  PH: 'Filipino', PL: 'Polish', PT: 'Portuguese', PTBR: 'Portuguese (Brazil)', RO: 'Romanian',
  RU: 'Russian', TH: 'Thai', TR: 'Turkish', UA: 'Ukrainian',
};
export const languageLabel = (code) => LANGUAGE_NAMES[code.toUpperCase()] || code;

export function parseItemNames(text, isJson) {
  const map = new Map();
  const add = (rawKey, value) => {
    if (!rawKey || value == null) return;
    const key = String(rawKey).replace(/^ItemName_/i, '');
    const dot = key.indexOf('.');
    const item = dot >= 0 ? key.slice(dot + 1) : key;
    if (item) map.set(item.toLowerCase(), String(value));
  };
  if (isJson) {
    try {
      const obj = JSON.parse(text);
      if (obj && typeof obj === 'object') {
        for (const [k, v] of Object.entries(obj)) if (typeof v === 'string') add(k, v);
        return map;
      }
    } catch {  }
  }
  const re = /"?((?:ItemName_)?[A-Za-z0-9_][\w.]*)"?\s*[:=]\s*"((?:\\.|[^"\\])*)"/g;
  let m;
  while ((m = re.exec(text))) {
    if (!/ItemName_|\./.test(m[1])) continue;
    add(m[1], m[2].replace(/\\"/g, '"').replace(/\\n/g, ' ').replace(/\\\\/g, '\\'));
  }
  return map;
}

async function translateDir(source) {
  let real = '';
  for (const seg of LANG_SEGS) {
    const entries = await source.listDir(real);
    const hit = entries.find((e) => e.kind === 'dir' && e.name.toLowerCase() === seg);
    if (!hit) return null;
    real = real ? `${real}/${hit.name}` : hit.name;
  }
  return real;
}

function itemNameFile(files) {
  const json = files.find((e) => e.kind === 'file' && e.name.toLowerCase() === 'itemname.json');
  if (json) return { name: json.name, isJson: true };
  const txt = files.find((e) => e.kind === 'file' && /^itemname(_[a-z0-9]+)?\.txt$/i.test(e.name));
  return txt ? { name: txt.name, isJson: false } : null;
}

async function readLangDict(source, tdir, lang) {
  const entries = await source.listDir(tdir);
  const langDir = entries.find((e) => e.kind === 'dir' && e.name.toLowerCase() === lang.toLowerCase());
  if (!langDir) return null;
  const dirRel = `${tdir}/${langDir.name}`;
  const file = itemNameFile(await source.listDir(dirRel));
  if (!file) return null;
  try { return parseItemNames(await source.readText(`${dirRel}/${file.name}`), file.isJson); }
  catch { return null; }
}

const modelMapCache = new WeakMap();
function buildModelItemMap(scriptFiles) {
  if (!scriptFiles) return new Map();
  const cached = modelMapCache.get(scriptFiles);
  if (cached) return cached;
  const itemByModel = new Map();
  for (const f of scriptFiles || []) {
    let blocks; try { blocks = parseScriptText(f.text); } catch { continue; }
    walkBlocks(blocks, (b) => {
      if (b.type !== 'item' || !b.name) return;
      const ws = prop(b, 'WeaponSprite');
      if (ws) { const model = ws.split('.').pop().toLowerCase(); if (model && !itemByModel.has(model)) itemByModel.set(model, b.name.toLowerCase()); }
    });
  }
  modelMapCache.set(scriptFiles, itemByModel);
  return itemByModel;
}

const stripStateSuffix = (n) => n
  .replace(/_(L|R)Hand$/i, '')
  .replace(/_(Ground|Hand)(Cooked|Rotten|Burnt|Overdone|Stale)?$/i, '')
  .replace(/_(Cooked|Rotten|Burnt|Overdone|Stale)$/i, '');

export async function listLanguages(index) {
  const sources = (index && index.sources) || index || [];
  const langs = new Set();
  await Promise.all((sources || []).map(async (src) => {
    const tdir = await translateDir(src);
    if (!tdir) return;
    const entries = await src.listDir(tdir);
    await Promise.all(entries.filter((e) => e.kind === 'dir').map(async (e) => {
      if (itemNameFile(await src.listDir(`${tdir}/${e.name}`))) langs.add(e.name.toUpperCase());
    }));
  }));
  return [...langs].sort((a, b) => (a === 'EN' ? -1 : b === 'EN' ? 1 : 0) || languageLabel(a).localeCompare(languageLabel(b)));
}

export async function loadItemNames(index, lang) {
  const sources = (index && index.sources) || [];
  const want = (lang || 'EN').toUpperCase();
  const byMod = new Map();
  await Promise.all(sources.map(async (src) => {
    const tdir = await translateDir(src);
    if (!tdir) return;
    const en = await readLangDict(src, tdir, 'EN');
    let dict;
    if (want === 'EN') dict = en;
    else {
      const langDict = await readLangDict(src, tdir, want);
      if (langDict && en) { dict = new Map(en); for (const [k, v] of langDict) dict.set(k, v); }
      else dict = langDict || en;
    }
    if (!dict || !dict.size) return;
    const modKey = src.isMod ? (src.modName || src.id) : null;
    const existing = byMod.get(modKey);
    if (existing) for (const [k, v] of dict) { if (!existing.has(k)) existing.set(k, v); }
    else byMod.set(modKey, dict);
  }));
  const vanilla = byMod.get(null) || new Map();
  const itemByModel = buildModelItemMap(index && index.scriptFiles);
  const total = [...byMod.values()].reduce((n, d) => n + d.size, 0);
  return {
    lang: want,
    size: total,
    get(name, modName) {
      if (!name) return null;
      const mod = modName != null ? byMod.get(modName) : null;
      const look = (n) => { const kk = n.toLowerCase(); return (mod && mod.get(kk)) || vanilla.get(kk) || null; };
      const cands = [];
      const add = (n) => { if (n && !cands.includes(n)) cands.push(n); };
      add(name);
      const item = itemByModel.get(name.toLowerCase());
      if (item) add(item);
      add(stripStateSuffix(name));
      if (item) add(stripStateSuffix(item));
      if (/^bag_/i.test(name)) { const b = name.replace(/^Bag_/i, ''); add(b); add(stripStateSuffix(b)); }
      for (const c of cands) { const hit = look(c); if (hit) return hit; }
      return null;
    },
  };
}
