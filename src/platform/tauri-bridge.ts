import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';
import type { NativeBridge, NativeStat } from './native-fs';

export interface WalkEntry { rel: string; dir: boolean; size: number }

export interface AppUpdate { version: string; manual: boolean }

export interface DesktopBridge extends NativeBridge {
  writeFile(path: string, bytes: Uint8Array): Promise<string>;
  mkdirp(path: string): Promise<void>;
  remove(path: string): Promise<void>;
  walkDir(path: string, maxDepth?: number): Promise<WalkEntry[]>;
  grantRoot(path: string): Promise<string>;
  linkDir(): Promise<string>;
  survivorApp(): Promise<string | null>;
  openUrl(url: string): Promise<void>;
  checkUpdate(): Promise<AppUpdate | null>;
  installUpdate(onProgress: (progress: number | null) => void): Promise<void>;
}

const grantRoot = (path: string) => invoke<string>('grant_root', { path });
let pendingUpdate: Update | null = null;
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
  async checkUpdate() {
    const update = await check();
    if (!update) return null;
    pendingUpdate = update;
    return { version: update.version, manual: (await invoke<string>('update_mode')) === 'manual' };
  },
  async installUpdate(onProgress) {
    if (!pendingUpdate) throw new Error('No update to install');
    let total = 0;
    let done = 0;
    await pendingUpdate.downloadAndInstall((e) => {
      if (e.event === 'Started') total = e.data.contentLength ?? 0;
      else if (e.event === 'Progress') { done += e.data.chunkLength; onProgress(total ? Math.min(1, done / total) : null); }
    });
    await relaunch();
  },
};

export async function installTauriBridge(): Promise<void> {
  (window as unknown as { pzDesktop?: DesktopBridge }).pzDesktop = tauriBridge;
}

export async function regrantRoot(path: string): Promise<void> {
  try { await grantRoot(path); } catch {  }
}
