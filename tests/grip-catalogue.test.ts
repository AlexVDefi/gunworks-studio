import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  GRIP_CLASSES, GRIP_ROLES, allGripClips, gripCatalogue, gripClips, gripRoleOf, gripRoles,
} from '../core/anim/grip-catalog';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const haveAnims = fs.existsSync(ANIMS);

describe('the full grip catalogue', () => {
  it.each(GRIP_CLASSES)('%s: the catalogue contains every curated clip', (cls) => {
    const all = new Set(allGripClips(cls));
    const missing = gripClips(cls).filter((c) => !all.has(c));
    expect(missing, `${cls}: curated clips absent from the catalogue`).toEqual([]);
  });

  it('offers far more than the curated set for the classes that have it', () => {
    for (const cls of GRIP_CLASSES) {
      expect(allGripClips(cls).length, `${cls} should have a bigger catalogue`)
        .toBeGreaterThan(gripClips(cls).length);
    }
  });

  it('a revolver is held with the handgun poses and reloads with its own', () => {
    for (const list of [gripClips('Revolver'), allGripClips('Revolver')]) {
      expect(list).toContain('Bob_IdleHandgun');
      expect(list).toContain('Bob_IdleAimHandgun');
      expect(list).toContain('Bob_Reload_Revolver_Load');
      expect(list.filter((c) => /Reload_Handgun/.test(c))).toEqual([]);
    }
  });

  it('the tick box picks between the two, and nothing else', () => {
    expect(gripCatalogue('Rifle')).toEqual(gripClips('Rifle'));
    expect(gripCatalogue('Rifle', { all: false })).toEqual(gripClips('Rifle'));
    expect(gripCatalogue('Rifle', { all: true })).toEqual(allGripClips('Rifle'));
  });

  it('has no duplicates in any catalogue', () => {
    for (const cls of GRIP_CLASSES) {
      const all = allGripClips(cls);
      expect(new Set(all).size, `${cls} has duplicate clips`).toBe(all.length);
    }
  });

  describe('roles', () => {
    it.each([
      ['Bob_WalkAimRifle', 'walk'],
      ['Bob_SneakWalkRifle', 'crouch'],
      ['Bob_RunAimRifle', 'run'],
      ['Bob_AttackRifle', 'fire'],
      ['Bob_Reload_Rifle_Load', 'reload'],
      ['Bob_Equip_Rifle_Back', 'draw'],
      ['Bob_IdleAimRifle', 'aim'],
      ['Bob_IdleRifle', 'idle'],
      ['Bob_VaultFenceRifle', 'vault'],
      ['Bob_ClimbRopeRifle', 'vault'],
      ['Bob_ValultOver_RunFail_Rifle', 'vault'],
      ['Bob_SatChair_rifle', 'sit'],
      ['Bob_ActionToSitIdle_rifle', 'sit'],
      ['Bob_IdleSeatedExt01_Rifle', 'sit'],
      ['Bob_Seated_StandUp_Rifle', 'sit'],
      ['Bob_Emote_Shiver_Sat_Rifle', 'sit'],
      ['Bob_EmoteShiverRifle', 'emote'],
      ['Bob_ScrambleFloorToIdle_Rifle', 'fall'],
      ['Bob_AttackRifleButt01_Hit', 'melee'],
      ['Bob_AttackBat01_Hit', 'melee'],
      ['Bob_AttackRifle_AimBoltRack', 'fire'],
      ['Bob_RunTrees_Rifle', 'run'],
      ['Bob_RunRifle_BumpL', 'hit'],
    ])('%s is %s', (clip, role) => {
      expect(gripRoleOf(clip)).toBe(role);
    });

    it('sorts every catalogue clip into a role, in tab order', () => {
      for (const cls of GRIP_CLASSES) {
        const clips = allGripClips(cls);
        for (const c of clips) expect(GRIP_ROLES).toContain(gripRoleOf(c));
        const roles = gripRoles(clips);
        expect(roles).toEqual(GRIP_ROLES.filter((r) => roles.includes(r)));
        expect(roles.length).toBeGreaterThan(0);
      }
    });

    it('spreads a rifle across several tabs rather than piling it into one', () => {
      const clips = allGripClips('Rifle');
      const counts = gripRoles(clips).map((r) => clips.filter((c) => gripRoleOf(c) === r).length);
      expect(Math.max(...counts)).toBeLessThan(clips.length / 2);
      const other = clips.filter((c) => gripRoleOf(c) === 'other');
      expect(other.length, `unsorted: ${other.slice(0, 12).join(', ')}`).toBeLessThan(clips.length / 4);
    });
  });

  it.skipIf(!haveAnims)('names clips the game actually ships', () => {
    const missing: string[] = [];
    for (const cls of GRIP_CLASSES) {
      for (const c of allGripClips(cls)) {
        if (!fs.existsSync(path.join(ANIMS, `${c}.x`))) missing.push(`${cls}/${c}`);
      }
    }
    expect(missing, 'catalogue names clips with no .x on disk').toEqual([]);
  });
});
