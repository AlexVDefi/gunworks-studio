import { describe, expect, it } from 'vitest';
import {
  applyMarker, changedFiles, hasMarker, planExport, type EmittedFile,
} from '@core/emit/ownership';
import { emptyManifest, type OwnershipManifest } from '@core/model/persist';
import { sha256Hex } from '@core/io/hash';
import { detectLayout, makeLayout } from '@core/emit/layout';

const enc = new TextEncoder();
const file = (path: string, body: string, generator = 'test', markerStyle: EmittedFile['markerStyle'] = 'lua'): EmittedFile =>
  ({ path, bytes: enc.encode(body), generator, markerStyle });

const diskOf = (files: Record<string, string>) => ({
  async readFile(p: string) { return files[p] !== undefined ? enc.encode(files[p]) : null; },
});
const NOW = '2026-01-01T00:00:00.000Z';

describe('sha256', () => {
  it('matches known vectors', async () => {
    expect(await sha256Hex(new Uint8Array(0)))
      .toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(await sha256Hex(enc.encode('abc')))
      .toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('markers', () => {
  it('uses the right comment syntax per format', () => {
    expect(applyMarker('x = 1', 'lua', 'g')).toMatch(/^-- AUTO-GENERATED/);
    expect(applyMarker('item A {}', 'script', 'g')).toMatch(/^\/\* AUTO-GENERATED/);
    expect(applyMarker('#!/bin/sh', 'shell', 'g')).toMatch(/^# AUTO-GENERATED/);
  });

  it('puts the XML marker AFTER the declaration', () => {
    const out = applyMarker('<?xml version="1.0" encoding="utf-8"?>\n<animNode />', 'xml', 'g');
    expect(out.startsWith('<?xml')).toBe(true);
    expect(out).toContain('<!-- AUTO-GENERATED');
    expect(out.indexOf('<!--')).toBeGreaterThan(out.indexOf('?>'));
  });

  it('leaves formats that cannot carry a comment untouched', () => {
    const body = 'name=My Pack\nid=MyPack\n';
    expect(applyMarker(body, 'none', 'g')).toBe(body);
    expect(hasMarker(body)).toBe(false);
  });
});

describe('planExport', () => {
  it('creates files that are not there', async () => {
    const plan = await planExport([file('a/x.lua', 'body')], emptyManifest('p'), diskOf({}), NOW);
    expect(plan.conflicts).toEqual([]);
    expect(plan.toWrite).toHaveLength(1);
    expect(plan.toWrite[0].action).toBe('create');
    expect(plan.nextManifest.files['a/x.lua'].generator).toBe('test');
  });

  it('REFUSES to overwrite a file the app did not create', async () => {
    const plan = await planExport(
      [file('42.13/media/scripts/weapons.txt', 'new', 'scripts/items', 'script')],
      emptyManifest('p'),
      diskOf({ '42.13/media/scripts/weapons.txt': 'a modder wrote this by hand' }),
      NOW,
    );
    expect(plan.toWrite).toEqual([]);
    expect(plan.conflicts).toHaveLength(1);
    expect(plan.conflicts[0].kind).toBe('foreign');
    expect(plan.conflicts[0].reason).toMatch(/didn't create/i);
  });

  it('REFUSES to discard hand edits to a file it does own', async () => {
    const body = 'original';
    const manifest: OwnershipManifest = {
      schemaVersion: 1, projectId: 'p', generatedAt: NOW,
      files: { 'x.lua': { sha256: await sha256Hex(enc.encode(body)), generator: 'g', marked: true } },
    };
    const plan = await planExport([file('x.lua', 'regenerated')], manifest, diskOf({ 'x.lua': 'edited by hand' }), NOW);
    expect(plan.toWrite).toEqual([]);
    expect(plan.conflicts[0].kind).toBe('hand-edited');
    expect(plan.conflicts[0].reason).toMatch(/edited outside the app/i);
  });

  it('updates a file it owns that is untouched', async () => {
    const body = 'original';
    const manifest: OwnershipManifest = {
      schemaVersion: 1, projectId: 'p', generatedAt: NOW,
      files: { 'x.lua': { sha256: await sha256Hex(enc.encode(body)), generator: 'g', marked: true } },
    };
    const plan = await planExport([file('x.lua', 'regenerated')], manifest, diskOf({ 'x.lua': body }), NOW);
    expect(plan.conflicts).toEqual([]);
    expect(plan.toWrite[0].action).toBe('update');
  });

  it('still owns a file git checked out with CRLF line endings', async () => {
    const body = 'line one\nline two\n';
    const manifest: OwnershipManifest = {
      schemaVersion: 1, projectId: 'p', generatedAt: NOW,
      files: { 'x.lua': { sha256: await sha256Hex(enc.encode(body)), generator: 'g', marked: true } },
    };
    const plan = await planExport([file('x.lua', 'regenerated\n')], manifest, diskOf({ 'x.lua': body.replace(/\n/g, '\r\n') }), NOW);
    expect(plan.conflicts).toEqual([]);
    expect(plan.toWrite[0].action).toBe('update');
  });

  it('still owns a CRLF file whose manifest hash was taken raw', async () => {
    const body = 'xof 0303txt 0032\r\nFrame Bip01 {\r\n}\r\n';
    const manifest: OwnershipManifest = {
      schemaVersion: 1, projectId: 'p', generatedAt: NOW,
      files: { 'a.x': { sha256: await sha256Hex(enc.encode(body)), generator: 'g', marked: false } },
    };
    const plan = await planExport([file('a.x', body, 'g', 'none')], manifest, diskOf({ 'a.x': body }), NOW);
    expect(plan.conflicts).toEqual([]);
    expect(plan.toWrite[0].action).toBe('unchanged');
  });

  it('adopts a marked file when the manifest was lost', async () => {
    const onDisk = applyMarker('old body', 'lua', 'g');
    const plan = await planExport([file('x.lua', 'new body')], emptyManifest('p'), diskOf({ 'x.lua': onDisk }), NOW);
    expect(plan.conflicts).toEqual([]);
    expect(plan.toWrite[0].action).toBe('update');
  });

  it('does NOT adopt an unmarked file even for a marker-capable format', async () => {
    const plan = await planExport([file('x.lua', 'new')], emptyManifest('p'), diskOf({ 'x.lua': 'hand written' }), NOW);
    expect(plan.conflicts[0].kind).toBe('foreign');
  });

  it('reports an identical regeneration as unchanged', async () => {
    const body = 'same';
    const manifest: OwnershipManifest = {
      schemaVersion: 1, projectId: 'p', generatedAt: NOW,
      files: { 'x.lua': { sha256: await sha256Hex(enc.encode(body)), generator: 'g', marked: true } },
    };
    const plan = await planExport([file('x.lua', body)], manifest, diskOf({ 'x.lua': body }), NOW);
    expect(plan.toWrite[0].action).toBe('unchanged');
    expect(changedFiles(plan)).toEqual([]);
  });

  it('deletes an orphan only when it is ours and untouched', async () => {
    const owned = async (body: string) => ({ sha256: await sha256Hex(enc.encode(body)), generator: 'g', marked: true });
    const manifest: OwnershipManifest = {
      schemaVersion: 1, projectId: 'p', generatedAt: NOW,
      files: { 'clean.glb': await owned('ours'), 'edited.lua': await owned('ours'), 'gone.lua': await owned('ours') },
    };
    const disk = diskOf({ 'clean.glb': 'ours', 'edited.lua': 'they changed it' });
    const plan = await planExport([file('kept.lua', 'b')], manifest, disk, NOW);
    expect(plan.toRemove).toEqual([{ path: 'clean.glb', reason: 'orphan' }]);
    expect(plan.orphans).toEqual(['edited.lua']);
    expect(plan.toWrite.map((w) => w.file.path)).toEqual(['kept.lua']);
  });

  it('takes over exactly the files it was told it replaces, and nothing else', async () => {
    const disk = diskOf({
      'same.png': 'pixels',
      'theirs/scripts.txt': 'old items',
      'theirs/Reload.lua': 'old registrations',
      'theirs/Gameplay.lua': 'hand written',
      'collides.lua': 'not superseded',
    });
    const plan = await planExport(
      [file('same.png', 'pixels', 'g', 'none'), file('theirs/scripts.txt', 'new items'), file('collides.lua', 'ours')],
      emptyManifest('p'), disk, NOW,
      { superseded: ['theirs/scripts.txt', 'theirs/Reload.lua'] },
    );
    expect(plan.claimed).toEqual(['same.png']);
    expect(plan.replaced).toEqual(['theirs/scripts.txt']);
    expect(plan.toRemove).toEqual([{ path: 'theirs/Reload.lua', reason: 'superseded' }]);
    expect(plan.conflicts.map((c) => c.path)).toEqual(['collides.lua']);
    expect(plan.nextManifest.files['same.png']).toBeDefined();
    expect(plan.nextManifest.files['theirs/Gameplay.lua']).toBeUndefined();
  });

  it('claims nothing without a takeover, even a byte-identical file', async () => {
    const plan = await planExport([file('same.png', 'pixels', 'g', 'none')], emptyManifest('p'), diskOf({ 'same.png': 'pixels' }), NOW);
    expect(plan.conflicts.map((c) => c.path)).toEqual(['same.png']);
    expect(plan.claimed).toEqual([]);
  });

  it('drops a conflicted path from the next manifest rather than claiming it', async () => {
    const plan = await planExport([file('x.lua', 'new')], emptyManifest('p'), diskOf({ 'x.lua': 'theirs' }), NOW);
    expect(plan.nextManifest.files['x.lua']).toBeUndefined();
  });
});

describe('layout resolver', () => {
  const meta = { modId: 'MarzGuns' };

  it('places files for the repo layout with common assets', () => {
    const l = makeLayout({
      kind: 'repo', buildFolder: '42.16', mediaSplit: 'common',
      luaNamespace: 'MarzWeapons', scriptFolder: 'MarzWeapons', defaultModule: 'MarzGuns',
    }, meta.modId);
    expect(l.modInfo()).toBe('42.16/mod.info');
    expect(l.script('items/weapons.txt')).toBe('42.16/media/scripts/MarzWeapons/items/weapons.txt');
    expect(l.sharedLua('RegisterWeapons.lua')).toBe('42.16/media/lua/shared/MarzWeapons/RegisterWeapons.lua');
    expect(l.serverLua('Distribution.lua')).toBe('42.16/media/lua/server/MarzWeapons/Distribution.lua');
    expect(l.registries()).toBe('42.16/media/registries.lua');
    expect(l.animNode('actions', 'AK_Load.xml')).toBe('42.16/media/AnimSets/player/actions/AK_Load.xml');
    expect(l.animClip('Bob_AK_Load.x')).toBe('common/media/anims_X/Bob/Bob_AK_Load.x');
    expect(l.icon('AK74')).toBe('common/media/textures/Item_AK74.png');
  });

  it('nests everything under Contents/mods for the contents layout', () => {
    const l = makeLayout({
      kind: 'contents', buildFolder: '42', mediaSplit: 'common',
      luaNamespace: 'Gunsmithing', scriptFolder: 'Gunsmithing', defaultModule: 'Gunsmithing',
    }, 'Gunsmithing');
    expect(l.modInfo()).toBe('Contents/mods/Gunsmithing/42/mod.info');
    expect(l.registries()).toBe('Contents/mods/Gunsmithing/42/media/registries.lua');
    expect(l.animClip('Bob_X.x')).toBe('Contents/mods/Gunsmithing/common/media/anims_X/Bob/Bob_X.x');
    expect(l.packRoot('upload.sh')).toBe('Contents/mods/Gunsmithing/upload.sh');
  });

  it('keeps assets under the build dir when mediaSplit is build', () => {
    const l = makeLayout({
      kind: 'repo', buildFolder: '42.16', mediaSplit: 'build',
      luaNamespace: 'X', scriptFolder: 'X', defaultModule: 'X',
    }, 'X');
    expect(l.animClip('Bob_X.x')).toBe('42.16/media/anims_X/Bob/Bob_X.x');
    expect(l.model('weapons/AK.fbx')).toBe('42.16/media/models_X/weapons/AK.fbx');
  });

  it('detects both layouts from a folder listing', async () => {
    const repo = await detectLayout(async (d) => (d === ''
      ? [{ name: '42.16', kind: 'dir' as const }, { name: 'common', kind: 'dir' as const }]
      : []));
    expect(repo).toMatchObject({ kind: 'repo', buildFolder: '42.16', mediaSplit: 'common' });

    const tree: Record<string, Array<{ name: string; kind: 'file' | 'dir' }>> = {
      '': [{ name: 'Contents', kind: 'dir' }],
      'Contents': [{ name: 'mods', kind: 'dir' }],
      'Contents/mods': [{ name: 'Gunsmithing', kind: 'dir' }],
      'Contents/mods/Gunsmithing': [{ name: '42', kind: 'dir' }, { name: 'common', kind: 'dir' }],
    };
    const contents = await detectLayout(async (d) => tree[d] ?? []);
    expect(contents).toMatchObject({ kind: 'contents', buildFolder: '42', mediaSplit: 'common' });

    expect(await detectLayout(async () => [{ name: 'readme.md', kind: 'file' as const }])).toBeNull();
  });
});
