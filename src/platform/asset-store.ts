import { idbCache } from './idb';
import { SOURCES_DIR } from '@core/model/persist';
import type { AssetRecord, WeaponPackProject } from '@core/model/project';
import type { OutputSink } from '@core/io/sink';
import { converter } from '../render/converter';

const bytesBySha = new Map<string, Uint8Array>();
const glbBySha = new Map<string, Uint8Array>();

let source: OutputSink | null = null;

export function bindProjectSource(sink: OutputSink | null): void {
  source = sink;
  announce();
}

let externalSource: ((rec: AssetRecord) => Promise<Uint8Array | null>) | null = null;

export function bindExternalSource(read: ((rec: AssetRecord) => Promise<Uint8Array | null>) | null): void {
  externalSource = read;
  announce();
}

let gameLookup: ((kind: 'mesh' | 'texture', path: string) => Promise<boolean>) | null = null;

export function bindGameLookup(fn: typeof gameLookup): void {
  gameLookup = fn;
}

export async function inGame(kind: 'mesh' | 'texture', path: string): Promise<boolean> {
  return gameLookup ? gameLookup(kind, path).catch(() => false) : false;
}

const bytesKey = (rec: AssetRecord): string =>
  (rec.origin === 'external'
    ? `ext:${rec.kind}:${(rec.externalPath ?? rec.id).toLowerCase()}`
    : rec.sha256);

export const meshNamedTexture = (mesh: AssetRecord): AssetRecord | null =>
  (mesh.origin === 'external' && mesh.externalPath
    ? {
        id: `${mesh.id}__tex`,
        kind: 'texture',
        name: mesh.name,
        fileName: `${mesh.name}.png`,
        sha256: '',
        bytes: 0,
        origin: 'external',
        externalPath: mesh.externalPath,
      }
    : null);

export const sourcePath = (rec: AssetRecord): string =>
  `${SOURCES_DIR}/${rec.sha256}.${extOf(rec.fileName)}`;

const extOf = (fileName: string): string => fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase() || 'bin';

export function rememberImported(sha256: string, bytes: Uint8Array, glb?: Uint8Array): void {
  bytesBySha.set(sha256, bytes);
  if (glb) glbBySha.set(sha256, glb);
  void idbCache.put(assetKey(sha256), bytes).catch(() => undefined);
  announce();
}

const assetKey = (sha256: string) => `asset:${sha256}`;

export const cachedBytes = (sha256: string): Uint8Array | undefined => bytesBySha.get(sha256);
export const cachedGlb = (sha256: string): Uint8Array | undefined => glbBySha.get(sha256);

export async function ensureBytes(rec: AssetRecord): Promise<Uint8Array | null> {
  const key = bytesKey(rec);
  const hit = bytesBySha.get(key);
  if (hit) return hit;

  if (rec.origin === 'external') {
    if (!externalSource || !rec.externalPath) return null;
    const bytes = await externalSource(rec).catch(() => null);
    if (bytes) bytesBySha.set(key, bytes);
    return bytes;
  }

  if (source) {
    const bytes = await source.readFile(sourcePath(rec)).catch(() => null);
    if (bytes) { bytesBySha.set(rec.sha256, bytes); return bytes; }
  }

  const cached = await idbCache.get(assetKey(rec.sha256)).catch(() => null);
  if (cached instanceof Uint8Array) { bytesBySha.set(rec.sha256, cached); return cached; }
  if (cached instanceof ArrayBuffer) {
    const u8 = new Uint8Array(cached);
    bytesBySha.set(rec.sha256, u8);
    return u8;
  }
  return null;
}

export function sniffMeshExt(bytes: Uint8Array): string | null {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 24));
  if (head.startsWith('glTF')) return 'glb';
  if (head.startsWith('xof ')) return 'x';
  if (head.startsWith('Kaydara FBX') || head.startsWith('; FBX')) return 'fbx';
  return null;
}

export async function ensureGlb(rec: AssetRecord): Promise<Uint8Array | null> {
  if (rec.kind !== 'mesh') return null;
  const key = bytesKey(rec);
  const hit = glbBySha.get(key);
  if (hit) return hit;

  const bytes = await ensureBytes(rec);
  if (!bytes) return null;

  const ext = sniffMeshExt(bytes) ?? (extOf(rec.fileName) || 'x');
  try {
    const glb = await converter.convertToGlb(bytes, ext);
    glbBySha.set(key, glb);
    return glb;
  } catch {
    return null;
  }
}

export async function ensureAllAssets(project: WeaponPackProject): Promise<void> {
  for (const rec of Object.values(project.assets.records)) {
    if (rec.origin === 'external') continue;
    await ensureBytes(rec);
  }
}

export const bytesMap = (): Map<string, Uint8Array> => bytesBySha;

export async function saveSources(sink: OutputSink, project: WeaponPackProject): Promise<number> {
  let written = 0;
  for (const rec of Object.values(project.assets.records)) {
    if (rec.origin === 'external') continue;
    const bytes = bytesBySha.get(rec.sha256);
    if (!bytes) continue;
    const path = sourcePath(rec);
    if (await sink.readFile(path).catch(() => null)) continue;
    await sink.writeFile(path, bytes);
    written++;
  }
  return written;
}

const assetListeners = new Set<() => void>();
export function onAssetsChanged(fn: () => void): () => void {
  assetListeners.add(fn);
  return () => { assetListeners.delete(fn); };
}
const announce = () => { for (const fn of [...assetListeners]) fn(); };

const derivedCaches: Array<() => void> = [];
export const registerDerivedCache = (clear: () => void): void => { derivedCaches.push(clear); };

export function resetAssetCache(): void {
  bytesBySha.clear();
  glbBySha.clear();
  for (const clear of derivedCaches) clear();
}
