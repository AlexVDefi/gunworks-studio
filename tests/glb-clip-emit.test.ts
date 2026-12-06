import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createMeshConverter } from '@core/assets/mesh-converter.js';
import { planFiles } from '@core/emit/plan';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import { applyPropFix } from '@core/anim/prop-fix';
import { animationKey, clipSeconds, loadGlb } from '@core/anim/glb-edit';
import type { ClipDef, WeaponPackProject } from '@core/model/project';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const haveInstall = fs.existsSync(ANIMS);
const converter = createMeshConverter();

let cached: Uint8Array | null = null;
async function authoredGlb(): Promise<Uint8Array> {
  if (cached) return cached;
  const x = fs.readFileSync(path.join(ANIMS, 'Bob_Reload_Rifle_Load.x'));
  cached = await converter.convertToGlb(new Uint8Array(x), 'x');
  return cached;
}

const ASSET = 'authored-asset-id';
const ANIM_NAME = 'Bob_TestGunsAK74_load';

function packWithAuthoredClip(
  bytes: Uint8Array,
  over: Partial<Extract<ClipDef['source'], { kind: 'import' }>> = {},
): { project: WeaponPackProject; fullType: string } {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns', author: 'me', layoutKind: 'contents' });
  const g = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'AK 74' });
  p = applyPatch(p, addGunPatch(g, p)).next;

  p = applyPatch(p, setPath('asset', ['assets', 'records', ASSET], {
    id: ASSET, kind: 'clip', name: 'MyReload_v3_final', fileName: 'MyReload_v3_final.glb',
    sha256: 'deadbeef', bytes: bytes.length, origin: 'imported',
  })).next;

  p = applyPatch(p, setPath('clip', ['anims', 'clips', 'c1'], {
    id: 'c1',
    animName: ANIM_NAME,
    lengthSeconds: 1.7,
    events: [],
    source: { kind: 'import', assetId: ASSET, format: 'glb', propFix: true, ...over },
  })).next;

  const reload = p.gunworks.weapons[g.fullType].reload.map((r, i) => (i ? r : {
    ...r, animId: 'TestGunsAK74',
    stages: { ...r.stages, load: { clipId: 'c1', blendTime: 0.2, clipLength: 1.7 } },
  }));
  p = applyPatch(p, setPath('reload', ['gunworks', 'weapons', g.fullType, 'reload'], reload)).next;
  return { project: p, fullType: g.fullType };
}

const clipFiles = (files: ReturnType<typeof planFiles>['files']) =>
  files.filter((f) => f.path.includes('anims_X/Bob/'));

