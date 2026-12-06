import type { AssetSource } from './fsa-source';

type FileEntry =
  | { kind: 'text'; text: string }
  | { kind: 'bin'; hash: string; ext: string; size: number };

export interface HostedManifest {
  schema: number;
  version: string;
  assetBase: string;
  meshopt?: boolean;
  kind?: 'vanilla' | 'mod';
  mod?: { id: string; name: string; requires?: string[] };
  counts?: Record<string, number>;
  files: Record<string, FileEntry>;
}

const norm = (rel: string) => rel.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');

export function createHostedAssetSource(
  manifest: HostedManifest,
  baseUrl: string,
  opts: { id?: string } = {},
): AssetSource {
  const dirs = new Map<string, Map<string, { name: string; kind: 'file' | 'dir' }>>();
  const files = new Map<string, FileEntry>();
  const ensure = (lowerDir: string) => { let m = dirs.get(lowerDir); if (!m) { m = new Map(); dirs.set(lowerDir, m); } return m; };
  ensure('');
  for (const [key, entry] of Object.entries(manifest.files)) {
    files.set(key.toLowerCase(), entry);
    const parts = norm(key).split('/');
    let cur = '';
    for (let i = 0; i < parts.length; i++) {
      const isFile = i === parts.length - 1;
      ensure(cur.toLowerCase()).set(parts[i].toLowerCase(), { name: parts[i], kind: isFile ? 'file' : 'dir' });
      cur = cur ? `${cur}/${parts[i]}` : parts[i];
      if (!isFile) ensure(cur.toLowerCase());
    }
  }

  const base = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/';
  const assetUrl = (e: Extract<FileEntry, { kind: 'bin' }>) => `${base}${manifest.assetBase}${e.hash}.${e.ext}`;

  return {
    id: opts.id || `hosted:${manifest.version}`,
    isMod: manifest.kind === 'mod',
    modName: manifest.mod?.name,
    modId: manifest.mod?.id,
    infoId: manifest.mod?.id,
    requires: manifest.mod?.requires,
    async listDir(relDir) {
      const m = dirs.get(norm(relDir).toLowerCase());
      return m ? [...m.values()] : [];
    },
    async readText(relPath) {
      const e = files.get(norm(relPath).toLowerCase());
      if (!e) throw new Error(`not found: ${relPath}`);
      if (e.kind === 'text') return e.text;
      const res = await fetch(assetUrl(e));
      if (!res.ok) throw new Error(`fetch ${res.status}: ${relPath}`);
      return res.text();
    },
    async readBytes(relPath) {
      const e = files.get(norm(relPath).toLowerCase());
      if (!e) throw new Error(`not found: ${relPath}`);
      if (e.kind === 'text') return new TextEncoder().encode(e.text);
      const res = await fetch(assetUrl(e));
      if (!res.ok) throw new Error(`fetch ${res.status}: ${relPath}`);
      return new Uint8Array(await res.arrayBuffer());
    },
    async stat(relPath) {
      const e = files.get(norm(relPath).toLowerCase());
      if (!e) return null;
      const size = e.kind === 'text' ? new TextEncoder().encode(e.text).length : e.size;
      return { size, mtimeMs: 0 };
    },
  };
}

export async function loadHostedSource(baseUrl: string, opts: { id?: string } = {}): Promise<{ source: AssetSource; manifest: HostedManifest }> {
  const base = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/';
  const res = await fetch(`${base}manifest.json`);
  if (!res.ok) throw new Error(`manifest fetch failed (${res.status}) at ${base}manifest.json`);
  const manifest = (await res.json()) as HostedManifest;
  return { source: createHostedAssetSource(manifest, base, opts), manifest };
}
