import { sha256Hex } from '@core/io/hash';
import {
  IMAGE_EXTS, MESH_EXTS, nameFromPath, surveyLooseFolder, type LooseAssets, type LooseFile, type LooseSurvey,
} from '@core/import/loose';
import type { AssetRecord } from '@core/model/project';
import { createFsaAssetSource, type AssetSource } from './fsa-source';
import { pickDirectory } from './platform';
import { nativePathOf } from './native-fs';
import { rememberImported } from './asset-store';

const MAX_FILES = 4000;
const MAX_DEPTH = 6;

const WANTED = new Set([...MESH_EXTS, ...IMAGE_EXTS]);

const extOf = (name: string): string => {
  const i = name.lastIndexOf('.');
  return i < 0 ? '' : name.slice(i).toLowerCase();
};

export class LooseFolder {
  readonly handle: FileSystemDirectoryHandle;
  private src: AssetSource;
  private bytesByRel = new Map<string, Uint8Array>();
  private recordByRel = new Map<string, AssetRecord>();

  constructor(handle: FileSystemDirectoryHandle) {
    this.handle = handle;
    this.src = createFsaAssetSource(handle, { id: `loose:${handle.name}` });
  }

  get name(): string { return this.handle.name; }

  get packBase(): string { return nameFromPath(nativePathOf(this.handle), this.handle.name); }

  async scan(onProgress?: (found: number) => void): Promise<LooseSurvey> {
    const files: LooseFile[] = [];
    const walk = async (rel: string, depth: number): Promise<void> => {
      if (depth > MAX_DEPTH || files.length >= MAX_FILES) return;
      let entries: Array<{ name: string; kind: 'file' | 'dir' }>;
      try { entries = await this.src.listDir(rel); } catch { return; }
      for (const e of entries) {
        if (files.length >= MAX_FILES) return;
        const child = rel ? `${rel}/${e.name}` : e.name;
        if (e.kind === 'dir') {
          if (e.name === '.rcpz' || e.name.startsWith('.')) continue;
          await walk(child, depth + 1);
        } else if (WANTED.has(extOf(e.name))) {
          const st = await this.src.stat(child).catch(() => null);
          files.push({ rel: child, bytes: st?.size ?? 0 });
          onProgress?.(files.length);
        }
      }
    };
    await walk('', 0);
    return surveyLooseFolder(files, this.handle.name);
  }

  async bytes(rel: string): Promise<Uint8Array | null> {
    const hit = this.bytesByRel.get(rel);
    if (hit) return hit;
    try {
      const b = await this.src.readBytes(rel);
      this.bytesByRel.set(rel, b);
      return b;
    } catch {
      return null;
    }
  }

  async asset(rel: string): Promise<AssetRecord | null> {
    const hit = this.recordByRel.get(rel);
    if (hit) return hit;

    const bytes = await this.bytes(rel);
    if (!bytes?.length) return null;

    const sha256 = await sha256Hex(bytes);
    const fileName = rel.slice(rel.lastIndexOf('/') + 1);
    const ext = extOf(fileName);
    const rec: AssetRecord = {
      id: sha256.slice(0, 16),
      kind: IMAGE_EXTS.includes(ext) ? 'texture' : 'mesh',
      name: fileName.replace(/\.[^.]+$/, ''),
      fileName,
      sha256,
      bytes: bytes.length,
      origin: 'imported',
    };
    rememberImported(sha256, bytes);
    this.recordByRel.set(rel, rec);
    return rec;
  }

  async assets(rels: string[], onProgress?: (done: number, total: number) => void): Promise<LooseAssets> {
    const byRel: Record<string, AssetRecord> = {};
    let done = 0;
    for (const rel of rels) {
      const rec = await this.asset(rel);
      if (rec) byRel[rel] = rec;
      onProgress?.(++done, rels.length);
    }
    return { byRel };
  }
}

export async function pickLooseFolder(): Promise<LooseFolder | null> {
  const handle = await pickDirectory('gw-loose', 'read');
  return handle ? new LooseFolder(handle) : null;
}

export function filesFor(survey: LooseSurvey, choices: Array<{ key: string; texture?: string | null }>): string[] {
  const wanted = new Map(choices.map((c) => [c.key, c]));
  const out = new Set<string>();
  for (const m of survey.meshes) {
    const choice = wanted.get(m.key);
    if (!choice) continue;
    out.add(m.rel);
    const texture = choice.texture !== undefined ? choice.texture : m.texture;
    if (texture) out.add(texture);
    if (m.icon) out.add(m.icon);
  }
  return [...out];
}