describe.skipIf(!haveInstall)('an authored clip in the export', () => {
  it('ships under the name the AnimationSet asks for, not the name on disk', async () => {
    const glb = await authoredGlb();
    const { files } = packAndPlan(glb, glb);
    const clips = clipFiles(files);
    expect(clips).toHaveLength(1);
    expect(clips[0].path.endsWith(`${ANIM_NAME}.glb`)).toBe(true);
    expect(files.some((f) => f.path.includes('MyReload_v3_final'))).toBe(false);
  });

  it('applies the socket correction exactly once to what ships', async () => {
    const glb = await authoredGlb();
    const { files } = packAndPlan(glb, glb);
    const shipped = clipFiles(files)[0].bytes;
    expect([...shipped]).not.toEqual([...glb]);
    expect(applyPropFix(shipped).report.unchanged).toBe(true);
    expect(clipSeconds(loadGlb(shipped).gltf)).toBeCloseTo(clipSeconds(loadGlb(glb).gltf), 3);
  });

  it('leaves the motion alone when the correction is turned off', async () => {
    const glb = await authoredGlb();
    const { files } = packAndPlan(glb, glb, { propFix: false });
    const shipped = clipFiles(files)[0].bytes;
    expect(clipSeconds(loadGlb(shipped).gltf)).toBeCloseTo(clipSeconds(loadGlb(glb).gltf), 3);
    expect(loadGlb(shipped).bin.length).toBe(loadGlb(glb).bin.length);
  });

  it('renames the animation inside the file to the name the node asks for', async () => {
    const glb = await authoredGlb();
    expect(animationKey(loadGlb(glb).gltf)).not.toBe(ANIM_NAME);

    const { files, notes } = packAndPlan(glb, glb);
    expect(animationKey(loadGlb(clipFiles(files)[0].bytes).gltf)).toBe(ANIM_NAME);
    expect(notes.join(' ')).toMatch(/was renamed from/);
  });

  it('says so rather than pretending, when an .fbx cannot be corrected', async () => {
    const glb = await authoredGlb();
    const { files, notes } = packAndPlan(glb, glb, { format: 'fbx' });
    expect(notes.join(' ')).toMatch(/only works on a \.glb/);
    expect([...clipFiles(files)[0].bytes]).toEqual([...glb]);
    expect(clipFiles(files)[0].path.endsWith(`${ANIM_NAME}.fbx`)).toBe(true);
  });

  it('reports a missing file instead of shipping a reload that T-poses', async () => {
    const glb = await authoredGlb();
    const { project } = packWithAuthoredClip(glb);
    const { files, notes } = planFiles(project, { assets: () => null });
    expect(clipFiles(files)).toHaveLength(0);
    expect(notes.join(' ')).toMatch(/T-pose/);
  });

  it('does not copy a base clip into the pack a second time', async () => {
    const glb = await authoredGlb();
    const { project } = packWithAuthoredClip(glb);
    const withBase = applyPatch(project, setPath('base', ['assets', 'records', 'clean-x'], {
      id: 'clean-x', kind: 'clip', name: 'Bob_Clean', fileName: 'Bob_Clean.x',
      sha256: 'abc', bytes: 4, origin: 'generated',
    })).next;
    const { files } = planFiles(withBase, { assets: () => glb });
    expect(files.some((f) => f.path.includes('Bob_Clean'))).toBe(false);
  });
});

function packAndPlan(
  bytes: Uint8Array,
  served: Uint8Array,
  over: Partial<Extract<ClipDef['source'], { kind: 'import' }>> = {},
) {
  const { project } = packWithAuthoredClip(bytes, over);
  return planFiles(project, { assets: (id) => (id === ASSET ? served : null) });
}

