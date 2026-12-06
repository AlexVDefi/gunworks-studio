import { makeZip, readZip } from '@core/io/zip';
import {
  OWNED_FILE, PROJECT_FILE, SOURCES_DIR, ProjectLoadError, emptyManifest, parseManifest,
  parseProject, serializeManifest, serializeProject, type OwnershipManifest,
} from '@core/model/persist';
import type { WeaponPackProject } from '@core/model/project';
import type { OutputSink } from '@core/io/sink';
import { idbProjects, type AutosaveRecord } from './idb';
import { fsaSink, nativeSink } from './sinks';
import { ensurePermission, pickDirectory } from './platform';
import { nativePathOf } from './native-fs';
import { bindProjectSource, ensureBytes, rememberImported, resetAssetCache, saveSources } from './asset-store';
import { packGwProject, unpackGwProject, type ProjectAsset, type ProjectTarget } from '@core/model/gwproject';
import { readProjectFile, refLabel, writeProjectFile, type ProjectFileRef } from './project-file-io';

const dec = new TextDecoder();
const enc = new TextEncoder();

export interface ProjectLocation {
  kind: 'folder' | 'file' | 'gwpack' | 'memory';
  label: string;
  sink?: OutputSink;
  handle?: FileSystemDirectoryHandle;
  file?: ProjectFileRef;
}

export interface LoadedProject {
  project: WeaponPackProject;
  manifest: OwnershipManifest;
  location: ProjectLocation;
}

export async function openProjectFolder(): Promise<LoadedProject | null> {
  const handle = await pickDirectory('gw-project', 'readwrite');
  if (!handle) return null;
  if (!(await ensurePermission(handle, 'readwrite'))) {
    throw new ProjectLoadError('Gunworks needs permission to write to that folder.');
  }
  return loadProjectFolder(handle);
}

export async function loadProjectFolder(handle: FileSystemDirectoryHandle): Promise<LoadedProject> {
  const path = nativePathOf(handle);
  const sink = path ? nativeSink(path) : fsaSink(handle, handle.name);

  const bytes = await sink.readFile(PROJECT_FILE);
  if (!bytes) {
    throw new ProjectLoadError(`${handle.name} isn't a project folder. Pick the one you saved into, or start a new project.`);
  }
  const project = parseProject(dec.decode(bytes));
  resetAssetCache();
  bindProjectSource(sink);
  const ownedBytes = await sink.readFile(OWNED_FILE);
  const manifest = ownedBytes ? parseManifest(dec.decode(ownedBytes), project.id) : emptyManifest(project.id);

  return { project, manifest, location: { kind: 'folder', label: path ?? handle.name, sink, handle } };
}

export async function saveProjectTo(sink: OutputSink, project: WeaponPackProject, manifest: OwnershipManifest): Promise<void> {
  await sink.writeFile(PROJECT_FILE, enc.encode(serializeProject(project)));
  await sink.writeFile(OWNED_FILE, enc.encode(serializeManifest(manifest)));
  await saveSources(sink, project);
}

export async function createProjectFolder(project: WeaponPackProject): Promise<ProjectLocation | null> {
  const handle = await pickDirectory('gw-project-new', 'readwrite');
  if (!handle) return null;
  if (!(await ensurePermission(handle, 'readwrite'))) {
    throw new ProjectLoadError('Gunworks needs permission to write to that folder.');
  }
  const path = nativePathOf(handle);
  const sink = path ? nativeSink(path) : fsaSink(handle, handle.name);

  if (await sink.readFile(PROJECT_FILE)) {
    throw new ProjectLoadError('That folder already holds a project. Open it instead, or pick an empty folder.');
  }
  bindProjectSource(sink);
  await saveProjectTo(sink, project, emptyManifest(project.id));
  return { kind: 'folder', label: path ?? handle.name, sink, handle };
}

export async function saveProjectFile(ref: ProjectFileRef, project: WeaponPackProject, target: ProjectTarget | null): Promise<string[]> {
  const assets: ProjectAsset[] = [];
  const missing: string[] = [];
  for (const rec of Object.values(project.assets.records)) {
    if (rec.origin === 'external') continue;
    const bytes = await ensureBytes(rec);
    if (!bytes) { missing.push(rec.fileName); continue; }
    assets.push({ sha256: rec.sha256, ext: rec.fileName.slice(rec.fileName.lastIndexOf('.') + 1) || 'bin', bytes });
  }
  await writeProjectFile(ref, packGwProject(project, assets, target));
  return missing;
}

