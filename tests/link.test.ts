import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, type Patch } from '@core/model/patch';
import type { AssetRecord, WeaponPackProject } from '@core/model/project';
import { cleanBaseClip } from '@core/anim/clean-base';
import { buildGripJob, buildReloadJob, digestChanges, digestJob, gripClipNames, linkJobId, type JobSources } from '@core/link/job';
import { applyLinkResult } from '@core/link/apply';
import { clipRel, decodeJob, jobFolder, jobInputsHash, LINK_VERSION, SURVIVOR_APP, type LinkJob, type LinkPresence, type LinkResult } from '@core/link/contract';
import { createStore } from '@core/model/store';
import { activeStyle, gunStages, STAGE_LABEL } from '@core/model/reload-style';
import { isAppOnlyStage } from '@core/gunworks/stat-registry';
import { parseJobId } from '../src/platform/survivor-link';
import { setActionAt } from '@core/anim/action';
import { validate } from '@core/validate/rules';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const haveInstall = fs.existsSync(ANIMS);
const readStock = (name: string) => fs.readFileSync(path.join(ANIMS, `${name}.x`), 'latin1');
const apply = (p: WeaponPackProject, patch: Patch) => applyPatch(p, patch).next;
const latin1 = (b: Uint8Array) => new TextDecoder('latin1').decode(b);
const latin1Bytes = (t: string) => Uint8Array.from(t, (c) => c.charCodeAt(0) & 0xff);

function fsDir(root: string, name = path.basename(root)): FileSystemDirectoryHandle {
  const at = (n: string) => path.join(root, n);
  return {
    kind: 'directory', name,
    async getDirectoryHandle(n: string) { if (!fs.existsSync(at(n)) || !fs.statSync(at(n)).isDirectory()) throw new Error('NotFoundError'); return fsDir(at(n), n); },
    async getFileHandle(n: string) { if (!fs.existsSync(at(n)) || !fs.statSync(at(n)).isFile()) throw new Error('NotFoundError'); return { kind: 'file', name: n, getFile: async () => new Blob([fs.readFileSync(at(n))]) }; },
    async *values() { for (const e of fs.readdirSync(root, { withFileTypes: true })) yield e.isDirectory() ? fsDir(at(e.name), e.name) : { kind: 'file', name: e.name }; },
  } as unknown as FileSystemDirectoryHandle;
}

function pack() {
  let p = emptyProject({ modId: 'TheLongDark', name: 'The Long Dark' }) as WeaponPackProject;
  const g = gunFromRecipe(recipeById('break-action')!, p, { displayName: 'TLDShotgun', round: null });
  p = apply(p, addGunPatch(g, p));
  const mesh: AssetRecord = { id: 'mesh1', kind: 'mesh', name: 'TLDShotgun', fileName: 'TLDShotgun.fbx', sha256: 'a'.repeat(64), bytes: 3, origin: 'imported' };
  const texts = new Map<string, string>();
  const ops: Patch['ops'] = [
    { op: 'set', path: ['assets', 'records', mesh.id], value: mesh },
    { op: 'set', path: ['scripts', 'models', g.model.id, 'meshAssetId'], value: mesh.id },
  ];
  for (const [stage, stock] of [['load', 'Bob_Reload_DBShotgun_Load'], ['rack', 'Bob_Reload_DBShotgun_Rack']] as const) {
    const cleaned = cleanBaseClip(stock, readStock(stock));
    texts.set(cleaned.cleanClip, cleaned.text);
    const id = `clip-${stage}`;
    ops.push({ op: 'set', path: ['assets', 'records', `clean-${stage}`], value: { id: `clean-${stage}`, kind: 'clip', name: cleaned.cleanClip, fileName: `${cleaned.cleanClip}.x`, sha256: stage.padEnd(64, '0'), bytes: 1, origin: 'generated' } });
    ops.push({ op: 'set', path: ['anims', 'clips', id], value: { id, animName: `Bob_TheLongDarkTLDShotgun_${stage}`, lengthSeconds: 1, source: { kind: 'baseDelta', baseClip: cleaned.cleanClip, baseFrom: 'cleanBase', deltas: {}, order: 'XYZ', mode: 'post' }, events: [] } });
    ops.push({ op: 'set', path: ['gunworks', 'weapons', g.fullType, 'reload', 0, 'stages', stage], value: { clipId: id, blendTime: 0.2, clipLength: 1 } });
  }
  p = apply(p, { label: 'setup', ops });
  const src = (q: WeaponPackProject): JobSources => ({
    baseText: (name) => {
      if (texts.has(name)) return texts.get(name)!;
      const rec = Object.values(q.assets.records).find((r) => r.fileName === `${name}.x`);
      return rec ? stored.get(rec.id) ?? null : null;
    },
    assetBytes: (rec) => (rec.id === 'mesh1' ? new Uint8Array([1, 2, 3]) : null),
  });
  const stored = new Map<string, string>();
  return { p, fullType: g.fullType, src, stored };
}

