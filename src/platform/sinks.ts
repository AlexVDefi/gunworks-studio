import type { OutputSink, SinkEntry } from '@core/io/sink';
import { splitPath } from '@core/io/sink';
import { makeZip } from '@core/io/zip';
import { nativeBridge, nativePathOf } from './native-fs';
import { ensurePermission, pickDirectory } from './platform';

export function fsaSink(root: FileSystemDirectoryHandle, label: string): OutputSink {
  const dirCache = new Map<string, Promise<FileSystemDirectoryHandle>>();

  async function dirFor(dirs: string[], create: boolean): Promise<FileSystemDirectoryHandle | null> {
    const key = dirs.join('/');
    if (!create) {
      let h: FileSystemDirectoryHandle = root;
      for (const d of dirs) {
        try { h = await h.getDirectoryHandle(d); } catch { return null; }
      }
      return h;
    }
    const hit = dirCache.get(key);
    if (hit) return hit;
    const p = (async () => {
      let h: FileSystemDirectoryHandle = root;
      for (const d of dirs) h = await h.getDirectoryHandle(d, { create: true });
      return h;
    })();
    dirCache.set(key, p);
    return p;
  }

  return {
    id: `fsa:${label}`,
    label,
    async writeFile(relPath, bytes) {
      const { dirs, name } = splitPath(relPath);
      const dir = await dirFor(dirs, true);
      if (!dir) throw new Error(`could not create folder for ${relPath}`);
      const fh = await dir.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      await w.write(new Uint8Array(bytes));
      await w.close();
    },
    async readFile(relPath) {
      const { dirs, name } = splitPath(relPath);
      const dir = await dirFor(dirs, false);
      if (!dir) return null;
      try {
        const fh = await dir.getFileHandle(name);
        return new Uint8Array(await (await fh.getFile()).arrayBuffer());
      } catch { return null; }
    },
    async remove(relPath) {
      const { dirs, name } = splitPath(relPath);
      const dir = await dirFor(dirs, false);
      if (!dir) return;
      try { await dir.removeEntry(name); } catch {  }
    },
    async list(relDir) {
      const dir = await dirFor(relDir.split('/').filter(Boolean), false);
      if (!dir) return [];
      const out: SinkEntry[] = [];
      for await (const h of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
        out.push({ name: h.name, dir: h.kind === 'directory' });
      }
      return out;
    },
  };
}

export function nativeSink(rootPath: string): OutputSink {
  const b = nativeBridge();
  if (!b?.writeFile) throw new Error('native sink needs a bridge with write support');
  const abs = (rel: string) => `${rootPath.replace(/[\\/]+$/, '')}/${rel}`;
  return {
    id: `native:${rootPath}`,
    label: rootPath,
    async writeFile(relPath, bytes) { await b.writeFile!(abs(relPath), bytes); },
    async readFile(relPath) {
      const st = await b.stat(abs(relPath));
      if (!st || st.dir) return null;
      try { return await b.readBytes(abs(relPath)); } catch { return null; }
    },
    async remove(relPath) { await b.remove?.(abs(relPath)); },
    async list(relDir) { return b.readDir(abs(relDir)); },
  };
}

export function zipSink(fileName = 'mod.zip'): OutputSink {
  const files = new Map<string, Uint8Array>();
  return {
    id: 'zip',
    label: fileName,
    async writeFile(relPath, bytes) { files.set(relPath, new Uint8Array(bytes)); },
    async readFile(relPath) { return files.get(relPath) ?? null; },
    async remove(relPath) { files.delete(relPath); },
    async list(relDir) {
      const prefix = relDir ? `${relDir.replace(/\/+$/, '')}/` : '';
      const seen = new Map<string, boolean>();
      for (const p of files.keys()) {
        if (!p.startsWith(prefix)) continue;
        const rest = p.slice(prefix.length);
        const slash = rest.indexOf('/');
        if (slash === -1) seen.set(rest, false);
        else seen.set(rest.slice(0, slash), true);
      }
      return [...seen].map(([name, dir]) => ({ name, dir }));
    },
    async finalize() {
      const entries = [...files].map(([name, bytes]) => ({ name, bytes }));
      return new Blob([makeZip(entries) as BlobPart], { type: 'application/zip' });
    },
  };
}

export type ExportTarget =
  | { kind: 'folder'; sink: OutputSink }
  | { kind: 'zip'; sink: OutputSink; reason?: string };

export async function pickExportTarget(id = 'gw-export'): Promise<ExportTarget | null> {
  const canPickFolder = nativeBridge() != null
    || (typeof window !== 'undefined' && typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function');
  if (!canPickFolder) {
    return { kind: 'zip', sink: zipSink(), reason: "This browser can't write to folders, so the mod downloads as a zip." };
  }
  const handle = await pickDirectory(id, 'readwrite');
  if (!handle) return null;
  const path = nativePathOf(handle);
  if (path) return { kind: 'folder', sink: nativeSink(path) };
  if (!(await ensurePermission(handle, 'readwrite'))) {
    return { kind: 'zip', sink: zipSink(), reason: "You didn't allow writing to that folder, so the mod downloads as a zip instead." };
  }
  return { kind: 'folder', sink: fsaSink(handle, handle.name) };
}