export interface OpenedProjectFile { project: WeaponPackProject; target: ProjectTarget | null; savedAt: number | null; location: ProjectLocation }

export async function loadProjectFile(ref: ProjectFileRef, bytes?: Uint8Array): Promise<OpenedProjectFile> {
  const opened = unpackGwProject(bytes ?? await readProjectFile(ref));
  resetAssetCache();
  bindProjectSource(null);
  for (const [sha, b] of opened.assets) rememberImported(sha, b);
  return {
    project: opened.project,
    target: opened.target,
    savedAt: opened.savedAt,
    location: { kind: 'file', label: refLabel(ref), file: ref },
  };
}

export async function exportGwPack(
  project: WeaponPackProject,
  readAsset: (sha256: string, ext: string) => Promise<Uint8Array | null>,
): Promise<Blob> {
  const files: { name: string; bytes: Uint8Array }[] = [
    { name: 'project.json', bytes: enc.encode(serializeProject(project)) },
  ];
  for (const rec of Object.values(project.assets.records)) {
    if (rec.origin === 'external') continue;
    const ext = rec.fileName.slice(rec.fileName.lastIndexOf('.') + 1) || 'bin';
    const bytes = await readAsset(rec.sha256, ext);
    if (bytes) files.push({ name: `sources/${rec.sha256}.${ext}`, bytes });
  }
  return new Blob([makeZip(files) as BlobPart], { type: 'application/zip' });
}

export interface OpenedGwPack { project: WeaponPackProject; assets: Map<string, Uint8Array> }

export async function importGwPack(bytes: Uint8Array): Promise<OpenedGwPack> {
  const entries = readZip(bytes);
  const projectEntry = entries.find((e) => e.name === 'project.json');
  if (!projectEntry) throw new ProjectLoadError('That .gwpack file has no project inside it.');
  const project = parseProject(dec.decode(projectEntry.bytes));

  const assets = new Map<string, Uint8Array>();
  for (const e of entries) {
    if (!e.name.startsWith('sources/')) continue;
    const base = e.name.slice('sources/'.length);
    const sha = base.slice(0, base.lastIndexOf('.')) || base;
    assets.set(sha, e.bytes);
  }
  return { project, assets };
}

export const assetPath = (sha256: string, ext: string): string => `${SOURCES_DIR}/${sha256}.${ext}`;

export async function autosave(project: WeaponPackProject): Promise<void> {
  const rec: AutosaveRecord = {
    id: project.id,
    savedAt: Date.now(),
    name: project.meta.name,
    json: serializeProject(project),
    guns: Object.values(project.scripts.items).filter((i) => i.kind === 'weapon').length,
  };
  try { await idbProjects.put(rec); } catch {  }
}

const RECOVERY_KEEP = 8;
const RECOVERY_MAX_AGE_MS = 21 * 24 * 60 * 60 * 1000;

export async function recoverableProjects(currentId: string): Promise<AutosaveRecord[]> {
  let all: AutosaveRecord[];
  try { all = await idbProjects.all(); } catch { return []; }

  const cutoff = Date.now() - RECOVERY_MAX_AGE_MS;
  const live = all
    .filter((r) => r.id !== currentId && (r.guns ?? 0) > 0 && r.savedAt >= cutoff)
    .sort((a, b) => b.savedAt - a.savedAt);

  const keep = new Set(live.slice(0, RECOVERY_KEEP).map((r) => r.id));
  keep.add(currentId);
  for (const r of all) if (!keep.has(r.id)) void idbProjects.remove(r.id).catch(() => undefined);

  return live.slice(0, RECOVERY_KEEP);
}

export async function findRecovery(project: WeaponPackProject, diskSavedAt: number): Promise<AutosaveRecord | null> {
  try {
    const rec = await idbProjects.get(project.id);
    if (!rec || rec.savedAt <= diskSavedAt) return null;
    return rec;
  } catch { return null; }
}

export const clearAutosave = (id: string) => idbProjects.remove(id).catch(() => undefined);
export const listAutosaves = () => idbProjects.all().catch(() => [] as AutosaveRecord[]);
