import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildFromReload, buildStageClip, BuildClipError } from '../src/platform/build-clip';
import { gameAnimationPatch } from '@core/model/reload-style';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import { validate } from '@core/validate/rules';
import { planFiles } from '@core/emit/plan';
import {
  bindProjectSource, bytesMap, cachedBytes, ensureAllAssets, resetAssetCache, saveSources,
} from '../src/platform/asset-store';
import type { OutputSink } from '@core/io/sink';
import { baseClipReader } from '../src/platform/export';
import type { WeaponPackProject } from '@core/model/project';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const haveInstall = fs.existsSync(ANIMS);

const readStock = async (name: string): Promise<string | null> => {
  const f = path.join(ANIMS, `${name}.x`);
  return fs.existsSync(f) ? fs.readFileSync(f, 'latin1') : null;
};

const RIFLE_LOAD_SECONDS = rifleLoadSeconds();
function rifleLoadSeconds(): number {
  const t = fs.readFileSync(path.join(ANIMS, 'Bob_Reload_Rifle_Load.x'), 'latin1');
  const tps = Number(/AnimTicksPerSecond\s*\{\s*([0-9.]+)/.exec(t)?.[1] ?? 4800);
  const keys = [...t.matchAll(/^\s*(\d+);\s*\d+;/gm)].map((m) => Number(m[1]));
  return (Math.max(...keys) - Math.min(...keys)) / tps;
}

function memorySink(): OutputSink {
  const files = new Map<string, Uint8Array>();
  return {
    label: 'memory',
    async writeFile(path: string, bytes: Uint8Array) { files.set(path, bytes); },
    async readFile(path: string) { return files.get(path) ?? null; },
    async listFiles() { return [...files.keys()]; },
    async deleteFile(path: string) { files.delete(path); },
  } as unknown as OutputSink;
}

function pack(recipeId = 'assault-rifle', name = 'AK 74') {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns' });
  const g = gunFromRecipe(recipeById(recipeId)!, p, { displayName: name });
  p = applyPatch(p, addGunPatch(g, p)).next;
  return { project: p, fullType: g.fullType };
}

describe('refusals', () => {
  it('says what to do when the game install is not connected', () => {
    const { project, fullType } = pack();
    return expect(buildStageClip(project, fullType, 'load', async () => null))
      .rejects.toThrow(/Connect the game folder/);
  });

  it('refuses a gun with no reload profile', () => {
    const p = emptyProject({ modId: 'X', name: 'X' });
    return expect(buildStageClip(p, 'X.Nope', 'load', readStock)).rejects.toThrow(BuildClipError);
  });
});

describe.skipIf(!haveInstall)('building on a real vanilla clip', () => {
  const build = async (recipeId = 'assault-rifle', stage: 'load' | 'rack' = 'load') => {
    const { project, fullType } = pack(recipeId);
    const built = await buildStageClip(project, fullType, stage, readStock);
    return { next: applyPatch(project, built.patch).next as WeaponPackProject, built, fullType };
  };

  it('defaults to the base clip the archetype normally uses', async () => {
    const { next } = await build();
    const clip = Object.values(next.anims.clips)[0];
    expect(clip.source.kind).toBe('baseDelta');
    expect((clip.source as { baseClip: string }).baseClip).toBe('Bob_Reload_Rifle_Load_afclean');
  });

  it('builds on the CLEANED copy, not the stock clip', async () => {
    const { next } = await build();
    const clip = Object.values(next.anims.clips)[0];
    expect((clip.source as { baseFrom: string }).baseFrom).toBe('cleanBase');
  });

  it('ships the cleaned copy as an asset, so a re-bake has its source', async () => {
    const { next } = await build();
    const rec = Object.values(next.assets.records).find((r) => r.kind === 'clip');
    expect(rec).toBeTruthy();
    expect(rec!.fileName).toMatch(/_afclean\.x$/);
    expect(cachedBytes(rec!.sha256)).toBeTruthy();
  });

  it('names the clip after the pack and the gun, so two packs cannot collide', async () => {
    const { built } = await build();
    expect(built.animName).toBe('Bob_TestGunsAK74_load');
  });

  it('takes the length from the file rather than guessing', async () => {
    const { next, fullType } = await build();
    const stage = next.gunworks.weapons[fullType].reload[0].stages.load!;
    expect(stage.clipLength).toBeCloseTo(RIFLE_LOAD_SECONDS, 3);
    expect(stage.clipLength).not.toBe(1);
    expect(stage.clipLength).toBe(Object.values(next.anims.clips)[0].lengthSeconds);
  });

  it('measures every archetype default off the file, never the fallback', async () => {
    const rifle = await build('assault-rifle');
    const shotgun = await build('pump-shotgun');
    const a = Object.values(rifle.next.anims.clips)[0].lengthSeconds;
    const b = Object.values(shotgun.next.anims.clips)[0].lengthSeconds;
    expect(a).not.toBe(1);
    expect(b).not.toBe(1);
    expect(a).not.toBe(b);
  });

  it('gives the profile an animId when it has none', async () => {
    const { next, fullType } = await build();
    expect(next.gunworks.weapons[fullType].reload[0].animId).toBe('TestGunsAK74');
  });

  it('is one patch, so building a step is one undo', async () => {
    const { project, fullType } = pack();
    const built = await buildStageClip(project, fullType, 'load', readStock);
    const { next, inverse } = applyPatch(project, built.patch);
    expect(Object.keys(next.anims.clips)).toHaveLength(1);
    const back = applyPatch(next, inverse).next;
    expect(Object.keys(back.anims.clips)).toHaveLength(0);
  });

  it('leaves the project in a state the export can actually ship', async () => {
    const { next } = await build();
    const { files } = planFiles(next, { baseClips: baseClipReader(next, bytesMap()) });

    const clip = files.find((f) => f.path.endsWith('Bob_TestGunsAK74_load.glb'));
    const node = files.find((f) => f.path.endsWith('TestGunsAK74_Load.xml'));
    expect(clip).toBeTruthy();
    expect(node).toBeTruthy();
    expect(new TextDecoder().decode(node!.bytes)).toContain('<m_AnimName>Bob_TestGunsAK74_load</m_AnimName>');
  });

  it('survives a save and a reopen, so the export still has its base', async () => {
    const { next } = await build();
    const sink = memorySink();
    await saveSources(sink, next);

    resetAssetCache();
    bindProjectSource(sink);
    await ensureAllAssets(next);

    const { files, notes } = planFiles(next, { baseClips: baseClipReader(next, bytesMap()) });
    expect(files.some((f) => f.path.endsWith('Bob_TestGunsAK74_load.glb'))).toBe(true);
    expect(notes.join(' ')).not.toMatch(/T-pose/);
  });

  it('keeps a magazine gun animation-only, naming its magazine, until a magazine-less model is chosen', async () => {
    const { next, fullType } = await build();
    const r = next.gunworks.weapons[fullType].reload[0];
    expect(r.style).toBe('none');
    expect(r.magItem).toBe('TestGuns.AK74Magazine');
    expect(r.sprite?.unloaded).toBeUndefined();
    expect(validate(next).filter((f) => f.severity === 'blocker')).toHaveLength(0);
  });

  it('clears once the gun without its magazine is chosen', async () => {
    const { next, fullType } = await build();
    const withModel = applyPatch(next, setPath('unloaded',
      ['gunworks', 'weapons', fullType, 'reload', '0', 'sprite', 'unloaded'],
      'TestGuns.AK74_NoMag')).next;
    expect(validate(withModel).filter((f) => f.severity === 'blocker')).toHaveLength(0);
  });

  it('leaves a non-magazine gun alone', async () => {
    const { next, fullType } = await build('pump-shotgun');
    const r = next.gunworks.weapons[fullType].reload[0];
    expect(r.style).not.toBe('sprite');
    expect(r.sprite?.loaded).toBeUndefined();
    expect(validate(next).filter((f) => f.severity === 'blocker')).toHaveLength(0);
  });

  it('builds a second stage without disturbing the first', async () => {
    const { next, fullType } = await build();
    const second = await buildStageClip(next, fullType, 'rack', readStock);
    const after = applyPatch(next, second.patch).next;
    const stages = after.gunworks.weapons[fullType].reload[0].stages;
    expect(Object.keys(stages).sort()).toEqual(['load', 'rack']);
    expect(Object.keys(after.anims.clips)).toHaveLength(2);
  });
});

describe.skipIf(!haveInstall)('an unload that starts from the reload', () => {
  const unloadOf = (p: WeaponPackProject, fullType: string) => p.anims.clips[p.gunworks.weapons[fullType].reload[0].stages.unload!.clipId];

  it("needs no Reload of the pack's own: it plays the game's reload backwards", async () => {
    const { project, fullType } = pack();
    const built = await buildFromReload(project, fullType, 'unload', true, readStock);
    const next = applyPatch(project, built.patch).next as WeaponPackProject;
    const clip = unloadOf(next, fullType);
    expect(clip.reverseOf).toBe('Bob_Reload_Rifle_Load');
    const unload = planFiles(next).files.find((f) => f.path.endsWith('_Unload.xml'));
    expect(unload).toBeTruthy();
    expect(new TextDecoder().decode(unload!.bytes)).not.toContain('m_AnimReverse');
  });

  it('plays the pack\'s own Reload backwards when there is one, with its events turned round', async () => {
    const { project, fullType } = pack();
    let p = applyPatch(project, (await buildStageClip(project, fullType, 'load', readStock)).patch).next as WeaponPackProject;
    const loadId = p.gunworks.weapons[fullType].reload[0].stages.load!.clipId;
    p = applyPatch(p, setPath('events', ['anims', 'clips', loadId, 'events'], [{ event: 'gwPartToGun', timePc: 0.7, value: 'TestGuns.Mag' }])).next;
    await ensureAllAssets(p);
    p = applyPatch(p, (await buildFromReload(p, fullType, 'unload', true, async () => null)).patch).next as WeaponPackProject;
    const clip = unloadOf(p, fullType);
    expect(clip.reverseOf).toBe(loadId);
    expect(clip.events).toEqual([{ event: 'gwPartToHand', timePc: 0.3, value: 'TestGuns.Mag' }]);
    expect(baseClipReader(p, bytesMap())?.((clip.source as { baseClip: string }).baseClip)).toContain('AnimationSet Bob_TestGunsAK74_unload_fromreload');
  });

  it('goes back to the game\'s animation in one undo, keeping a clip another gun still plays', async () => {
    const { project, fullType } = pack();
    const p = applyPatch(project, (await buildFromReload(project, fullType, 'unload', true, readStock)).patch).next as WeaponPackProject;
    const id = p.gunworks.weapons[fullType].reload[0].stages.unload!.clipId;
    const back = applyPatch(p, gameAnimationPatch(p, fullType, 'unload')!).next;
    expect(back.gunworks.weapons[fullType].reload[0].stages.unload).toBeUndefined();
    expect(back.anims.clips[id]).toBeUndefined();
    const other = { ...p.gunworks.weapons[fullType], reload: p.gunworks.weapons[fullType].reload.map((r) => ({ ...r, id: 'twin' })) };
    const shared = applyPatch(p, setPath('twin', ['gunworks', 'weapons', 'TestGuns.Twin'], other)).next;
    expect(applyPatch(shared, gameAnimationPatch(shared, fullType, 'unload')!).next.anims.clips[id]).toBeTruthy();
  });
});