describe.skipIf(!haveInstall)('the Survivor Studio link', () => {
  it('sends the gun, its steps from their bases, and a script that holds the gun', () => {
    const { p, fullType, src } = pack();
    const { job, bases } = buildReloadJob(p, fullType, src(p), { revision: 1, state: null });
    expect(job.v).toBe(LINK_VERSION);
    expect(job.id).toBe(linkJobId(p, fullType, 'reload'));
    expect(job.clips.map((c) => c.label)).toEqual(['Reload', 'Rack']);
    expect(job.clips[0].base).toBe(clipRel('Bob_TheLongDarkTLDShotgun_load'));
    const load = job.files.find((f) => f.path === job.clips[0].base)!;
    expect(latin1(load.bytes)).toMatch(/AnimationSet Bob_TheLongDarkTLDShotgun_load\s*\{/);
    expect(bases.every((b) => !b.derived)).toBe(true);
    const script = latin1(job.files.find((f) => f.path.endsWith('GunworksLink.txt'))!.bytes);
    expect(script).toContain(`model ${job.gun.held}`);
    expect(script).toContain(`WeaponSprite = GunworksLink.${job.gun.held}`);
    expect(job.files.some((f) => f.path.startsWith('media/models_X/GunworksLink/') && f.path.endsWith('.fbx'))).toBe(true);
  });

  it('takes the baked clips back and reopens them from the same base with the same state', () => {
    const { p, fullType, src, stored } = pack();
    const { job, bases } = buildReloadJob(p, fullType, src(p), { revision: 1, state: null });
    const loadFile = latin1(job.files.find((f) => f.path === job.clips[0].base)!.bytes);
    const result: LinkResult = {
      type: 'result', v: LINK_VERSION, app: SURVIVOR_APP, jobId: job.id, revision: 1, basedOn: { revision: 1, inputsHash: job.inputsHash }, sentAt: 5,
      clips: [{ key: 'clip-load', animName: 'Bob_TheLongDarkTLDShotgun_load', x: loadFile, lengthSeconds: 2.1, edited: true, done: false, events: setActionAt([], true, 0.2, 'TheLongDark.TLDShotgun_Open').map((e) => ({ event: e.event, timePc: e.timePc!, value: e.value })) }],
      state: { survivor: 'opaque', keys: [1, 2] },
    };
    const record: AssetRecord = { id: 'link-1', kind: 'clip', name: 'Bob_TheLongDarkTLDShotgun_load', fileName: 'Bob_TheLongDarkTLDShotgun_load.x', sha256: 'b'.repeat(64), bytes: loadFile.length, origin: 'generated' };
    stored.set('link-1', loadFile);
    const out = applyLinkResult(p, fullType, job.id, result, [{ clip: result.clips[0], record, base: bases[0], baseRecord: null }], 9);
    expect(out.applied).toEqual(['clip-load']);
    const q = apply(p, out.patch);
    const clip = q.anims.clips['clip-load'];
    expect(clip.link).toEqual({ app: 'survivor', base: bases[0].name, assetId: 'link-1', at: 9 });
    expect(clip.source).toMatchObject({ kind: 'baseDelta', baseClip: clip.animName, baseFrom: 'mod' });
    expect(clip.events[0]).toMatchObject({ event: 'changeWeaponSprite', timePc: 0.2 });
    expect(q.gunworks.weapons[fullType].reload[0].stages.load!.clipLength).toBe(2.1);
    expect(q.links?.[job.id]?.state).toEqual(result.state);

    const again = buildReloadJob(q, fullType, src(q), { revision: 2, state: q.links![job.id].state });
    expect(again.bases[0].name).toBe(bases[0].name);
    expect(again.job.state).toEqual(result.state);
    expect(again.job.clips[0].events[0]).toMatchObject({ event: 'changeWeaponSprite', timePc: 0.2 });

    const undone = apply(q, applyPatch(p, out.patch).inverse);
    expect(undone.anims.clips['clip-load'].link).toBeUndefined();
    expect(undone.assets.records['link-1']).toBeUndefined();
  });

  it('offers exactly the moments the export understands, with the props it can show', () => {
    const { p, fullType, src } = pack();
    const openModel = { ...p.scripts.models[(p.scripts.items[fullType] as { modelId: string }).modelId], id: 'TLDShotgun_Open' };
    const roundModel = { ...openModel, id: 'Shell', attachments: {} };
    const rounds = Object.values(p.scripts.items).find((i) => i.kind === 'ammo')!;
    const q = apply(p, { label: 'open', ops: [
      { op: 'set', path: ['scripts', 'models', 'TLDShotgun_Open'], value: openModel },
      { op: 'set', path: ['scripts', 'models', 'Shell'], value: roundModel },
      { op: 'set', path: ['scripts', 'items', rounds.id, 'worldStaticModel'], value: 'Shell' },
      { op: 'set', path: ['gunworks', 'weapons', fullType, 'animatedParts'], value: { models: { open: 'TheLongDark.TLDShotgun_Open', locked: 'TheLongDark.TLDShotgun' } } },
    ] });
    const { job } = buildReloadJob(q, fullType, src(q), { revision: 1, state: null });
    const m = (event: string, value: string) => job.markers.find((x) => x.event === event && x.value === value);
    expect(m('changeWeaponSprite', 'TheLongDark.TLDShotgun_Open')).toBeTruthy();
    expect(m('changeWeaponSprite', 'original')).toBeTruthy();
    expect(m('gwSetProp', rounds.id)).toBeTruthy();
    expect(m('gwSetProp', '')).toBeTruthy();
    expect(m('gwPartToHand', rounds.id)).toBeUndefined();
    expect(job.items.map((i) => i.role).sort()).toEqual(['gun', 'open', 'round']);
    const script = latin1(job.files.find((f) => f.path.endsWith('GunworksLink.txt'))!.bytes);
    expect(script).toMatch(/model GW_Shell\s*\{[\s\S]*?attachment Bip01_Prop2/);
  });

  it('takes an open model and a round picked in Survivor Studio, and the next session carries them', () => {
    const { p, fullType, src, stored } = pack();
    const module = fullType.split('.')[0], shell = `${module}.TLDShotgun_Shell`;
    const { job, bases } = buildReloadJob(p, fullType, src(p), { revision: 1, state: null });
    const loadFile = latin1(job.files.find((f) => f.path === job.clips[0].base)!.bytes);
    const result: LinkResult = {
      type: 'result', v: LINK_VERSION, app: SURVIVOR_APP, jobId: job.id, revision: 1, basedOn: { revision: 1, inputsHash: job.inputsHash }, sentAt: 5,
      clips: [{ key: 'clip-load', animName: 'Bob_TheLongDarkTLDShotgun_load', x: loadFile, lengthSeconds: 1, edited: true, done: false, events: [
        { event: 'changeWeaponSprite', timePc: 0.1, value: `${module}.Picked_OPEN` },
        { event: 'gwSetProp', timePc: 0.4, value: shell },
        { event: 'gwSetProp', timePc: 0.6, value: '' },
        { event: 'changeWeaponSprite', timePc: 0.9, value: 'original' },
      ] }],
      state: {},
      setup: {
        open: { name: 'DoubleBarrelShotgun_Open', mesh: 'Weapons/Firearm/DoubleBarrelShotgun_Open', texture: 'Weapons/Firearm/DoubleBarrelShotgun', scale: 1 },
        props: [{ fullType: shell, label: 'Shell', model: { name: 'ShotgunShell', mesh: 'WorldItems/ShotgunShell', scale: 0.5 } }],
      },
    };
    const record: AssetRecord = { id: 'link-3', kind: 'clip', name: 'Bob_TheLongDarkTLDShotgun_load', fileName: 'Bob_TheLongDarkTLDShotgun_load.x', sha256: 'd'.repeat(64), bytes: loadFile.length, origin: 'generated' };
    stored.set('link-3', loadFile);
    const returned = [{ clip: result.clips[0], record, base: bases[0], baseRecord: null }];
    const out = applyLinkResult(p, fullType, job.id, result, returned, 1);
    expect(out.skipped).toEqual([]);
    const q = apply(p, out.patch);
    const open = q.gunworks.weapons[fullType].animatedParts?.models?.open;
    expect(open).toMatch(new RegExp(`^${module}\\.\\w+_OPEN$`));
    const openModel = q.scripts.models[open!.split('.').pop()!];
    expect(q.assets.records[openModel.meshAssetId]).toMatchObject({ origin: 'external', externalPath: 'Weapons/Firearm/DoubleBarrelShotgun_Open' });
    expect(q.anims.clips['clip-load'].events.filter((e) => e.event === 'changeWeaponSprite').map((e) => e.value)).toEqual([open, 'original']);
    expect(q.scripts.items[shell]).toMatchObject({ kind: 'reloadProp', staticModel: 'TLDShotgun_Shell', raw: { Hidden: [true] } });
    expect(q.scripts.models.TLDShotgun_Shell.scale).toBe(0.5);
    expect(q.i18n.entries.ItemName?.[shell]?.EN).toBe('Shell');

    const again = buildReloadJob(q, fullType, src(q), { revision: 2, state: null }).job;
    expect(again.items.find((i) => i.role === 'open')?.fullType).toBe(open);
    expect(again.items.some((i) => i.fullType === shell)).toBe(true);
    expect(again.markers.some((m) => m.event === 'gwSetProp' && m.value === shell)).toBe(true);

    const twice = apply(q, applyLinkResult(q, fullType, job.id, result, returned, 2).patch);
    expect(Object.keys(twice.scripts.items).filter((k) => k.endsWith('_Shell'))).toEqual([shell]);
    expect(twice.gunworks.weapons[fullType].animatedParts?.models?.open).toBe(open);
    expect(apply(q, applyPatch(p, out.patch).inverse).scripts.items[shell]).toBeUndefined();
  });

  it('a step adopted from a mod reopens from its original clip, not from the result stored under its name', () => {
    const { p: p0 } = pack();
    const fullType = Object.keys(p0.gunworks.weapons)[0];
    const anim = 'Bob_TheLongDarkTLDShotgun_rack';
    const original = readStock('Bob_Reload_DBShotgun_Rack').replace(/AnimationSet\s+\S+\s*\{/, `AnimationSet ${anim} {`);
    const texts = new Map<string, string>([['orig-rack', original]]);
    const p = apply(p0, { label: 'adopt', ops: [
      { op: 'set', path: ['assets', 'records', 'orig-rack'], value: { id: 'orig-rack', kind: 'clip', name: anim, fileName: `${anim}.x`, sha256: 'e'.repeat(64), bytes: original.length, origin: 'imported' } },
      { op: 'set', path: ['anims', 'clips', 'clip-rack', 'source'], value: { kind: 'baseDelta', baseClip: anim, baseFrom: 'mod', deltas: {}, order: 'XYZ', mode: 'post' } },
    ] });
    const src = (q: WeaponPackProject): JobSources => ({
      baseText: (name) => { let hit: string | null = null; for (const r of Object.values(q.assets.records)) if (r.fileName === `${name}.x`) hit = texts.get(r.id) ?? null; return hit; },
      assetBytes: (rec) => (rec.id === 'mesh1' ? new Uint8Array([1, 2, 3]) : null),
      originalText: (name, not) => { const r = Object.values(q.assets.records).find((x) => x.fileName === `${name}.x` && x.id !== not && !x.id.startsWith('link-')); return r ? texts.get(r.id) ?? null : null; },
    });
    const baseOf = (q: WeaponPackProject) => latin1(buildReloadJob(q, fullType, src(q), { revision: 2, state: null }).job.files.find((f) => f.path === clipRel(anim))!.bytes);
    const first = buildReloadJob(p, fullType, src(p), { revision: 1, state: null });
    const rackBase = first.bases.find((b) => b.key === 'clip-rack')!;
    expect(rackBase).toMatchObject({ name: `${anim}_gwbase`, derived: true });

    const edited = original.replace(/(\d)\.(\d)/, '$1.9');
    const result: LinkResult = { type: 'result', v: LINK_VERSION, app: SURVIVOR_APP, jobId: first.job.id, revision: 1, basedOn: { revision: 1, inputsHash: first.job.inputsHash }, sentAt: 5, clips: [{ key: 'clip-rack', animName: anim, x: edited, lengthSeconds: 1, edited: true, done: false, events: [] }], state: {} };
    const record: AssetRecord = { id: 'link-r1', kind: 'clip', name: anim, fileName: `${anim}.x`, sha256: 'f'.repeat(64), bytes: edited.length, origin: 'generated' };
    const baseRecord: AssetRecord = { id: 'gwbase-r1', kind: 'clip', name: rackBase.name, fileName: `${rackBase.name}.x`, sha256: '1'.repeat(64), bytes: rackBase.text.length, origin: 'generated' };
    texts.set('link-r1', edited); texts.set('gwbase-r1', rackBase.text);
    const q = apply(p, applyLinkResult(p, fullType, first.job.id, result, [{ clip: result.clips[0], record, base: rackBase, baseRecord }], 1).patch);
    expect(q.anims.clips['clip-rack'].link?.base).toBe(`${anim}_gwbase`);
    expect(baseOf(q)).toBe(original);

    const legacy = apply(q, { label: 'legacy', ops: [{ op: 'set', path: ['anims', 'clips', 'clip-rack', 'link', 'base'], value: anim }] });
    expect(baseOf(legacy)).toBe(original);
  });

  it('a palm socket set in Survivor Studio lands on the prop model, for a new prop and one the pack has', () => {
    const { p: p0, fullType, src } = pack();
    const module = fullType.split('.')[0], shell = `${module}.TLDShotgun_Shell`;
    const roundModel = { ...p0.scripts.models[(p0.scripts.items[fullType] as { modelId: string }).modelId], id: 'OwnShell', attachments: {} };
    const rounds = Object.values(p0.scripts.items).find((i) => i.kind === 'ammo')!;
    const p = apply(p0, { label: 'round model', ops: [
      { op: 'set', path: ['scripts', 'models', 'OwnShell'], value: roundModel },
      { op: 'set', path: ['scripts', 'items', rounds.id, 'staticModel'], value: 'OwnShell' },
    ] });
    const { job } = buildReloadJob(p, fullType, src(p), { revision: 1, state: null });
    const result: LinkResult = {
      type: 'result', v: LINK_VERSION, app: SURVIVOR_APP, jobId: job.id, revision: 1, basedOn: { revision: 1, inputsHash: job.inputsHash }, sentAt: 5, clips: [], state: {},
      setup: {
        props: [{ fullType: shell, label: 'Shell', model: { name: 'ShotgunShell', mesh: 'WorldItems/ShotgunShell' } }],
        palm: { [shell]: { offset: [0.04, 0.01, -0.02], rotate: [0, 90, 0] }, [rounds.id]: { offset: [0.03, 0, 0], rotate: [0, 0, 45] }, 'Base.Nothing': { offset: [0, 0, 0], rotate: [0, 0, 0] } },
      },
    };
    const out = applyLinkResult(p, fullType, job.id, result, [], 1);
    expect(out.skipped.map((s) => s.key)).toEqual(['Base.Nothing']);
    const q = apply(p, out.patch);
    expect(q.scripts.models.TLDShotgun_Shell.attachments.GunworksReloadHand).toEqual({ offset: [0.04, 0.01, -0.02], rotate: [0, 90, 0] });
    expect(q.scripts.models.OwnShell.attachments.GunworksReloadHand).toEqual({ offset: [0.03, 0, 0], rotate: [0, 0, 45] });
    const script = latin1(buildReloadJob(q, fullType, src(q), { revision: 2, state: null }).job.files.find((f) => f.path.endsWith('GunworksLink.txt'))!.bytes);
    expect(script).toMatch(/model GW_OwnShell\s*\{[\s\S]*?attachment GunworksReloadHand/);
  });

  it('events Survivor Studio returns on the first or last frame come back as Start and End, so the step can finish', () => {
    const { p, fullType, src } = pack();
    const { job, bases } = buildReloadJob(p, fullType, src(p), { revision: 1, state: null });
    const x = latin1(job.files.find((f) => f.path === job.clips[0].base)!.bytes);
    const result: LinkResult = { type: 'result', v: LINK_VERSION, app: SURVIVOR_APP, jobId: job.id, revision: 1, basedOn: { revision: 1, inputsHash: job.inputsHash }, sentAt: 5, state: {},
      clips: [{ key: 'clip-load', animName: 'Bob_TheLongDarkTLDShotgun_load', x, lengthSeconds: 1, edited: true, done: false, events: [{ event: 'loadFinished', timePc: 1 }, { event: 'gwSetProp', timePc: 0, value: 'X.Y' }, { event: 'gwSetProp', timePc: 0.5 }] }] };
    const record: AssetRecord = { id: 'link-e', kind: 'clip', name: 'Bob_TheLongDarkTLDShotgun_load', fileName: 'Bob_TheLongDarkTLDShotgun_load.x', sha256: '9'.repeat(64), bytes: x.length, origin: 'generated' };
    const q = apply(p, applyLinkResult(p, fullType, job.id, result, [{ clip: result.clips[0], record, base: bases[0], baseRecord: null }], 1).patch);
    expect(q.anims.clips['clip-load'].events).toEqual([{ event: 'loadFinished', time: 'End' }, { event: 'gwSetProp', time: 'Start', value: 'X.Y' }, { event: 'gwSetProp', timePc: 0.5 }]);
    expect(validate(apply(p, { label: 'old link data', ops: [{ op: 'set', path: ['anims', 'clips', 'clip-load', 'events'], value: [{ event: 'loadFinished', timePc: 1 }] }] })).filter((f) => f.rule === 'GW006')).toEqual([]);
  });

  it('an unchanged step is left alone', () => {
    const { p, fullType, src } = pack();
    const { job, bases } = buildReloadJob(p, fullType, src(p), { revision: 1, state: null });
    const result: LinkResult = { type: 'result', v: LINK_VERSION, app: SURVIVOR_APP, jobId: job.id, revision: 1, basedOn: { revision: 1, inputsHash: job.inputsHash }, sentAt: 5, clips: [{ key: 'clip-rack', animName: 'Bob_TheLongDarkTLDShotgun_rack', x: '', lengthSeconds: 1, edited: false, done: false, events: [] }], state: {} };
    const record: AssetRecord = { id: 'link-2', kind: 'clip', name: 'x', fileName: 'x.x', sha256: 'c'.repeat(64), bytes: 0, origin: 'generated' };
    const out = applyLinkResult(p, fullType, job.id, result, [{ clip: result.clips[0], record, base: bases[1], baseRecord: null }], 1);
    expect(out.applied).toEqual([]);
    expect(apply(p, out.patch).anims.clips['clip-rack'].link).toBeUndefined();
  });

  it('an unedited result never replaces a step already brought back, but its events still land', () => {
    const { p, fullType, src, stored } = pack();
    const { job, bases } = buildReloadJob(p, fullType, src(p), { revision: 1, state: null });
    const loadFile = latin1(job.files.find((f) => f.path === job.clips[0].base)!.bytes);
    const first: LinkResult = { type: 'result', v: LINK_VERSION, app: SURVIVOR_APP, jobId: job.id, revision: 1, basedOn: { revision: 1, inputsHash: job.inputsHash }, sentAt: 5, clips: [{ key: 'clip-load', animName: 'Bob_TheLongDarkTLDShotgun_load', x: loadFile, lengthSeconds: 2.1, edited: true, done: false, events: [] }], state: {} };
    const rec1: AssetRecord = { id: 'link-1', kind: 'clip', name: 'Bob_TheLongDarkTLDShotgun_load', fileName: 'Bob_TheLongDarkTLDShotgun_load.x', sha256: 'b'.repeat(64), bytes: loadFile.length, origin: 'generated' };
    stored.set('link-1', loadFile);
    const q = apply(p, applyLinkResult(p, fullType, job.id, first, [{ clip: first.clips[0], record: rec1, base: bases[0], baseRecord: null }], 9).patch);

    const events = setActionAt([], true, 0.4, 'TheLongDark.TLDShotgun_Open').map((e) => ({ event: e.event, timePc: e.timePc!, value: e.value }));
    const second: LinkResult = { ...first, revision: 2, clips: [{ ...first.clips[0], x: 'base text', lengthSeconds: 1, edited: false, events }] };
    const rec2: AssetRecord = { ...rec1, id: 'link-2', sha256: 'd'.repeat(64) };
    const out = applyLinkResult(q, fullType, job.id, second, [{ clip: second.clips[0], record: rec2, base: bases[0], baseRecord: null }], 10);
    const r = apply(q, out.patch);
    expect(r.anims.clips['clip-load'].link?.assetId).toBe('link-1');
    expect(r.assets.records['link-1']).toBeDefined();
    expect(r.assets.records['link-2']).toBeUndefined();
    expect(r.anims.clips['clip-load'].lengthSeconds).toBe(2.1);
    expect(r.anims.clips['clip-load'].events[0]).toMatchObject({ event: 'changeWeaponSprite', timePc: 0.4 });
  });

  it('a grip goes as its whole set, and only the clips that came back changed join the pack', () => {
    const { p, fullType, src, stored } = pack();
    const animId = 'TheLongDarkTLDShotgunGrip', setId = 'grip-thelongdarktldshotgungrip';
    const q = apply(p, { label: 'grip', ops: [
      { op: 'set', path: ['anims', 'gripSets', setId], value: { id: setId, namePrefix: animId.toLowerCase(), animId, variable: 'GunworksGripAnim', priority: 10, clipIds: [], gripClass: 'Shotgun', allClips: false } },
      { op: 'set', path: ['gunworks', 'weapons', fullType, 'grip'], value: [{ id: setId, animId, setId }] },
    ] });
    const { job, bases } = buildGripJob(q, fullType, { ...src(q), stockText: (n) => { try { return readStock(n); } catch { return null; } } }, { revision: 1, state: null });
    expect(job.task).toBe('grip');
    expect(job.clips.length).toBeGreaterThan(10);
    expect(job.clips.every((c) => c.key.startsWith('grip:') && c.replaces && c.group)).toBe(true);
    const first = job.clips[0];
    const names = gripClipNames(animId, first.replaces!);
    expect(first.animName).toBe(names.animName);
    const file = latin1(job.files.find((f) => f.path === first.base)!.bytes);
    expect(file).toContain(`AnimationSet ${names.animName}`);
    const result: LinkResult = { type: 'result', v: LINK_VERSION, app: SURVIVOR_APP, jobId: job.id, revision: 1, basedOn: { revision: 1, inputsHash: job.inputsHash }, sentAt: 1, state: { s: 1 },
      clips: job.clips.slice(0, 2).map((c, i) => ({ key: c.key, animName: c.animName, x: file, lengthSeconds: 1.5, edited: i === 0, done: false, events: [] })) };
    const rec = (id: string): AssetRecord => ({ id, kind: 'clip', name: id, fileName: `${id}.x`, sha256: id.padEnd(64, '0'), bytes: 1, origin: 'generated' });
    const out = applyLinkResult(q, fullType, job.id, result, result.clips.map((c, i) => ({
      clip: c, record: rec(`link${i}`), base: bases[i], baseRecord: { ...rec(`base${i}`), fileName: `${bases[i].name}.x` },
      create: { ...gripClipNames(animId, job.clips[i].replaces!), gripClip: job.clips[i].replaces!, setId },
    })), 3);
    const next = apply(q, out.patch);
    stored.set('base0', bases[0].text);
    expect(next.anims.gripSets[setId].clipIds).toEqual([names.clipId]);
    expect(next.anims.clips[names.clipId]).toMatchObject({ gripClip: first.replaces, animName: names.animName, link: { base: bases[0].name, assetId: 'link0' } });
    expect(next.assets.records.base0).toBeTruthy();
    expect(next.anims.clips[gripClipNames(animId, job.clips[1].replaces!).clipId]).toBeUndefined();
    const again = buildGripJob(next, fullType, { ...src(next), stockText: (n) => { try { return readStock(n); } catch { return null; } } }, { revision: 2, state: { s: 1 } });
    expect(again.job.clips[0].key).toBe(names.clipId);
  });

  it('a part grip is its own job, and sends the part mounted the way the gun mounts it', () => {
    const { p, fullType, src } = pack();
    const part = `${fullType.split('.')[0]}.AngledGrip`;
    const base = { animId: 'TLDGrip', setId: 'grip-base' }, withPart = { animId: 'TLDAngledGripGrip', setId: 'grip-angled' };
    const set = (s: { animId: string; setId: string }) => ({ op: 'set' as const, path: ['anims', 'gripSets', s.setId], value: { id: s.setId, namePrefix: s.animId, animId: s.animId, variable: 'GunworksGripAnim', priority: 10, clipIds: [], gripClass: 'Shotgun', allClips: false } });
    const q = apply(p, { label: 'part grip', ops: [
      { op: 'set', path: ['assets', 'records', 'mesh2'], value: { id: 'mesh2', kind: 'mesh', name: 'AngledGrip', fileName: 'AngledGrip.fbx', sha256: 'e'.repeat(64), bytes: 1, origin: 'external', externalPath: 'weapons/AngledGrip.fbx' } },
      { op: 'set', path: ['scripts', 'models', 'AngledGripModel'], value: { id: 'AngledGripModel', meshAssetId: 'mesh2', scale: 1, isStatic: true, attachments: { foregrip: { offset: [0, 0, 0], rotate: [0, 0, 0] } } } },
      { op: 'set', path: ['scripts', 'items', part], value: { id: part, fullType: part, module: part.split('.')[0], name: 'AngledGrip', kind: 'weaponPart', displayName: 'Angled Grip', raw: {} } },
      { op: 'set', path: ['scripts', 'items', fullType, 'attachments'], value: [{ id: 's1', partType: 'Foregrip', attachmentNameSelf: 'foregrip', attachmentNameParent: 'foregrip', parts: [{ itemFullType: 'AngledGrip', modelId: 'AngledGripModel' }] }] },
      set(base), set(withPart),
      { op: 'set', path: ['gunworks', 'weapons', fullType, 'grip'], value: [{ id: base.setId, ...base }, { id: withPart.setId, ...withPart, when: { attach: part, present: true } }] },
    ] });
    const sources = { ...src(q), stockText: (n: string) => { try { return readStock(n); } catch { return null; } } };
    const plain = buildGripJob(q, fullType, sources, { revision: 1, state: null }).job;
    expect(plain.id).toBe(linkJobId(q, fullType, 'grip'));
    expect(plain.items.map((i) => i.role)).toEqual(['gun']);

    const { job, setId } = buildGripJob(q, fullType, sources, { revision: 1, state: null, variant: withPart.setId });
    expect(setId).toBe(withPart.setId);
    expect(job.id).not.toBe(plain.id);
    expect(parseJobId(job.id)).toMatchObject({ fullType, task: 'grip', variant: withPart.setId });
    expect(parseJobId(plain.id)).toMatchObject({ fullType, task: 'grip', variant: null });
    expect(job.title).toContain('Angled Grip');
    const item = job.items.find((i) => i.role === 'part')!;
    expect(item).toMatchObject({ fullType: part, held: 'GW_AngledGripModel' });
    const script = latin1(job.files.find((f) => f.path.endsWith('GunworksLink.txt'))!.bytes);
    expect(script).toContain(`ModelWeaponPart = ${part} GunworksLink.GW_AngledGripModel foregrip foregrip,`);
    expect(script).toContain('model GW_AngledGripModel');
    expect(job.inputsHash).not.toBe(plain.inputsHash);
  });
});

describe.skipIf(!haveInstall)('link v2: what Gunworks owns, hashed', () => {
  it('a job keeps its hash across sends, state and Survivor-owned fields, and loses it when a base changes', () => {
    const { p, fullType, src } = pack();
    const a = buildReloadJob(p, fullType, src(p), { revision: 1, state: null }).job;
    const b = buildReloadJob(p, fullType, src(p), { revision: 7, state: { any: 1 } }).job;
    expect(a.inputsHash).toMatch(/^[0-9a-f]{16}$/);
    expect(b.inputsHash).toBe(a.inputsHash);
    const withEvents = { ...a, clips: a.clips.map((c) => ({ ...c, events: [{ event: 'gwSetProp', timePc: 0.5, value: 'x' }], done: true })) };
    expect(jobInputsHash(withEvents)).toBe(a.inputsHash);
    const switched = { ...a, files: a.files.map((f) => (f.path === a.clips[1].base ? { ...f, bytes: new Uint8Array([...f.bytes, 32]) } : f)) };
    expect(jobInputsHash(switched)).not.toBe(a.inputsHash);
    expect(digestChanges(digestJob(a), digestJob(switched))).toEqual(['Rack: starts from a different animation now']);
    expect(digestChanges(digestJob({ ...a, clips: a.clips.slice(0, 1) }), digestJob(a))).toEqual(['Rack: new since you sent it']);
  });

  it('bringing work back leaves the hash alone, so a second send from the same session is not stale', () => {
    const { p, fullType, src, stored } = pack();
    const { job, bases } = buildReloadJob(p, fullType, src(p), { revision: 1, state: null });
    const loadFile = latin1(job.files.find((f) => f.path === job.clips[0].base)!.bytes);
    const result: LinkResult = {
      type: 'result', v: LINK_VERSION, app: SURVIVOR_APP, jobId: job.id, revision: 1, basedOn: { revision: 1, inputsHash: job.inputsHash }, sentAt: 5,
      clips: [{ key: 'clip-load', animName: 'Bob_TheLongDarkTLDShotgun_load', x: loadFile, lengthSeconds: 2, edited: true, done: false, events: [] }], state: {},
      setup: { open: { name: 'Shotgun_Open', mesh: 'Weapons/Firearm/Shotgun_Open' } },
    };
    const record: AssetRecord = { id: 'link-1', kind: 'clip', name: 'Bob_TheLongDarkTLDShotgun_load', fileName: 'Bob_TheLongDarkTLDShotgun_load.x', sha256: 'b'.repeat(64), bytes: loadFile.length, origin: 'generated' };
    stored.set('link-1', loadFile);
    const q = apply(p, applyLinkResult(p, fullType, job.id, result, [{ clip: result.clips[0], record, base: bases[0], baseRecord: null }], 9).patch);
    expect(buildReloadJob(q, fullType, src(q), { revision: 2, state: null }).job.inputsHash).toBe(job.inputsHash);
  });

  it('a step comes back done or not done, whichever Survivor Studio says', () => {
    const { p, fullType, src } = pack();
    const { job, bases } = buildReloadJob(p, fullType, src(p), { revision: 1, state: null });
    const x = latin1(job.files.find((f) => f.path === job.clips[0].base)!.bytes);
    const result: LinkResult = {
      type: 'result', v: LINK_VERSION, app: SURVIVOR_APP, jobId: job.id, revision: 1, basedOn: { revision: 1, inputsHash: job.inputsHash }, sentAt: 5,
      clips: [{ key: 'clip-load', animName: 'Bob_TheLongDarkTLDShotgun_load', x, lengthSeconds: 2, edited: true, done: false, events: [] }], state: {},
    };
    const record: AssetRecord = { id: 'link-1', kind: 'clip', name: 'n', fileName: 'Bob_TheLongDarkTLDShotgun_load.x', sha256: 'b'.repeat(64), bytes: 1, origin: 'generated' };
    const q = apply(p, applyLinkResult(p, fullType, job.id, result, [{ clip: result.clips[0], record, base: bases[0], baseRecord: null }], 9).patch);
    expect(q.anims.clips['clip-load'].done).toBeFalsy();
    expect(q.anims.clips['clip-rack'].done).toBeFalsy();
    const done = apply(p, applyLinkResult(p, fullType, job.id, result, [{ clip: { ...result.clips[0], done: true }, record, base: bases[0], baseRecord: null }], 9).patch);
    expect(done.anims.clips['clip-load'].done).toBe(true);
  });

  it('reads a job id back into its project, gun and task', () => {
    expect(parseJobId('p-1:TheLongDark.TLDShotgun:grip')).toEqual({ projectId: 'p-1', fullType: 'TheLongDark.TLDShotgun', task: 'grip', variant: null });
    expect(parseJobId('p-1:TheLongDark.TLDShotgun:grip:grip-x')).toEqual({ projectId: 'p-1', fullType: 'TheLongDark.TLDShotgun', task: 'grip', variant: 'grip-x' });
    expect(parseJobId('nonsense')).toBeNull();
  });
});

describe('link v2: the two contract files stay the same', () => {
  const other = path.join(process.env.SURVIVOR_REPO || 'C:/dev/pz-icon-maker', 'web/src/link/contract.ts');
  it.skipIf(!fs.existsSync(other))('matches Survivor Studio\'s copy apart from comments and whitespace', () => {
    const code = (f: string) => ts.createPrinter({ removeComments: true })
      .printFile(ts.createSourceFile(f, fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'), ts.ScriptTarget.Latest));
    expect(code(other)).toBe(code(path.join(__dirname, '../core/link/contract.ts')));
  });
});

function fakeDesktop() {
  const files = new Map<string, { text: string; mtime: number }>();
  let clock = 1000;
  const opened: string[] = [];
  const put = (p: string, text: string) => { files.set(p, { text, mtime: ++clock }); };
  const d = {
    linkDir: async () => '/link',
    survivorApp: async () => 'survivor.exe',
    openUrl: async (u: string) => { opened.push(u); },
    writeFile: async (p: string, b: Uint8Array) => { put(p, new TextDecoder().decode(b)); return p; },
    readText: async (p: string) => { const f = files.get(p); if (!f) throw new Error(`no ${p}`); return f.text; },
    stat: async (p: string) => { const f = files.get(p); return f ? { mtimeMs: f.mtime, size: f.text.length, isDir: false } : null; },
    readDir: async (p: string) => [...new Set([...files.keys()].filter((k) => k.startsWith(`${p}/`)).map((k) => k.slice(p.length + 1).split('/')[0]))].map((name) => ({ name, dir: true })),
  };
  return { d, files, opened, put };
}

describe.skipIf(!haveInstall)('link v2: the Gunworks session', () => {
  type Mod = typeof import('../src/platform/survivor-link');
  type Session = ReturnType<Mod['survivorSession']>;
  let mod: Mod;
  const fake = fakeDesktop();
  const mem = new Map<string, string>();
  beforeAll(async () => {
    vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); }, removeItem: (k: string) => { mem.delete(k); } });
    vi.stubGlobal('window', { addEventListener: () => {}, setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {}, pzDesktop: fake.d });
    mod = await import('../src/platform/survivor-link');
  });
  afterAll(() => { vi.unstubAllGlobals(); });

  async function host() {
    const { rememberImported } = await import('../src/platform/asset-store');
    const { buildStageClip } = await import('../src/platform/build-clip');
    const made = pack(), fullType = made.fullType;
    let p = made.p;
    rememberImported('a'.repeat(64), new Uint8Array([1, 2, 3]));
    for (const r of Object.values(p.assets.records)) {
      const text = r.kind === 'clip' ? made.src(p).baseText(r.name) : null;
      if (text) rememberImported(r.sha256, latin1Bytes(text));
    }
    const profile = p.gunworks.weapons[fullType].reload[0];
    const all = gunStages(p, fullType);
    for (const stage of [...all.filter((s) => isAppOnlyStage(profile.archetype, s)), ...(activeStyle(profile)?.stages ?? [])]) {
      if (!all.includes(stage) || p.gunworks.weapons[fullType].reload[0].stages[stage]) continue;
      p = apply(p, (await buildStageClip(p, fullType, stage, async (n) => { try { return readStock(n); } catch { return null; } })).patch);
    }
    const store = createStore<WeaponPackProject>(p);
    const s = mod.survivorSession();
    s.setHost({ store, dispatch: (x) => store.dispatch(x), install: null });
    return { s, store, fullType, jobId: linkJobId(p, fullType, 'reload') };
  }
  const check = (s: Session) => (s as unknown as { check(d: unknown): Promise<void> }).check(fake.d);
  const folder = (jobId: string) => `/link/${jobFolder(jobId)}`;
  const resultFor = (job: LinkJob, basedOn: string, sentAt: number): LinkResult => {
    const x = latin1(job.files.find((f) => f.path === job.clips[0].base)!.bytes);
    return {
      type: 'result', v: LINK_VERSION, app: SURVIVOR_APP, jobId: job.id, revision: job.revision, basedOn: { revision: job.revision, inputsHash: basedOn }, sentAt,
      clips: [{ key: job.clips[0].key, animName: job.clips[0].animName, x, lengthSeconds: 1.5, edited: true, done: false, events: [] }], state: { n: sentAt },
    };
  };
  const readJob = (jobId: string) => decodeJob(fake.files.get(`${folder(jobId)}/job.json`)!.text)!;

  it('every send goes out with a new revision, and a result based on the sent job applies and is answered', async () => {
    const { s, store, fullType, jobId } = await host();
    await s.start(await mod.prepareReloadJob(store, fullType, null), fullType);
    expect(readJob(jobId).revision).toBe(1);
    expect(fake.opened.at(-1)).toBe(`pz-survivor-studio://gunworks/${jobFolder(jobId)}`);
    await s.start(await mod.prepareReloadJob(store, fullType, null), fullType);
    const job = readJob(jobId);
    expect(job.revision).toBe(2);
    expect(s.jobs.get(jobId)).toMatchObject({ revision: 2, out: true, survivor: 'out' });

    fake.put(`${folder(jobId)}/result.json`, JSON.stringify(resultFor(job, job.inputsHash, 11)));
    await check(s);
    expect(store.get().anims.clips['clip-load'].link).toBeTruthy();
    expect(store.get().anims.clips['clip-load'].done).toBeFalsy();
    expect(JSON.parse(fake.files.get(`${folder(jobId)}/applied.json`)!.text)).toMatchObject({ revision: 2, sentAt: 11, applied: 1 });
    expect(mod.jobState(s.jobs.get(jobId)!)).toEqual({ state: 'applied', reason: undefined });
    expect(s.canUndo(jobId)).toBe(true);
    s.undo(jobId);
    expect(store.get().anims.clips['clip-load'].link).toBeUndefined();
  });

  it('sends the steps still on the game animation too, and keeps only the ones that come back with work', async () => {
    const { s, store, fullType, jobId } = await host();
    const install = fsDir(INSTALL);
    s.setHost({ store, dispatch: (x) => store.dispatch(x), install });
    const before = store.get().gunworks.weapons[fullType].reload[0].stages;
    const job = await mod.prepareReloadJob(store, fullType, install);
    const extra = gunStages(store.get(), fullType).filter((st) => !before[st]);
    expect(extra.length).toBeGreaterThan(0);
    expect(job.clips.map((c) => c.label)).toEqual(expect.arrayContaining(extra.map((st) => STAGE_LABEL[st])));
    await s.start(job, fullType);
    const sent = readJob(jobId), picked = sent.clips.find((c) => c.label === STAGE_LABEL[extra[0]])!;
    const x = latin1(sent.files.find((f) => f.path === picked.base)!.bytes);
    fake.put(`${folder(jobId)}/result.json`, JSON.stringify({
      type: 'result', v: LINK_VERSION, app: SURVIVOR_APP, jobId, revision: sent.revision, basedOn: { revision: sent.revision, inputsHash: sent.inputsHash }, sentAt: 51,
      clips: sent.clips.map((c) => ({ key: c.key, animName: c.animName, x: c === picked ? x : undefined, lengthSeconds: 1, edited: c === picked, done: false, events: [] })), state: { n: 51 },
    }));
    await check(s);
    const now = store.get().gunworks.weapons[fullType].reload[0].stages;
    expect(now[extra[0]]?.clipId).toBe(picked.key);
    expect(store.get().anims.clips[picked.key]?.link).toBeTruthy();
    for (const st of extra.slice(1)) expect(now[st]).toBeUndefined();
    expect(now.load).toEqual(before.load);
  });

  it('a result based on something Gunworks has since changed is held until Apply anyway', async () => {
    const { s, store, fullType, jobId } = await host();
    await s.start(await mod.prepareReloadJob(store, fullType, null), fullType);
    const job = readJob(jobId);
    fake.put(`${folder(jobId)}/result.json`, JSON.stringify(resultFor(job, 'not-what-was-sent', 21)));
    await check(s);
    expect(store.get().anims.clips['clip-load'].link).toBeUndefined();
    expect(mod.jobState(s.jobs.get(jobId)!)).toEqual({ state: 'attention', reason: 'Changed here since you sent it' });
    expect(JSON.parse(fake.files.get(`${folder(jobId)}/applied.json`)!.text).problem).toMatch(/changed in Gunworks Studio since it was sent/);
    await s.applyAnyway(jobId);
    expect(store.get().anims.clips['clip-load'].link).toBeTruthy();
    expect(s.jobs.get(jobId)!.held).toBeUndefined();
  });

  it('Survivor owns the animation side while a job is out, until it closes or is taken back', async () => {
    const { s, store, fullType, jobId } = await host();
    await s.start(await mod.prepareReloadJob(store, fullType, null), fullType);
    const job = readJob(jobId);
    expect(s.jobs.get(jobId)!.out).toBe(true);
    const presence = (type: LinkPresence['type'], state: LinkPresence['state']): LinkPresence => ({ type, v: LINK_VERSION, app: SURVIVOR_APP, jobId, revision: job.revision, state, at: Date.now() });
    fake.put(`${folder(jobId)}/status.json`, JSON.stringify(presence('heartbeat', 'unsent')));
    await check(s);
    expect(mod.jobState(s.jobs.get(jobId)!).state).toBe('unsent');
    fake.put(`${folder(jobId)}/status.json`, JSON.stringify(presence('closed', 'unsent')));
    await check(s);
    expect(s.jobs.get(jobId)!.out).toBe(false);
    expect(mod.jobState(s.jobs.get(jobId)!).reason).toMatch(/closed with unsent changes/);

    await s.start(await mod.prepareReloadJob(store, fullType, null), fullType);
    s.takeBack(jobId);
    expect(s.jobs.get(jobId)).toMatchObject({ out: false, takenBack: true });
    const again = readJob(jobId);
    fake.put(`${folder(jobId)}/result.json`, JSON.stringify(resultFor(again, again.inputsHash, 31)));
    await check(s);
    expect(s.jobs.get(jobId)!.held?.changes).toEqual(['You took this back in Gunworks']);
    expect(store.get().anims.clips['clip-load'].link).toBeUndefined();
  });

  it('on launch, work Survivor sent while Gunworks was closed is offered and brought in', async () => {
    const { s, store, fullType, jobId } = await host();
    const job = await mod.prepareReloadJob(store, fullType, null);
    const dir = folder(jobId);
    fake.files.delete(`${dir}/applied.json`);
    fake.put(`${dir}/result.json`, JSON.stringify(resultFor(job, job.inputsHash, 41)));
    fake.put('/link/other_project_x_reload/result.json', JSON.stringify({ ...resultFor(job, job.inputsHash, 42), jobId: 'other:X.Y:reload' }));
    await s.scanInbox();
    expect(s.inbox.map((i) => i.jobId)).toEqual([jobId]);
    await s.bringIn(jobId);
    expect(store.get().anims.clips['clip-load'].link).toBeTruthy();
    expect(s.inbox).toEqual([]);
    await s.scanInbox();
    expect(s.inbox).toEqual([]);
  });
});
