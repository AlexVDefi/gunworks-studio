import { GWPROJECT_EXT } from '@core/model/gwproject';
import { nativeBridge } from './native-fs';

export type ProjectFileRef =
  | { kind: 'native'; path: string; name: string }
  | { kind: 'fsa'; handle: FileSystemFileHandle; name: string }
  | { kind: 'download'; name: string };

export type StoredFileRef = { __nativePath: string; name: string } | FileSystemFileHandle;

const ID = 'gw-project-file';
const TYPES = [{ description: 'Gunworks project', accept: { 'application/x-gwproject': [`.${GWPROJECT_EXT}`] } }];

type FilePickerWindow = Window & {
  showOpenFilePicker?(o: { id?: string; multiple?: boolean; types?: typeof TYPES }): Promise<FileSystemFileHandle[]>;
};

const baseName = (path: string) => path.split(/[\\/]/).pop() || path;
export const refLabel = (ref: ProjectFileRef): string => (ref.kind === 'native' ? ref.path : ref.name);
export const projectFileName = (name: string) => `${(name.trim() || 'Project').replace(/[\\/:*?"<>|]+/g, '-')}.${GWPROJECT_EXT}`;

export async function pickProjectToOpen(): Promise<{ ref: ProjectFileRef; bytes: Uint8Array } | null> {
  const b = nativeBridge();
  if (b?.pickOpenFile) {
    const path = await b.pickOpenFile('Open project', [GWPROJECT_EXT, 'gwpack']);
    if (!path) return null;
    return { ref: { kind: 'native', path, name: baseName(path) }, bytes: await b.readBytes(path) };
  }
  const w = window as FilePickerWindow;
  if (typeof w.showOpenFilePicker === 'function') {
    let handles: FileSystemFileHandle[];
    try { handles = await w.showOpenFilePicker({ id: ID, multiple: false, types: TYPES }); }
    catch (e) { if ((e as Error).name === 'AbortError') return null; throw e; }
    const handle = handles[0];
    if (!handle) return null;
    return { ref: { kind: 'fsa', handle, name: handle.name }, bytes: new Uint8Array(await (await handle.getFile()).arrayBuffer()) };
  }
  const file = await uploadOne();
  return file ? { ref: { kind: 'download', name: file.name }, bytes: new Uint8Array(await file.arrayBuffer()) } : null;
}

export async function pickProjectToSave(suggested: string): Promise<ProjectFileRef | null> {
  const b = nativeBridge();
  if (b?.pickSaveFile) {
    const path = await b.pickSaveFile('Save project', suggested, [GWPROJECT_EXT]);
    return path ? { kind: 'native', path, name: baseName(path) } : null;
  }
  if (typeof window.showSaveFilePicker === 'function') {
    try {
      const handle = await window.showSaveFilePicker({ id: ID, suggestedName: suggested, types: TYPES });
      return { kind: 'fsa', handle, name: handle.name };
    } catch (e) { if ((e as Error).name === 'AbortError') return null; throw e; }
  }
  return { kind: 'download', name: suggested };
}

export async function writeProjectFile(ref: ProjectFileRef, bytes: Uint8Array): Promise<void> {
  if (ref.kind === 'native') {
    const b = nativeBridge();
    if (!b?.writeFile) throw new Error("This version of the app can't write files.");
    await b.writeFile(ref.path, bytes);
    return;
  }
  if (ref.kind === 'fsa') {
    if (!(await allowed(ref.handle, true))) throw new Error(`The browser didn't allow saving to ${ref.name}. Save again and allow it.`);
    const w = await (ref.handle as FileSystemFileHandle & { createWritable(): Promise<FileSystemWritableFileStream> }).createWritable();
    await w.write(bytes as BlobPart);
    await w.close();
    return;
  }
  download(ref.name, bytes);
}

export async function readProjectFile(ref: ProjectFileRef): Promise<Uint8Array> {
  if (ref.kind === 'native') {
    const b = nativeBridge();
    if (!b) throw new Error("This version of the app can't read files.");
    return b.readBytes(ref.path);
  }
  if (ref.kind === 'fsa') {
    if (!(await allowed(ref.handle, false))) throw new Error(`The browser didn't let this page open ${ref.name} again. Open it from the file picker instead.`);
    return new Uint8Array(await (await ref.handle.getFile()).arrayBuffer());
  }
  throw new Error(`${ref.name} was downloaded, so there's nothing to reopen. Use Open project instead.`);
}

export function storeRef(ref: ProjectFileRef): StoredFileRef | null {
  if (ref.kind === 'native') return { __nativePath: ref.path, name: ref.name };
  if (ref.kind === 'fsa') return ref.handle;
  return null;
}

export async function restoreRef(stored: StoredFileRef): Promise<ProjectFileRef> {
  const s = stored as { __nativePath?: string; name: string };
  if (s.__nativePath) {
    await nativeBridge()?.grantRoot?.(s.__nativePath.replace(/[\\/][^\\/]*$/, '')).catch(() => undefined);
    return { kind: 'native', path: s.__nativePath, name: s.name };
  }
  const handle = stored as FileSystemFileHandle;
  return { kind: 'fsa', handle, name: handle.name };
}

async function allowed(handle: FileSystemFileHandle, write: boolean): Promise<boolean> {
  const h = handle as FileSystemFileHandle & FileSystemHandle;
  if (!h.queryPermission) return true;
  const mode = write ? 'readwrite' : 'read';
  if ((await h.queryPermission({ mode })) === 'granted') return true;
  return (await h.requestPermission?.({ mode })) === 'granted';
}

function uploadOne(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = `.${GWPROJECT_EXT},.gwpack`;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

function download(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
