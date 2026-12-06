import { planAnimFiles } from '@core/emit/plan';
import { bytesEqual, type OutputSink } from '@core/io/sink';
import type { AnimOnly, WeaponPackProject } from '@core/model/project';
import { assetReader, baseClipReader } from './export';
import { bytesMap, ensureAllAssets } from './asset-store';
import type { DiscoveredMod } from './mod-discovery';
import { nativeBridge, nativeDirHandle, nativePathOf } from './native-fs';
import { loadDir, pickDirectory, saveDir } from './platform';
import { targetSink } from './project-target';

export type AnimDest = AnimOnly['out'];

export const animSubdir = (dest: AnimDest): string => (dest === 'mod' ? 'media/anims_X/Bob/' : '');

const key = (dest: AnimDest, projectId: string) => `anim-${dest}:${projectId}`;
const infoOf = (h: FileSystemDirectoryHandle) => {
  const path = nativePathOf(h);
  return path ? { label: path, path } : { label: h.name };
};

async function childDir(dir: FileSystemDirectoryHandle, name: string): Promise<FileSystemDirectoryHandle | null> {
  for await (const h of dir.values()) if (h.kind === 'directory' && h.name.toLowerCase() === name.toLowerCase()) return h as FileSystemDirectoryHandle;
  return null;
}

export async function modAnimRoot(mod: DiscoveredMod, mediaSplit?: 'common' | 'build'): Promise<FileSystemDirectoryHandle | null> {
  for (const root of mod.roots) {
    const media = await childDir(root, 'media');
    if (media && await childDir(media, 'anims_X')) return root;
  }
  if (mediaSplit === 'common') return mod.roots.find((r) => r.name.toLowerCase() === 'common') ?? mod.roots[0] ?? null;
  return mod.roots[0] ?? null;
}

export async function rememberAnimDir(projectId: string, dest: AnimDest, h: FileSystemDirectoryHandle): Promise<{ label: string; path?: string }> {
  try { await saveDir(key(dest, projectId), h); } catch {  }
  return infoOf(h);
}

export async function restoreAnimDir(projectId: string, dest: AnimDest, info?: { label: string; path?: string }): Promise<FileSystemDirectoryHandle | null> {
  try {
    const h = await loadDir(key(dest, projectId));
    if (h) return h;
  } catch {  }
  if (info?.path && nativeBridge()) {
    await nativeBridge()?.grantRoot?.(info.path).catch(() => undefined);
    return nativeDirHandle(info.path, info.path.split(/[\\/]/).pop() || info.label);
  }
  return null;
}

export const pickAnimFolder = () => pickDirectory('gw-anim-folder', 'readwrite');

export type AnimFileState = 'new' | 'replaces' | 'same';
export interface AnimPreview {
  files: Array<{ name: string; bytes: Uint8Array; state: AnimFileState }>;
  notes: string[];
  sink: OutputSink;
}

export async function previewAnimExport(project: WeaponPackProject, dest: AnimDest, dir: FileSystemDirectoryHandle): Promise<AnimPreview> {
  await ensureAllAssets(project);
  const { files, notes } = planAnimFiles(project, { assets: assetReader(project, bytesMap()), baseClips: baseClipReader(project, bytesMap()) });
  const sink = await targetSink({ label: infoOf(dir).label, handle: dir });
  const sub = animSubdir(dest);
  const out: AnimPreview['files'] = [];
  for (const f of files) {
    const there = await sink.readFile(sub + f.path);
    out.push({ name: f.path, bytes: f.bytes, state: !there ? 'new' : bytesEqual(there, f.bytes) ? 'same' : 'replaces' });
  }
  return { files: out, notes, sink };
}

export async function writeAnimExport(preview: AnimPreview, dest: AnimDest): Promise<number> {
  const sub = animSubdir(dest);
  let n = 0;
  for (const f of preview.files) {
    if (f.state === 'same') continue;
    await preview.sink.writeFile(sub + f.name, f.bytes);
    n++;
  }
  await preview.sink.finalize?.();
  return n;
}
