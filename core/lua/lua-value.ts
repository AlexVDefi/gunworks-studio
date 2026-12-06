export type LuaValue =
  | string | number | boolean | null | undefined
  | LuaValue[]
  | { [k: string]: LuaValue }
  | LuaRaw;

export class LuaRaw {
  constructor(public readonly src: string) {}
}
export const raw = (src: string): LuaRaw => new LuaRaw(src);

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

const KEYWORDS = new Set([
  'and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'goto', 'if', 'in',
  'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while',
]);

export const isBareKey = (k: string): boolean => IDENTIFIER.test(k) && !KEYWORDS.has(k);

export function luaString(s: string): string {
  const body = s
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
  return `"${body}"`;
}

export function luaNumber(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`Cannot write ${n} as a Lua number`);
  if (Number.isInteger(n)) return String(n);
  const fixed = n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
  return fixed === '-0' ? '0' : fixed;
}

export interface LuaWriteOptions {
  indent?: number;
  depth?: number;
  keyOrder?: readonly string[];
}

export function luaValue(v: LuaValue, opts: LuaWriteOptions = {}): string {
  return write(v, opts.indent ?? 4, opts.depth ?? 0, opts.keyOrder ?? []);
}

function write(v: LuaValue, indent: number, depth: number, keyOrder: readonly string[]): string {
  if (v instanceof LuaRaw) return v.src;
  if (v === null || v === undefined) return 'nil';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return luaNumber(v);
  if (typeof v === 'string') return luaString(v);
  if (Array.isArray(v)) return writeArray(v, indent, depth, keyOrder);
  return writeTable(v as Record<string, LuaValue>, indent, depth, keyOrder);
}

const pad = (indent: number, depth: number) => ' '.repeat(indent * depth);

function writeArray(items: LuaValue[], indent: number, depth: number, keyOrder: readonly string[]): string {
  const live = items.filter((i) => i !== undefined);
  if (!live.length) return '{}';

  const scalars = live.every((i) => i === null || typeof i !== 'object' || i instanceof LuaRaw);
  const parts = live.map((i) => write(i, indent, depth + 1, keyOrder));
  if (scalars && parts.reduce((n, p) => n + p.length + 2, 2) <= 76) return `{ ${parts.join(', ')} }`;

  const inner = pad(indent, depth + 1);
  return `{\n${parts.map((p) => `${inner}${p},`).join('\n')}\n${pad(indent, depth)}}`;
}

function writeTable(obj: Record<string, LuaValue>, indent: number, depth: number, keyOrder: readonly string[]): string {
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined);
  if (!keys.length) return '{}';

  const rank = (k: string) => {
    const i = keyOrder.indexOf(k);
    return i < 0 ? keyOrder.length : i;
  };
  keys.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));

  const inner = pad(indent, depth + 1);
  const lines = keys.map((k) => {
    const key = isBareKey(k) ? k : `[${luaString(k)}]`;
    return `${inner}${key} = ${write(obj[k], indent, depth + 1, keyOrder)},`;
  });
  return `{\n${lines.join('\n')}\n${pad(indent, depth)}}`;
}

export function luaCall(fn: string, args: LuaValue[], opts: LuaWriteOptions = {}): string {
  const depth = opts.depth ?? 0;
  const rendered = args.map((a) => luaValue(a, { ...opts, depth }));
  return `${fn}(${rendered.join(', ')})`;
}

export const luaLocal = (name: string, v: LuaValue, opts: LuaWriteOptions = {}): string =>
  `local ${name} = ${luaValue(v, opts)}`;

export const luaComment = (text: string): string =>
  text.split('\n').map((l) => (l ? `-- ${l}` : '--')).join('\n');
