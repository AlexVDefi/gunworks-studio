import { detectLayout } from '@core/emit/layout';
import type { OutputSink } from '@core/io/sink';
import type { ProjectTarget } from '@core/model/gwproject';
import type { PackLayout } from '@core/model/project';
import { createFsaAssetSource } from './fsa-source';
import { idbHandles } from './idb';
import { nativeBridge, nativeDirHandle, nativePathOf } from './native-fs';
import { ensurePermission, loadDir, pickDirectory, saveDir } from './platform';
import { fsaSink, nativeSink } from './sinks';

export interface TargetMod { label: string; handle: FileSystemDirectoryHandle }

const key = (projectId: string) => `target:${projectId}`;
const labelOf = (h: FileSystemDirectoryHandle) => nativePathOf(h) ?? h.name;

export async function pickTargetMod(): Promise<{ target: TargetMod; layout: Partial<PackLayout> | null } | null> {
  const handle = await pickDirectory('gw-target-mod', 'readwrite');
  if (!handle) return null;
  if (!(await ensurePermission(handle, 'readwrite'))) throw new Error('Gunworks needs permission to write to that folder.');
  const root = createFsaAssetSource(handle, { id: 'target' });
  const layout = await detectLayout((rel) => root.listDir(rel)).catch(() => null);
  return { target: { label: labelOf(handle), handle }, layout };
}

export const targetInfo = (t: TargetMod): ProjectTarget => {
  const path = nativePathOf(t.handle);
  return path ? { label: t.label, path } : { label: t.label };
};

export async function rememberTarget(projectId: string, t: TargetMod | null): Promise<void> {
  try {
    if (t) await saveDir(key(projectId), t.handle);
    else await idbHandles.remove(key(projectId));
  } catch {  }
}

export async function restoreTarget(projectId: string, info: ProjectTarget | null): Promise<TargetMod | null> {
  try {
    const h = await loadDir(key(projectId));
    if (h) return { label: labelOf(h), handle: h };
  } catch {  }
  if (info?.path && nativeBridge()) {
    await nativeBridge()?.grantRoot?.(info.path).catch(() => undefined);
    return { label: info.label, handle: nativeDirHandle(info.path, info.path.split(/[\\/]/).pop() || info.label) };
  }
  return null;
}

export async function targetSink(t: TargetMod): Promise<OutputSink> {
  const path = nativePathOf(t.handle);
  if (path) return nativeSink(path);
  if (!(await ensurePermission(t.handle, 'readwrite'))) throw new Error(`The browser didn't allow writing to ${t.label}. Export again and allow it.`);
  return fsaSink(t.handle, t.handle.name);
}
