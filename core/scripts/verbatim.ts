export interface VerbatimBlock {
  module: string;
  type: string;
  name: string;
  text: string;
}

const MODELLED = new Set(['item', 'model']);

export function verbatimBlocks(text: string): VerbatimBlock[] {
  const src = text.replace(/\r\n/g, '\n');
  const out: VerbatimBlock[] = [];
  const code = maskComments(src);

  let i = 0;
  while (i < code.length) {
    const mod = /\bmodule\s+([A-Za-z0-9_]+)\s*\{/g;
    mod.lastIndex = i;
    const m = mod.exec(code);
    if (!m) break;
    const bodyStart = m.index + m[0].length;
    const bodyEnd = matchBrace(code, bodyStart - 1);
    if (bodyEnd < 0) break;

    let j = bodyStart;
    while (j < bodyEnd) {
      const head = /([A-Za-z_][A-Za-z0-9_]*)(?:[ \t]+([^{}\n]*?))?\s*\{/g;
      head.lastIndex = j;
      const h = head.exec(code);
      if (!h || h.index >= bodyEnd) break;
      const open = h.index + h[0].length - 1;
      const close = matchBrace(code, open);
      if (close < 0 || close > bodyEnd) break;
      const type = h[1];
      if (!MODELLED.has(type)) {
        const lineStart = src.lastIndexOf('\n', h.index) + 1;
        const lead = /^[ \t]*$/.test(src.slice(lineStart, h.index)) ? lineStart : h.index;
        out.push({ module: m[1], type, name: (h[2] ?? '').trim(), text: src.slice(lead, close + 1) });
      }
      j = close + 1;
    }
    i = bodyEnd + 1;
  }
  return out;
}

function maskComments(s: string): string {
  let out = '';
  let i = 0;
  while (i < s.length) {
    if (s.startsWith('/*', i)) {
      const end = s.indexOf('*/', i + 2);
      const stop = end < 0 ? s.length : end + 2;
      out += s.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
    } else if (s.startsWith('//', i)) {
      const end = s.indexOf('\n', i);
      const stop = end < 0 ? s.length : end;
      out += ' '.repeat(stop - i);
      i = stop;
    } else {
      out += s[i];
      i++;
    }
  }
  return out;
}

function matchBrace(s: string, open: number): number {
  let depth = 0;
  for (let k = open; k < s.length; k++) {
    if (s[k] === '{') depth++;
    else if (s[k] === '}') {
      depth--;
      if (depth === 0) return k;
    }
  }
  return -1;
}
