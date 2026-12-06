import type { ItemKind, LuaSpawn, LuaSpawnReading } from '../model/project';

const LOOT_TABLES = /\b(ProceduralDistributions|VehicleDistributions|SuburbsDistributions|BagsAndContainers|AttachedWeaponDefinitions|Distribution\s*\.\s*Insert)\b/;
const FULL_TYPE = /^[A-Za-z_]\w*\.\w+$/;
const QUOTED = /"((?:\\.|[^"\\\n])*)"|'((?:\\.|[^'\\\n])*)'/g;
const KEYED_TABLE = /\[\s*(["'])([A-Za-z_]\w*\.\w+)\1\s*\]\s*=\s*\{/g;
const UNDERBARREL = /\bUnderbarrel\s*\.\s*Register\s*\(\s*\{([^}]*)\}/g;
const field = (body: string, key: string): string | undefined => new RegExp(`\\b${key}\\s*=\\s*["']([^"']+)["']`).exec(body)?.[1];

function stripComments(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === '-' && src[i + 1] === '-') {
      const long = /^--\[(=*)\[/.exec(src.slice(i, i + 12));
      const end = long ? src.indexOf(`]${long[1]}]`, i) : src.indexOf('\n', i);
      const stop = end < 0 ? src.length : long ? end + long[1].length + 2 : end;
      out += src.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function fullTypesIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(QUOTED)) {
    const s = m[1] ?? m[2] ?? '';
    if (FULL_TYPE.test(s)) out.add(s);
  }
  return [...out];
}

function closeOf(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      i = j;
    } else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i + 1;
  }
  return src.length;
}

export function scanLuaSpawns(src: string): LuaSpawnReading {
  const text = stripComments(src);
  const placed = LOOT_TABLES.test(text) ? fullTypesIn(text) : [];
  const turnsInto: LuaSpawnReading['turnsInto'] = [];
  for (const m of text.matchAll(KEYED_TABLE)) {
    const open = m.index! + m[0].length - 1;
    const items = fullTypesIn(text.slice(open, closeOf(text, open))).filter((i) => i !== m[2]);
    if (items.length) turnsInto.push({ from: m[2], items });
  }
  const swapsIn: LuaSpawnReading['swapsIn'] = [];
  for (const m of text.matchAll(UNDERBARREL)) {
    const from = field(m[1], 'attachment'), item = field(m[1], 'weapon');
    if (from && item) swapsIn.push({ from, item });
  }
  return { placed, turnsInto, swapsIn };
}

export function resolveLuaSpawns(
  readings: Array<{ path: string; reading: LuaSpawnReading }>,
  kindOf: (fullType: string) => ItemKind | undefined,
): Record<string, LuaSpawn> {
  const isOwnItem = (t: string) => kindOf(t) !== undefined;
  const out: Record<string, LuaSpawn> = {};
  const into = new Map<string, { items: Set<string>; file: string }>();
  for (const { path, reading } of readings) {
    for (const item of reading.placed) out[item] ??= { via: 'loot', file: path };
    for (const s of reading.swapsIn ?? []) out[s.item] ??= { via: 'underbarrel', from: s.from, file: path };
    for (const t of reading.turnsInto) {
      if (isOwnItem(t.from) && kindOf(t.from) !== 'spawner') continue;
      const e = into.get(t.from) ?? { items: new Set<string>(), file: path };
      for (const i of t.items) e.items.add(i);
      into.set(t.from, e);
    }
  }
  const queue = [...into.keys()].filter((k) => out[k] || !isOwnItem(k));
  const seen = new Set<string>();
  while (queue.length) {
    const from = queue.shift()!;
    if (seen.has(from)) continue;
    seen.add(from);
    const e = into.get(from);
    if (!e) continue;
    const via = isOwnItem(from) ? 'spawner' : 'replaces';
    for (const item of e.items) {
      out[item] ??= { via, from, file: e.file };
      if (into.has(item)) queue.push(item);
    }
  }
  for (const k of Object.keys(out)) if (!isOwnItem(k)) delete out[k];
  return out;
}
