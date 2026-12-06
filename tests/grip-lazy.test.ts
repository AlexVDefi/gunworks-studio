import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildGripSet, materialiseGripClips } from '../src/platform/build-grip';
import { applyPatch } from '../core/model/patch';
import { addGunPatch, emptyProject, gunFromRecipe } from '../core/model/defaults';
import { recipeById } from '../core/model/recipes';
import { gripCatalogue } from '../core/anim/grip-catalog';
import type { WeaponPackProject } from '../core/model/project';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const have = fs.existsSync(ANIMS);

const readStock = async (name: string): Promise<string | null> => {
  const p = path.join(ANIMS, `${name}.x`);
  return fs.existsSync(p) ? fs.readFileSync(p, 'latin1') : null;
};

function packWithGun(): { project: WeaponPackProject; fullType: string } {
  let project = emptyProject({ modId: 'TestGuns', name: 'Test Guns' });
  const gun = gunFromRecipe(recipeById('assault-rifle')!, project, { displayName: 'Test Rifle' });
  project = applyPatch(project, addGunPatch(gun, project)).next;
  return { project, fullType: gun.fullType };
}

describe.skipIf(!have)('a grip is built lazily', () => {
  it('creates the set and exactly one clip', async () => {
    const { project, fullType } = packWithGun();
    const built = await buildGripSet(project, fullType, 'Rifle', readStock);
    const next = applyPatch(project, built.patch).next;

    const set = next.anims.gripSets[built.gripId];
    expect(set, 'the grip set should exist').toBeTruthy();
    expect(set.clipIds).toHaveLength(1);
    expect(set.gripClass).toBe('Rifle');
    expect(set.allClips).toBe(false);

    expect(next.gunworks.weapons[fullType]?.grip?.[0]?.setId).toBe(built.gripId);

    const clip = next.anims.clips[set.clipIds[0]];
    expect(clip.gripClip).toBe(gripCatalogue('Rifle')[0]);
    expect(clip.source.kind).toBe('baseDelta');
  }, 120000);

  it('adds more clips on demand, once each, in one patch', async () => {
    const { project, fullType } = packWithGun();
    const built = await buildGripSet(project, fullType, 'Rifle', readStock);
    let next = applyPatch(project, built.patch).next;
    const first = next.anims.gripSets[built.gripId].clipIds[0];

    const want = gripCatalogue('Rifle', { all: true }).slice(0, 5);
    const made = await materialiseGripClips(next, fullType, want, readStock);
    expect(made.patch, 'should have work to do').toBeTruthy();
    next = applyPatch(next, made.patch!).next;

    const set = next.anims.gripSets[built.gripId];
    const names = set.clipIds.map((id) => next.anims.clips[id].gripClip);
    expect(new Set(names).size).toBe(names.length);
    for (const w of want) expect(names).toContain(w);
    expect(set.clipIds).toContain(first);

    const again = await materialiseGripClips(next, fullType, want, readStock);
    expect(again.patch, 'a clip already there must not be recreated').toBeNull();
    expect(again.clipIds.size).toBeGreaterThanOrEqual(want.length);
  }, 240000);

  it('reports a clip it cannot read instead of failing the batch', async () => {
    const { project, fullType } = packWithGun();
    const built = await buildGripSet(project, fullType, 'Rifle', readStock);
    const next = applyPatch(project, built.patch).next;

    const real = gripCatalogue('Rifle', { all: true })[3];
    const made = await materialiseGripClips(next, fullType, ['Bob_NotAClipAtAll', real], readStock);

    expect(made.skipped.map((s) => s.clip)).toEqual(['Bob_NotAClipAtAll']);
    expect(made.clipIds.has(real), 'the readable one still lands').toBe(true);
  }, 120000);

  it('refuses to add to a gun that has no grip', async () => {
    const { project, fullType } = packWithGun();
    await expect(materialiseGripClips(project, fullType, ['Bob_IdleRifle'], readStock))
      .rejects.toThrow(/no grip/i);
  });
});
