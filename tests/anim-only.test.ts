import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { animNameProblem, planAnimFiles } from '@core/emit/plan';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import { parseProject, serializeProject } from '@core/model/persist';
import type { WeaponPackProject } from '@core/model/project';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const readStock = (name: string) => fs.readFileSync(path.join(ANIMS, `${name}.x`), 'latin1');
const dec = new TextDecoder();

function built(): WeaponPackProject {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns' });
  const g = gunFromRecipe(recipeById('pump-shotgun')!, p, { displayName: 'Trench Gun' });
  p = applyPatch(p, addGunPatch(g, p)).next;
  p = applyPatch(p, setPath('clips', ['anims', 'clips'], {
    c1: {
      id: 'c1', animName: 'Bob_TrenchGun_load', lengthSeconds: 2, events: [],
      source: { kind: 'baseDelta', baseClip: 'Bob_Reload_Shotgun_Load', baseFrom: 'vanilla', deltas: {}, order: 'XYZ', mode: 'post' },
    },
    c2: {
      id: 'c2', animName: 'Bob_TrenchGun_unload', lengthSeconds: 2, events: [],
      source: { kind: 'baseDelta', baseClip: 'Bob_Reload_Shotgun_Load', baseFrom: 'vanilla', deltas: {}, order: 'XYZ', mode: 'post' },
    },
  })).next;
  const base = p.gunworks.weapons[g.fullType].reload[0];
  p = applyPatch(p, setPath('stages', ['gunworks', 'weapons', g.fullType, 'reload'], [{
    ...base, animId: 'TrenchGun', stages: { load: { clipId: 'c1', blendTime: 0.2, clipLength: 2 }, unload: { clipId: 'c2', blendTime: 0.2, clipLength: 2 } },
  }])).next;
  return { ...p, animOnly: { out: 'mod', names: { c1: 'MyShotgunLoad' } } };
}

describe.skipIf(!fs.existsSync(ANIMS))('a project that only makes animations', () => {
  it('exports the clips and nothing else, under the names it gives them', () => {
    const { files, notes } = planAnimFiles(built(), { baseClips: readStock });
    expect(notes).toEqual([]);
    expect(files.map((f) => f.path)).toEqual(['Bob_TrenchGun_unload.glb', 'MyShotgunLoad.glb']);
    const jsonLen = new DataView(files[1].bytes.buffer, files[1].bytes.byteOffset).getUint32(12, true);
    expect(JSON.parse(dec.decode(files[1].bytes.subarray(20, 20 + jsonLen))).animations[0].name).toBe('MyShotgunLoad');
  });
});

describe('naming an animation', () => {
  it('refuses a blank name, odd characters and a name another animation has', () => {
    const p = built();
    expect(animNameProblem(p, 'c1', '')).toBeTruthy();
    expect(animNameProblem(p, 'c1', 'my load')).toBeTruthy();
    expect(animNameProblem(p, 'c1', 'bob_trenchgun_UNLOAD')).toBeTruthy();
    expect(animNameProblem(p, 'c2', 'myshotgunload')).toBeTruthy();
    expect(animNameProblem(p, 'c1', 'MyShotgunLoad2')).toBeNull();
  });

  it('keeps the setting through a save', () => {
    const p = built();
    expect(parseProject(serializeProject(p)).animOnly).toEqual(p.animOnly);
  });
});
