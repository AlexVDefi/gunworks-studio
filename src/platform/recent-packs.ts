import type { WeaponPackProject } from '@core/model/project';
import { idbCache } from './idb';
import { nativeBridge, nativeDirHandle, nativePathOf } from './native-fs';
import { ensurePermission } from './platform';
import type { ProjectLocation } from './project-io';
import { refLabel, restoreRef, storeRef, type ProjectFileRef, type StoredFileRef } from './project-file-io';

const KEY = 'recent-packs';
const KEEP = 12;

export interface RecentPack {
  label: string;
  id: string;
  name: string;
  modId: string;
  guns: number;
  openedAt: number;
  lastExport?: { label: string; at: number };
  kind?: 'folder' | 'file';
  savedAt?: number;
  handle: FileSystemDirectoryHandle | StoredFileRef | { __nativePath: string; name: string };
}

const gunCount = (p: WeaponPackProject): number =>
  Object.values(p.scripts.items).filter((i) => i.kind === 'weapon').length;

export async function recentPacks(): Promise<RecentPack[]> {
  try {
    const v = (await idbCache.get(KEY)) as RecentPack[] | undefined;
    return Array.isArray(v) ? [...v].sort((a, b) => b.openedAt - a.openedAt) : [];
  } catch { return []; }
}

async function write(list: RecentPack[]): Promise<RecentPack[]> {
  const kept = [...list].sort((a, b) => b.openedAt - a.openedAt).slice(0, KEEP);
  try { await idbCache.put(KEY, kept); } catch {  }
  return kept;
}

export async function rememberPack(loc: ProjectLocation, project: WeaponPackProject, touch = true): Promise<RecentPack[]> {
  const list = await recentPacks();
  if (loc.kind !== 'folder' || !loc.handle) return list;
  const prev = list.find((r) => r.label === loc.label);
  const path = nativePathOf(loc.handle);
  const entry: RecentPack = {
    label: loc.label,
    id: project.id,
    name: project.meta.name,
    modId: project.meta.modId,
    guns: gunCount(project),
    openedAt: touch || !prev ? Date.now() : prev.openedAt,
    lastExport: prev?.lastExport,
    kind: 'folder',
    handle: path ? { __nativePath: path, name: loc.handle.name } : loc.handle,
  };
  return write([entry, ...list.filter((r) => r.label !== loc.label)]);
}

export async function rememberProjectFile(ref: ProjectFileRef, project: WeaponPackProject, savedAt: number | null, touch = true): Promise<RecentPack[]> {
  const list = await recentPacks();
  const stored = storeRef(ref);
  if (!stored) return list;
  const label = refLabel(ref);
  const prev = list.find((r) => r.label === label);
  const entry: RecentPack = {
    label,
    id: project.id,
    name: project.meta.name,
    modId: project.meta.modId,
    guns: gunCount(project),
    openedAt: touch || !prev ? Date.now() : prev.openedAt,
    lastExport: prev?.lastExport,
    kind: 'file',
    savedAt: savedAt ?? prev?.savedAt,
    handle: stored,
  };
  return write([entry, ...list.filter((r) => r.label !== label)]);
}

export const recentFileRef = (rec: RecentPack): Promise<ProjectFileRef> => restoreRef(rec.handle as StoredFileRef);

export async function noteExport(packLabel: string, exportLabel: string): Promise<RecentPack[]> {
  const list = await recentPacks();
  return write(list.map((r) => (r.label === packLabel ? { ...r, lastExport: { label: exportLabel, at: Date.now() } } : r)));
}

export async function forgetPack(label: string): Promise<RecentPack[]> {
  return write((await recentPacks()).filter((r) => r.label !== label));
}

export async function recentHandle(rec: RecentPack): Promise<FileSystemDirectoryHandle> {
  const h = rec.handle as { __nativePath?: string; name: string };
  if (h.__nativePath) {
    await nativeBridge()?.grantRoot?.(h.__nativePath).catch(() => undefined);
    return nativeDirHandle(h.__nativePath, h.name);
  }
  const handle = rec.handle as FileSystemDirectoryHandle;
  if (!(await ensurePermission(handle, 'readwrite'))) {
    throw new Error(`The browser blocked access to ${rec.name}'s folder. Open it again and allow editing.`);
  }
  return handle;
}
