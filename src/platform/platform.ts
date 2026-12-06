import { idbHandles } from './idb';
import { nativeBridge, nativeDirHandle, nativePathOf } from './native-fs';

export const isDesktop = (): boolean => nativeBridge() != null;

export const fileAccessSupported = (): boolean =>
  isDesktop() || (typeof window !== 'undefined' && typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function');

export const directWriteSupported = (): boolean => isDesktop() || fileAccessSupported();

export type PickMode = 'read' | 'readwrite';

let picking = false;
export async function pickDirectory(id: string, mode: PickMode = 'read'): Promise<FileSystemDirectoryHandle | null> {
  if (picking) return null;
  picking = true;
  try {
    const b = nativeBridge();
    if (b) { const path = await b.pickDirectory(id); return path ? nativeDirHandle(path) : null; }
    try { return await window.showDirectoryPicker({ id, mode }); }
    catch (e) { if ((e as Error).name === 'AbortError') return null; throw e; }
  } finally { picking = false; }
}

type PermissionCapableHandle = FileSystemDirectoryHandle & {
  queryPermission?(d: { mode: PickMode }): Promise<PermissionState>;
  requestPermission?(d: { mode: PickMode }): Promise<PermissionState>;
};

export async function hasReadPermission(h: FileSystemDirectoryHandle): Promise<boolean> {
  const handle = h as PermissionCapableHandle;
  if (!handle.queryPermission) return true;
  return (await handle.queryPermission({ mode: 'read' })) === 'granted';
}

export async function ensurePermission(h: FileSystemDirectoryHandle, mode: PickMode = 'read'): Promise<boolean> {
  const handle = h as PermissionCapableHandle;
  if (!handle.queryPermission) return true;
  if ((await handle.queryPermission({ mode })) === 'granted') return true;
  if (!handle.requestPermission) return false;
  return (await handle.requestPermission({ mode })) === 'granted';
}

export async function saveDir(key: string, h: FileSystemDirectoryHandle): Promise<void> {
  const p = nativePathOf(h);
  await idbHandles.save(key, (p ? { __nativePath: p, name: h.name } : h) as FileSystemDirectoryHandle);
}
export async function loadDir(key: string): Promise<FileSystemDirectoryHandle | undefined> {
  const v = (await idbHandles.load(key)) as (FileSystemDirectoryHandle & { __nativePath?: string }) | undefined;
  if (!v) return undefined;
  if (!v.__nativePath) return v;
  await nativeBridge()?.grantRoot?.(v.__nativePath).catch(() => undefined);
  return nativeDirHandle(v.__nativePath, v.name);
}
