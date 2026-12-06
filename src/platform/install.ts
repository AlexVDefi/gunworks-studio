import { buildAssetIndex } from '@core/assets/asset-index.js';
import { createResolver } from '@core/assets/path-resolve.js';
import { indexPack } from '@core/assets/pack.js';
import { createFsaAssetSource, type AssetSource } from './fsa-source';
import { discoverWorkshopMods, modSources, type DiscoveredMod } from './mod-discovery';
import { loadDir, pickDirectory, saveDir } from './platform';
import { scanLootContainers } from '@core/world/loot';
import { scanModFamilies, type ModFamily } from '@core/gunworks/mod-families';
import type { LootContainerInfo } from '@core/model/project';

export const KEY_INSTALL = 'pz-install';
export const KEY_MODS = 'pz-mods';

export interface ScanProgress { source: number; total: number; step: string; count: number; name: string }

export interface Workspace {
  index: Awaited<ReturnType<typeof buildAssetIndex>>;
  mods: DiscoveredMod[];
  installName: string | null;
  gameIcons: Set<string>;
  loot: Record<string, LootContainerInfo>;
  families: Record<string, ModFamily>;
}

export function gameLookup(install: FileSystemDirectoryHandle | null) {
  if (!install) return null;
  const resolver = createResolver([installSource(install)]);
  return async (kind: 'mesh' | 'texture', path: string): Promise<boolean> =>
    Boolean(kind === 'mesh' ? await resolver.resolveMesh(path) : await resolver.resolveTexture(path));
}

export function installSource(root: FileSystemDirectoryHandle): AssetSource {
  return createFsaAssetSource(root, { id: 'vanilla', isMod: false });
}

export async function pickInstall(): Promise<FileSystemDirectoryHandle | null> {
  const h = await pickDirectory(KEY_INSTALL, 'read');
  if (h) await saveDir(KEY_INSTALL, h);
  return h;
}

export async function pickModsFolder(): Promise<FileSystemDirectoryHandle | null> {
  const h = await pickDirectory(KEY_MODS, 'read');
  if (h) await saveDir(KEY_MODS, h);
  return h;
}

export const rememberedInstall = () => loadDir(KEY_INSTALL);
export const rememberedMods = () => loadDir(KEY_MODS);

export async function buildWorkspace(
  install: FileSystemDirectoryHandle | null,
  modsRoot: FileSystemDirectoryHandle | null,
  onProgress: (p: ScanProgress) => void,
): Promise<Workspace> {
  const mods = modsRoot ? await discoverWorkshopMods(modsRoot) : [];
  const sources: AssetSource[] = [...modSources(mods)];
  if (install) sources.push(installSource(install));
  const index = await buildAssetIndex(sources, {
    onProgress: onProgress as (p: unknown) => void,
    skipClothing: true,
    skipHair: true,
  });
  const gameIcons = install ? await gameIconNames(installSource(install)) : new Set<string>();
  const loot = await scanLootContainers(sources);
  const families = await scanModFamilies(sources);
  return { index, mods, installName: install?.name ?? null, gameIcons, loot, families };
}

async function gameIconNames(src: AssetSource): Promise<Set<string>> {
  const out = new Set<string>();
  const add = (name: string) => { if (/^item_/i.test(name)) out.add(name.slice(5).replace(/\.png$/i, '').toLowerCase()); };
  for (const e of await src.listDir('media/textures').catch(() => [])) if (e.kind === 'file') add(e.name);
  for (const e of await src.listDir('media/texturepacks').catch(() => [])) {
    if (e.kind !== 'file' || !/^ui.*\.pack$/i.test(e.name) || !src.readRange) continue;
    const rel = `media/texturepacks/${e.name}`;
    try {
      const st = await src.stat(rel);
      if (!st) continue;
      const idx = await indexPack((o: number, l: number) => src.readRange!(rel, o, l), st.size);
      for (const page of idx.pages) for (const entry of page.entries) add(entry.name);
    } catch {  }
  }
  return out;
}

export async function gripSources(
  install: FileSystemDirectoryHandle | null,
  modsRoot: FileSystemDirectoryHandle | null,
): Promise<AssetSource[]> {
  const out: AssetSource[] = [];
  if (install) out.push(installSource(install));
  if (modsRoot) out.push(...modSources(await discoverWorkshopMods(modsRoot)));
  return out;
}

export function externalAssetReader(ws: Workspace | null) {
  const resolver = ws?.index?.resolver as {
    resolveMesh(ref: string): Promise<{ src: { readBytes(p: string): Promise<Uint8Array> }; realPath: string; unsupported?: boolean } | null>;
    resolveTexture(ref: string): Promise<{ src: { readBytes(p: string): Promise<Uint8Array> }; realPath: string } | null>;
  } | undefined;
  if (!resolver) return null;

  return async (rec: { kind: string; externalPath?: string }): Promise<Uint8Array | null> => {
    if (!rec.externalPath) return null;
    const hit = rec.kind === 'mesh'
      ? await resolver.resolveMesh(rec.externalPath)
      : await resolver.resolveTexture(rec.externalPath);
    if (!hit || (rec.kind === 'mesh' && (hit as { unsupported?: boolean }).unsupported)) return null;
    return hit.src.readBytes(hit.realPath).catch(() => null);
  };
}

export function stockClipReader(root: FileSystemDirectoryHandle | null) {
  return async (animSetName: string): Promise<string | null> => {
    if (!root) return null;
    try {
      const src = installSource(root);
      const bytes = await src.readBytes(`media/anims_X/Bob/${animSetName}.x`);
      return new TextDecoder('latin1').decode(bytes);
    } catch {
      return null;
    }
  };
}
