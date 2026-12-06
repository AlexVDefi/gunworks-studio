import { cloneElement, parseXml, type XmlElement } from './xml';

export type NodeReader = (relPath: string) => Promise<string | null>;

export class FlattenError extends Error {}

export const isTextOnly = (el: XmlElement): boolean =>
  el.children.length === 0 && el.text !== null && el.text.trim() !== '';

interface Entry { tag: string; key: string; el: XmlElement }

function entries(el: XmlElement): Entry[] {
  const counter = new Map<string, number>();
  const out: Entry[] = [];
  for (const c of el.children) {
    const idx = counter.get(c.tag) ?? 0;
    counter.set(c.tag, idx + 1);
    const xname = c.attrs.x_name?.trim();
    out.push({ tag: c.tag, key: xname || `node_${idx}`, el: cloneElement(c) });
  }
  return out;
}

export function resolveOver(child: XmlElement, parent: XmlElement): XmlElement {
  if (isTextOnly(child)) return cloneElement(child);

  const ordered = entries(parent);
  const index = new Map<string, Entry>();
  for (const e of ordered) index.set(`${e.tag}${e.key}`, e);

  for (const ce of entries(child)) {
    const k = `${ce.tag}${ce.key}`;
    const pe = index.get(k);
    if (!pe) {
      ordered.push(ce);
      index.set(k, ce);
    } else {
      pe.el = resolveOver(ce.el, pe.el);
    }
  }

  return {
    tag: child.tag,
    attrs: { ...parent.attrs, ...child.attrs },
    children: ordered.map((e) => e.el),
    text: null,
  };
}

const dirOf = (p: string): string => {
  const i = p.replace(/\\/g, '/').lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i);
};
const join = (dir: string, name: string): string => (dir ? `${dir}/${name}` : name);

export async function flattenNode(relPath: string, read: NodeReader): Promise<XmlElement> {
  const seen = new Set<string>();

  async function step(path: string): Promise<XmlElement> {
    const key = path.toLowerCase();
    if (seen.has(key)) throw new FlattenError(`x_extends loops back to ${path}`);
    seen.add(key);

    const src = await read(path);
    if (src === null) throw new FlattenError(`AnimSet node file not found: ${path}`);
    const root = parseXml(src);

    const ext = root.attrs.x_extends?.trim();
    let merged: XmlElement;
    if (ext) {
      const basePath = join(dirOf(path), ext);
      merged = resolveOver(root, await step(basePath));
    } else {
      merged = cloneElement(root);
    }
    delete merged.attrs.x_extends;
    delete merged.attrs.x_include;
    return merged;
  }

  return step(relPath);
}

export async function flattenSource(relPath: string, src: string, read: NodeReader): Promise<XmlElement> {
  return flattenNode(relPath, async (p) => (p === relPath ? src : read(p)));
}