describe('a magazine gun that racks after inserting', () => {
  function magPack() {
    let p = emptyProject({ modId: 'MagPack', name: 'Mag Pack', author: 'me', layoutKind: 'contents' });
    const gun = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'Mag Rifle' });
    p = applyPatch(p, addGunPatch(gun, p)).next;

    p = applyPatch(p, setPath('clip', ['anims', 'clips', 'c1'], {
      id: 'c1', animName: 'Bob_MagPackLoad', lengthSeconds: 0.7, events: [],
      source: { kind: 'baseDelta', baseClip: 'Bob_Reload_Rifle_Load', baseFrom: 'vanilla', deltas: {}, order: 'XYZ', mode: 'post' },
    })).next;

    const reload = p.gunworks.weapons[gun.fullType].reload.map((r, i) => (i ? r : {
      ...r, animId: 'MagPackRifle', style: 'sprite' as const,
      magItem: `MagPack.${gun.model.id}Magazine`,
      sprite: { loaded: `MagPack.${gun.model.id}`, unloaded: `MagPack.${gun.model.id}_NoMag` },
      stages: { load: { clipId: 'c1', blendTime: 0.2, clipLength: 0.7 } },
    }));
    return { project: applyPatch(p, setPath('r', ['gunworks', 'weapons', gun.fullType, 'reload'], reload)).next, gun };
  }

  const nodeNamed = (files: ReturnType<typeof planFiles>['files'], name: string) =>
    files.find((f) => f.path.endsWith(`/${name}.xml`));

  it('writes the fast-reload node too, or the gun freezes mid-reload', () => {
    const { files } = planFiles(magPack().project);

    const load = nodeNamed(files, 'MagPackRifle_Load');
    const short = nodeNamed(files, 'MagPackRifle_LoadShort');
    expect(load).toBeDefined();
    expect(short).toBeDefined();

    const xml = new TextDecoder().decode(short!.bytes);
    expect(xml).toMatch(/<m_Name>isLoadingShort<\/m_Name>/);
    expect(xml).toMatch(/<m_AnimName>Bob_MagPackLoad<\/m_AnimName>/);
    expect(xml).toMatch(/<m_StringValue>MagPackRifle<\/m_StringValue>/);
  });

  it('writes the chamber node too, from the game own racking animation', () => {
    const { files } = planFiles(magPack().project);
    const rack = nodeNamed(files, 'MagPackRifle_Rack');
    expect(rack).toBeDefined();
    const xml = new TextDecoder().decode(rack!.bytes);
    expect(xml).toMatch(/<m_Name>isRacking<\/m_Name>/);
    expect(xml).toMatch(/<m_AnimName>Bob_Reload_Rifle_Rack<\/m_AnimName>/);
    expect(xml).toMatch(/<m_StringValue>MagPackRifle<\/m_StringValue>/);
    expect(files.some((f) => f.path.includes('Bob_Reload_Rifle_Rack'))).toBe(false);
  });

  it('says which animation it reused rather than doing it silently', () => {
    const { notes } = planFiles(magPack().project);
    expect(notes.join(' ')).toMatch(/fast reload/);
    expect(notes.join(' ')).toMatch(/own racking animation/);
  });

  it('never overwrites a fast reload the user built themselves', () => {
    const { project, gun } = magPack();
    let p = applyPatch(project, setPath('clip2', ['anims', 'clips', 'c2'], {
      id: 'c2', animName: 'Bob_MagPackShort', lengthSeconds: 0.4, events: [],
      source: { kind: 'baseDelta', baseClip: 'Bob_Reload_Rifle_Load', baseFrom: 'vanilla', deltas: {}, order: 'XYZ', mode: 'post' },
    })).next;
    const reload = p.gunworks.weapons[gun.fullType].reload.map((r, i) => (i ? r : {
      ...r, stages: { ...r.stages, loadShort: { clipId: 'c2', blendTime: 0.2, clipLength: 0.4 } },
    }));
    p = applyPatch(p, setPath('r', ['gunworks', 'weapons', gun.fullType, 'reload'], reload)).next;

    const { files, notes } = planFiles(p);
    const xml = new TextDecoder().decode(nodeNamed(files, 'MagPackRifle_LoadShort')!.bytes);
    expect(xml).toMatch(/<m_AnimName>Bob_MagPackShort<\/m_AnimName>/);
    expect(notes.join(' ')).not.toMatch(/fast reload/);
  });

  it('leaves a per-round gun alone, which never asks for a short load', () => {
    let p = emptyProject({ modId: 'PumpPack', name: 'Pump Pack', author: 'me', layoutKind: 'contents' });
    const gun = gunFromRecipe(recipeById('pump-shotgun')!, p, { displayName: 'Pump' });
    p = applyPatch(p, addGunPatch(gun, p)).next;
    p = applyPatch(p, setPath('clip', ['anims', 'clips', 'c1'], {
      id: 'c1', animName: 'Bob_PumpLoad', lengthSeconds: 0.7, events: [],
      source: { kind: 'baseDelta', baseClip: 'Bob_Reload_Shotgun_Load', baseFrom: 'vanilla', deltas: {}, order: 'XYZ', mode: 'post' },
    })).next;
    const reload = p.gunworks.weapons[gun.fullType].reload.map((r, i) => (i ? r : {
      ...r, animId: 'PumpPackGun', stages: { load: { clipId: 'c1', blendTime: 0.2, clipLength: 0.7 } },
    }));
    p = applyPatch(p, setPath('r', ['gunworks', 'weapons', gun.fullType, 'reload'], reload)).next;

    const { files } = planFiles(p);
    expect(nodeNamed(files, 'PumpPackGun_Load')).toBeDefined();
    expect(nodeNamed(files, 'PumpPackGun_LoadShort')).toBeUndefined();
  });
});
