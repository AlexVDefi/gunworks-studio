import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import type { NativeBridge, NativeStat } from './native-fs';

export interface WalkEntry { rel: string; dir: boolean; size: number }

export interface DesktopBridge extends NativeBridge {
  writeFile(path: string, bytes: Uint8Array): Promise<string>;
  mkdirp(path: string): Promise<void>;
  remove(path: string): Promise<void>;
  walkDir(path: string, maxDepth?: number): Promise<WalkEntry[]>;
  grantRoot(path: string): Promise<string>;
  linkDir(): Promise<string>;
  survivorApp(): Promise<string | null>;
  openUrl(url: string): Promise<void>;
}

const grantRoot = (path: string) => invoke<string>('grant_root', { path });
const parentOf = (path: string) => path.replace(/[\\/][^\\/]*$/, '') || path;
const withExt = (path: string, ext: string) => (path.toLowerCase().endsWith(`.${ext}`) ? path : `${path}.${ext}`);

export const tauriBridge: DesktopBridge = {
  async pickDirectory(id: string) {
    const picked = await open({ directory: true, multiple: false, title: id });
    if (typeof picked !== 'string') return null;
    await grantRoot(picked);
    return picked;
  },
  async pickOpenFile(id, extensions) {
    const picked = await open({ multiple: false, directory: false, title: id, filters: [{ name: 'Gunworks project', extensions }] });
    if (typeof picked !== 'string') return null;
    await grantRoot(parentOf(picked));
    return picked;
  },
  async pickSaveFile(id, defaultName, extensions) {
    const picked = await save({ title: id, defaultPath: defaultName, filters: [{ name: 'Gunworks project', extensions }] });
    if (typeof picked !== 'string') return null;
    await grantRoot(parentOf(picked));
    return extensions[0] ? withExt(picked, extensions[0]) : picked;
  },
  readDir: (path) => invoke<{ name: string; dir: boolean }[]>('pz_read_dir', { path }),
  readText: (path) => invoke<string>('pz_read_text', { path }),
  async readBytes(path) {
    const buf = await invoke<ArrayBuffer>('pz_read_bytes', { path });
    return new Uint8Array(buf);
  },
  async readRange(path, offset, length) {
    return new Uint8Array(await invoke<ArrayBuffer>('pz_read_range', { path, offset, length }));
  },
  stat: (path) => invoke<NativeStat | null>('pz_stat', { path }),
  async writeFile(path, bytes) {
    const body = new Uint8Array(bytes);
    return invoke<string>('pz_write_file', body, { headers: { 'x-path': encodeURIComponent(path) } });
  },
  mkdirp: (path) => invoke<void>('pz_mkdirp', { path }),
  remove: (path) => invoke<void>('pz_remove', { path }),
  walkDir: (path, maxDepth = 0) => invoke<WalkEntry[]>('pz_walk_dir', { path, maxDepth }),
  grantRoot,
  linkDir: () => invoke<string>('link_dir'),
  survivorApp: () => invoke<string | null>('survivor_app'),
  openUrl: (url) => openUrl(url),
};

export async function installTauriBridge(): Promise<void> {
  (window as unknown as { pzDesktop?: DesktopBridge }).pzDesktop = tauriBridge;
}

export async function regrantRoot(path: string): Promise<void> {
  try { await grantRoot(path); } catch {  }
}
