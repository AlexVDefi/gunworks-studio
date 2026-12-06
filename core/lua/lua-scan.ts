export type LuaValue = string | number | boolean | null | LuaValue[] | { [k: string]: LuaValue };

export interface ScanPos { index: number; line: number }

class Reader {
  constructor(readonly src: string, public i = 0) {}

  get eof(): boolean { return this.i >= this.src.length; }

  skip(): void {
    for (;;) {
      while (this.i < this.src.length && this.src.charCodeAt(this.i) <= 32) this.i++;
      if (this.src.startsWith('--', this.i)) {
        const long = /^--\[(=*)\[/.exec(this.src.slice(this.i, this.i + 16));
        if (long) {
          const close = `]${long[1]}]`;
          const end = this.src.indexOf(close, this.i);
          this.i = end < 0 ? this.src.length : end + close.length;
        } else {
          const nl = this.src.indexOf('\n', this.i);
          this.i = nl < 0 ? this.src.length : nl + 1;
        }
        continue;
      }
      return;
    }
  }

  peek(): string { return this.src[this.i] ?? ''; }
  starts(s: string): boolean { return this.src.startsWith(s, this.i); }
}

class Unreadable extends Error {}

function readString(r: Reader): string {
  const q = r.src[r.i];
  if (q === '[') {
    const m = /^\[(=*)\[/.exec(r.src.slice(r.i));
    if (!m) throw new Unreadable('not a long string');
    const close = `]${m[1]}]`;
    const start = r.i + m[0].length;
    const end = r.src.indexOf(close, start);
    if (end < 0) throw new Unreadable('unterminated long string');
    r.i = end + close.length;
    return r.src.slice(start, end);
  }
  if (q !== '"' && q !== "'") throw new Unreadable('not a string');
  r.i++;
  let out = '';
  while (r.i < r.src.length) {
    const c = r.src[r.i];
    if (c === '\\') {
      const n = r.src[r.i + 1];
      out += n === 'n' ? '\n' : n === 't' ? '\t' : n === 'r' ? '\r' : n;
      r.i += 2;
      continue;
    }
    if (c === q) { r.i++; return out; }
    out += c;
    r.i++;
  }
  throw new Unreadable('unterminated string');
}

const NUMBER = /^-?(0[xX][0-9a-fA-F]+|\d*\.?\d+([eE][-+]?\d+)?)/;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*/;

export function readValue(r: Reader): LuaValue {
  r.skip();
  const c = r.peek();
  if (c === '"' || c === "'" || (c === '[' && /^\[=*\[/.test(r.src.slice(r.i)))) {
    let s = readString(r);
    for (;;) {
      const save = r.i;
      r.skip();
      if (!r.starts('..')) { r.i = save; break; }
      r.i += 2;
      r.skip();
      const n = r.peek();
      if (n !== '"' && n !== "'") { r.i = save; break; }
      s += readString(r);
    }
    return s;
  }
  if (c === '{') return readTable(r);
  if (r.starts('true')) { r.i += 4; return true; }
  if (r.starts('false')) { r.i += 5; return false; }
  if (r.starts('nil')) { r.i += 3; return null; }

  const num = NUMBER.exec(r.src.slice(r.i));
  if (num && (/[-\d.]/.test(c))) {
    r.i += num[0].length;
    return num[0].startsWith('0x') || num[0].startsWith('0X') ? parseInt(num[0], 16) : parseFloat(num[0]);
  }

  const id = IDENT.exec(r.src.slice(r.i));
  if (id) {
    let name = id[0];
    r.i += id[0].length;
    for (;;) {
      if (r.peek() === '.' || r.peek() === ':') {
        const next = IDENT.exec(r.src.slice(r.i + 1));
        if (!next) break;
        name += r.src[r.i] + next[0];
        r.i += 1 + next[0].length;
        continue;
      }
      break;
    }
    if (r.peek() === '(') throw new Unreadable(`call expression: ${name}`);
    return { __ref: name } as LuaValue;
  }
  throw new Unreadable(`unexpected "${c}"`);
}

function readTable(r: Reader): LuaValue {
  if (r.peek() !== '{') throw new Unreadable('not a table');
  r.i++;
  const map: Record<string, LuaValue> = {};
  const arr: LuaValue[] = [];
  let hasKeys = false;

  for (;;) {
    r.skip();
    if (r.eof) throw new Unreadable('unterminated table');
    if (r.peek() === '}') { r.i++; break; }
    if (r.peek() === ',' || r.peek() === ';') { r.i++; continue; }

    if (r.peek() === '[' && !/^\[=*\[/.test(r.src.slice(r.i))) {
      r.i++;
      const key = readValue(r);
      r.skip();
      if (r.peek() !== ']') throw new Unreadable('malformed [key]');
      r.i++;
      r.skip();
      if (r.peek() !== '=') throw new Unreadable('[key] without a value');
      r.i++;
      map[String(key)] = readValue(r);
      hasKeys = true;
      continue;
    }

    const save = r.i;
    const id = IDENT.exec(r.src.slice(r.i));
    if (id) {
      r.i += id[0].length;
      r.skip();
      if (r.peek() === '=' && r.src[r.i + 1] !== '=') {
        r.i++;
        map[id[0]] = readValue(r);
        hasKeys = true;
        continue;
      }
      r.i = save;
    }
    arr.push(readValue(r));
  }

  if (hasKeys && arr.length) { map.__array = arr; return map; }
  return hasKeys ? map : arr;
}

export function parseLuaValue(src: string): LuaValue | null {
  try {
    const r = new Reader(src);
    const v = readValue(r);
    return v;
  } catch {
    return null;
  }
}

export type Confidence = 'literal' | 'alias' | 'unparsed';

export interface LuaCall {
  receiver: string;
  fn: string;
  args: LuaValue[] | null;
  confidence: Confidence;
  range: [number, number];
  line: number;
}

const CALL = /([A-Za-z_][A-Za-z0-9_]*)\s*[.:]\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;

export function scanCalls(src: string, receivers: Set<string>): LuaCall[] {
  const aliases = collectAliases(src);
  const out: LuaCall[] = [];
  CALL.lastIndex = 0;
  let m: RegExpExecArray | null;

  while ((m = CALL.exec(src))) {
    const [, receiver, fn] = m;
    if (!receivers.has(receiver)) continue;
    if (precededByFunctionKeyword(src, m.index)) continue;
    const open = m.index + m[0].length - 1;
    const close = matchParen(src, open);
    if (close < 0) continue;

    const inner = src.slice(open + 1, close);
    const line = src.slice(0, m.index).split('\n').length;
    let args: LuaValue[] | null = null;
    let confidence: Confidence = 'unparsed';

    try {
      args = readArgs(inner);
      confidence = 'literal';
    } catch {
      const resolved = resolveAliasArgs(inner, aliases);
      if (resolved) { args = resolved; confidence = 'alias'; }
    }

    out.push({ receiver, fn, args, confidence, range: [m.index, close + 1], line });
    CALL.lastIndex = close + 1;
  }
  return out;
}

function precededByFunctionKeyword(src: string, at: number): boolean {
  let i = at - 1;
  while (i >= 0 && /\s/.test(src[i])) i--;
  return i >= 7 && src.slice(i - 7, i + 1) === 'function' && (i - 8 < 0 || !/[A-Za-z0-9_]/.test(src[i - 8]));
}

function readArgs(inner: string): LuaValue[] {
  const r = new Reader(inner);
  const args: LuaValue[] = [];
  for (;;) {
    r.skip();
    if (r.eof) break;
    if (r.peek() === ',') { r.i++; continue; }
    args.push(readValue(r));
  }
  if (args.some((a) => a && typeof a === 'object' && '__ref' in (a as object))) {
    throw new Unreadable('argument is a variable');
  }
  return args;
}

function collectAliases(src: string): Map<string, LuaValue> {
  const out = new Map<string, LuaValue>();

  const tables = /\blocal\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = tables.exec(src))) {
    const open = m.index + m[0].length - 1;
    const close = matchBrace(src, open);
    if (close < 0) continue;
    const v = parseLuaValue(src.slice(open, close + 1));
    if (v !== null) out.set(m[1], v);
  }

  const scalars = /\blocal\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|-?\d+(?:\.\d+)?|true|false)\s*(?:$|[\r\n;])/gm;
  while ((m = scalars.exec(src))) {
    if (out.has(m[1])) continue;
    const v = parseLuaValue(m[2]);
    if (v !== null) out.set(m[1], v);
  }
  return out;
}

function resolveAliasArgs(inner: string, aliases: Map<string, LuaValue>): LuaValue[] | null {
  const parts = splitTopLevel(inner);
  const out: LuaValue[] = [];
  for (const p of parts) {
    const t = p.trim();
    if (!t) continue;
    const alias = aliases.get(t);
    if (alias !== undefined) { out.push(alias); continue; }
    const lit = parseLuaValue(t);
    if (lit === null || (lit && typeof lit === 'object' && '__ref' in (lit as object))) return null;
    out.push(lit);
  }
  return out.length ? out : null;
}

export function splitTopLevel(s: string): string[] {
  const out: string[] = [];
  let depth = 0, start = 0, quote = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '{' || c === '(' || c === '[') depth++;
    else if (c === '}' || c === ')' || c === ']') depth--;
    else if (c === ',' && depth === 0) { out.push(s.slice(start, i)); start = i + 1; }
  }
  out.push(s.slice(start));
  return out;
}

const matchPairs = (src: string, open: number, o: string, c: string): number => {
  let depth = 0, quote = '';
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '-' && src[i + 1] === '-') { const nl = src.indexOf('\n', i); if (nl < 0) return -1; i = nl; continue; }
    if (ch === o) depth++;
    else if (ch === c) { depth--; if (depth === 0) return i; }
  }
  return -1;
};
const matchParen = (src: string, open: number) => matchPairs(src, open, '(', ')');
const matchBrace = (src: string, open: number) => matchPairs(src, open, '{', '}');

export const GUNWORKS_RECEIVERS = new Set([
  'Gunworks', 'ReloadAnim', 'GripAnim', 'Animations', 'Ammo', 'StatsFactory', 'RateOfFire',
  'Railing', 'CustomStatsAttachments', 'UniversalAttachment', 'DynamicAttachment',
  'UpgradeExclusives', 'RequiredAttachment', 'PreventRemoval', 'FoldingBipod', 'FoldingStock',
  'Bayonet', 'Underbarrel', 'Magazine', 'SpeedLoader', 'OrdnanceFactory', 'WeaponDistribution',
]);
