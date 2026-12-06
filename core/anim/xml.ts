export interface XmlElement {
  tag: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  text: string | null;
}

export class XmlParseError extends Error {}

const NAME = /[A-Za-z_:][-A-Za-z0-9_:.]*/y;

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
};

export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x?[0-9A-Fa-f]+|[A-Za-z]+);/g, (m, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[body] ?? m;
  });
}

export const escapeText = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const escapeAttr = (s: string): string =>
  escapeText(s).replace(/"/g, '&quot;');

export function parseXml(src: string): XmlElement {
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);
  let i = 0;
  const n = src.length;

  const fail = (msg: string): never => {
    const line = src.slice(0, i).split('\n').length;
    throw new XmlParseError(`${msg} (line ${line})`);
  };
  const skipWs = () => { while (i < n && src.charCodeAt(i) <= 32) i++; };

  const skipProlog = () => {
    for (;;) {
      skipWs();
      if (src.startsWith('<?', i)) {
        const end = src.indexOf('?>', i);
        if (end < 0) fail('unterminated processing instruction');
        i = end + 2;
      } else if (src.startsWith('<!--', i)) {
        const end = src.indexOf('-->', i);
        if (end < 0) fail('unterminated comment');
        i = end + 3;
      } else if (src.startsWith('<!', i)) {
        const end = src.indexOf('>', i);
        if (end < 0) fail('unterminated declaration');
        i = end + 1;
      } else return;
    }
  };

  const readName = (): string => {
    NAME.lastIndex = i;
    const m = NAME.exec(src);
    if (!m) fail('expected an element or attribute name');
    i = NAME.lastIndex;
    return m![0];
  };

  function readElement(): XmlElement {
    if (src[i] !== '<') fail('expected "<"');
    i++;
    const tag = readName();
    const attrs: Record<string, string> = {};

    for (;;) {
      skipWs();
      if (src.startsWith('/>', i)) { i += 2; return { tag, attrs, children: [], text: null }; }
      if (src[i] === '>') { i++; break; }
      const name = readName();
      skipWs();
      if (src[i] !== '=') fail(`attribute "${name}" has no value`);
      i++;
      skipWs();
      const q = src[i];
      if (q !== '"' && q !== "'") fail(`attribute "${name}" value is not quoted`);
      i++;
      const end = src.indexOf(q, i);
      if (end < 0) fail(`attribute "${name}" value is unterminated`);
      attrs[name] = decodeEntities(src.slice(i, end));
      i = end + 1;
    }

    const children: XmlElement[] = [];
    let text = '';
    for (;;) {
      const lt = src.indexOf('<', i);
      if (lt < 0) fail(`<${tag}> is never closed`);
      text += src.slice(i, lt);
      i = lt;

      if (src.startsWith('</', i)) {
        i += 2;
        const close = readName();
        if (close !== tag) fail(`</${close}> closes <${tag}>`);
        skipWs();
        if (src[i] !== '>') fail(`</${close}> is malformed`);
        i++;
        break;
      }
      if (src.startsWith('<!--', i)) {
        const end = src.indexOf('-->', i);
        if (end < 0) fail('unterminated comment');
        i = end + 3;
        continue;
      }
      if (src.startsWith('<![CDATA[', i)) {
        const end = src.indexOf(']]>', i);
        if (end < 0) fail('unterminated CDATA');
        text += src.slice(i + 9, end);
        i = end + 3;
        continue;
      }
      if (src.startsWith('<?', i) || src.startsWith('<!', i)) { skipProlog(); continue; }
      children.push(readElement());
    }

    const decoded = decodeEntities(text);
    return { tag, attrs, children, text: children.length ? null : (decoded.trim() === '' ? null : decoded.trim()) };
  }

  skipProlog();
  if (i >= n) throw new XmlParseError('the file has no XML in it');
  const root = readElement();
  return root;
}

export function toPrettyXml(root: XmlElement): string {
  const out: string[] = ['<?xml version="1.0" encoding="utf-8"?>'];
  write(root, 0);
  return out.join('\n') + '\n';

  function write(el: XmlElement, depth: number) {
    const pad = '\t'.repeat(depth);
    const attrs = Object.entries(el.attrs).map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join('');
    if (el.children.length === 0) {
      if (el.text === null || el.text === '') out.push(`${pad}<${el.tag}${attrs} />`);
      else out.push(`${pad}<${el.tag}${attrs}>${escapeText(el.text)}</${el.tag}>`);
      return;
    }
    out.push(`${pad}<${el.tag}${attrs}>`);
    for (const c of el.children) write(c, depth + 1);
    out.push(`${pad}</${el.tag}>`);
  }
}

export function cloneElement(el: XmlElement): XmlElement {
  return {
    tag: el.tag,
    attrs: { ...el.attrs },
    children: el.children.map(cloneElement),
    text: el.text,
  };
}

export const child = (el: XmlElement, tag: string): XmlElement | undefined =>
  el.children.find((c) => c.tag === tag);

export const childrenOf = (el: XmlElement, tag: string): XmlElement[] =>
  el.children.filter((c) => c.tag === tag);

export const childText = (el: XmlElement, tag: string): string | null =>
  child(el, tag)?.text ?? null;
