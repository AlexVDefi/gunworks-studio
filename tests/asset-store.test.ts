import { beforeEach, describe, expect, it } from 'vitest';
import {
  bindProjectSource, bytesMap, ensureAllAssets, ensureBytes, rememberImported, resetAssetCache,
  saveSources, sourcePath,
} from '../src/platform/asset-store';
import { assetReader } from '../src/platform/export';
import { planFiles } from '@core/emit/plan';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import type { OutputSink } from '@core/io/sink';
import type { AssetRecord, WeaponPackProject } from '@core/model/project';

function memorySink(): OutputSink & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return {
    label: 'memory',
    files,
    async writeFile(path: string, bytes: Uint8Array) { files.set(path, bytes); },
    async readFile(path: string) { return files.get(path) ?? null; },
    async listFiles() { return [...files.keys()]; },
    async deleteFile(path: string) { files.delete(path); },
  } as unknown as OutputSink & { files: Map<string, Uint8Array> };
}

const MESH: AssetRecord = {
  id: 'mesh1', kind: 'mesh', name: 'AK74', fileName: 'AK74.glb',
  sha256: 'abc123', bytes: 4, origin: 'imported',
};
const EXTERNAL: AssetRecord = {
  id: 'ext1', kind: 'mesh', name: 'M16', fileName: 'AssaultRifle.X',
  sha256: 'ext999', bytes: 0, origin: 'external', externalPath: 'weapons/firearm/AssaultRifle.X',
};

function packWithAssets(): WeaponPackProject {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns', author: 'me' });
  const g = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'AK 74' });
  p = applyPatch(p, addGunPatch(g, p)).next;
  p = applyPatch(p, setPath('mesh', ['assets', 'records', MESH.id], MESH)).next;
  p = applyPatch(p, setPath('link', ['scripts', 'models', g.model.id, 'meshAssetId'], MESH.id)).next;
  return p;
}

beforeEach(() => { resetAssetCache(); bindProjectSource(null); });

describe('saving sources', () => {
  it('writes imported bytes into the project folder', async () => {
    const sink = memorySink();
    const p = packWithAssets();
    rememberImported(MESH.sha256, new Uint8Array([1, 2, 3, 4]));

    expect(await saveSources(sink, p)).toBe(1);
    expect(sink.files.get(sourcePath(MESH))).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  it('never writes a borrowed asset, because that would redistribute it', async () => {
    const sink = memorySink();
    let p = packWithAssets();
    p = applyPatch(p, setPath('ext', ['assets', 'records', EXTERNAL.id], EXTERNAL)).next;
    rememberImported(EXTERNAL.sha256, new Uint8Array([9, 9]));

    await saveSources(sink, p);
    expect(sink.files.has(sourcePath(EXTERNAL))).toBe(false);
  });

  it('does not rewrite bytes that are already there', async () => {
    const sink = memorySink();
    const p = packWithAssets();
    rememberImported(MESH.sha256, new Uint8Array([1, 2, 3, 4]));

    expect(await saveSources(sink, p)).toBe(1);
    expect(await saveSources(sink, p)).toBe(0);
  });
});

describe('reopening a project', () => {
  it('reads bytes back from the folder when the session has never seen them', async () => {
    const sink = memorySink();
    await sink.writeFile(sourcePath(MESH), new Uint8Array([7, 7, 7]));

    resetAssetCache();
    bindProjectSource(sink);
    expect(await ensureBytes(MESH)).toEqual(new Uint8Array([7, 7, 7]));
  });

  it('returns null rather than throwing when the bytes are genuinely absent', async () => {
    bindProjectSource(memorySink());
    expect(await ensureBytes(MESH)).toBeNull();
  });

  it('never goes to disk for a borrowed asset', async () => {
    const sink = memorySink();
    await sink.writeFile(sourcePath(EXTERNAL), new Uint8Array([5]));
    bindProjectSource(sink);
    expect(await ensureBytes(EXTERNAL)).toBeNull();
  });

  it('drops the previous pack cache, so one project cannot serve another bytes', async () => {
    rememberImported(MESH.sha256, new Uint8Array([1]));
    resetAssetCache();
    bindProjectSource(memorySink());
    expect(await ensureBytes(MESH)).toBeNull();
  });
});

describe('the export', () => {
  it('carries the mesh into the mod, which it silently did not before', async () => {
    const p = packWithAssets();
    rememberImported(MESH.sha256, new Uint8Array([1, 2, 3, 4]));
    await ensureAllAssets(p);

    const { files } = planFiles(p, { assets: assetReader(p, bytesMap()) });
    const copied = files.find((f) => f.path.includes('models_X'));
    expect(copied).toBeTruthy();
    expect(copied!.bytes).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  it('emits nothing under models_X when no asset bytes are available', () => {
    const p = packWithAssets();
    const { files, notes } = planFiles(p, { assets: () => null });
    expect(files.some((f) => f.path.includes('models_X'))).toBe(false);
    expect(notes.join(' ')).toMatch(/couldn't read/i);
  });
});
