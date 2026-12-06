import { describe, expect, it } from 'vitest';
import { magazinePart, propChoices, qualifyPart, substitutesAtRuntime } from '@core/anim/prop-choices';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import type { WeaponPackProject } from '@core/model/project';

function pack(recipeId: string, name: string) {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns' });
  const g = gunFromRecipe(recipeById(recipeId)!, p, { displayName: name, round: null });
  p = applyPatch(p, addGunPatch(g, p)).next;
  return { project: p as WeaponPackProject, fullType: g.fullType };
}

describe('propChoices', () => {
  it('puts this gun s own magazine first', () => {
    const { project, fullType } = pack('assault-rifle', 'AK 74');
    const [first] = propChoices(project, fullType);
    expect(first).toBeTruthy();
    expect(project.scripts.items[first.item].kind).toBe('magazine');
    expect(first.hint).toBe('this gun takes it');
  });

  it('puts the round second', () => {
    const { project, fullType } = pack('assault-rifle', 'AK 74');
    const [, second] = propChoices(project, fullType);
    expect(project.scripts.items[second.item].kind).toBe('ammo');
  });

  it('leads with the round for a gun that has no magazine', () => {
    const { project, fullType } = pack('pump-shotgun', 'Coach Gun');
    const [first] = propChoices(project, fullType);
    expect(project.scripts.items[first.item].kind).toBe('ammo');
  });

  it('leads with the vanilla round for a gun that fires vanilla ammo', () => {
    const { project, fullType } = pack('pump-shotgun', 'Coach Gun');
    const p = applyPatch(project, setPath('ammo', ['scripts', 'items', fullType, 'ammoType'], 'base:shotgun_shells')).next;
    const [first] = propChoices(p as WeaponPackProject, fullType);
    expect(first.item).toBe('Base.ShotgunShells');
    expect(first.hint).toBe('the round it fires');
  });

  it('labels with the display name, not the full type', () => {
    const { project, fullType } = pack('assault-rifle', 'AK 74');
    const [first] = propChoices(project, fullType);
    expect(first.label).toBe(project.scripts.items[first.item].displayName);
    expect(first.label).not.toContain('.');
  });

  it('resolves a magazine PROFILE to its preferred magazine', () => {
    const { project, fullType } = pack('assault-rifle', 'AK 74');
    const mag = propChoices(project, fullType)[0].item;
    let p = applyPatch(project, setPath('profile', ['gunworks', 'magazines', 'profiles', 'ak_mags'],
      [mag, 'TestGuns.Drum'])).next;
    p = applyPatch(p, setPath('point at it', ['scripts', 'items', fullType, 'magazineType'], 'ak_mags')).next;

    const [first] = propChoices(p as WeaponPackProject, fullType);
    expect(first.item).toBe(mag);
  });

  it('offers this gun s attachable parts before the rest of the pack', () => {
    const { project, fullType } = pack('assault-rifle', 'AK 74');
    const gun = project.scripts.items[fullType];
    const parts = 'attachments' in gun ? gun.attachments.flatMap((s) => s.parts.map((p) => p.itemFullType)) : [];
    const offered = propChoices(project, fullType).map((c) => c.item);
    for (const p of parts.filter((x) => project.scripts.items[x])) {
      expect(offered).toContain(p);
    }
  });

  it('never offers the gun itself, or the same item twice', () => {
    const { project, fullType } = pack('assault-rifle', 'AK 74');
    const offered = propChoices(project, fullType).map((c) => c.item);
    expect(offered).not.toContain(fullType);
    expect(new Set(offered).size).toBe(offered.length);
  });

  it('returns nothing rather than throwing for a gun that is not there', () => {
    const p = emptyProject({ modId: 'X', name: 'X' });
    expect(propChoices(p, 'X.Ghost')).toEqual([]);
  });
});

describe('substitutesAtRuntime', () => {
  it('is true for a magazine, because Visuals.lua resolves the real one', () => {
    const { project, fullType } = pack('assault-rifle', 'AK 74');
    expect(substitutesAtRuntime(project, propChoices(project, fullType)[0].item)).toBe(true);
  });

  it('is false for a round, where the marker item IS what appears', () => {
    const { project, fullType } = pack('pump-shotgun', 'Coach Gun');
    expect(substitutesAtRuntime(project, propChoices(project, fullType)[0].item)).toBe(false);
  });

  it('is false for something the pack does not contain', () => {
    const { project } = pack('assault-rifle', 'AK 74');
    expect(substitutesAtRuntime(project, 'OtherMod.Whatever')).toBe(false);
  });
});

describe('magazinePart', () => {
  function withMagPart(bare: boolean) {
    const { project, fullType } = pack('assault-rifle', 'G36C');
    const gun = project.scripts.items[fullType];
    const magId = propChoices(project, fullType)[0].item;
    const partId = `${gun.module}.MagOnGun`;
    let p = applyPatch(project, setPath('mag model', ['scripts', 'items', magId, 'staticModel'], 'STANAG')).next;
    p = applyPatch(p, setPath('part item', ['scripts', 'items', partId], {
      id: partId, module: gun.module, name: 'MagOnGun', kind: 'weaponPart', displayName: 'Mag on gun',
      icon: null, weight: 0, tags: [], partType: 'NAmag', staticModel: 'STANAG', raw: {},
    })).next;
    p = applyPatch(p, setPath('slot', ['scripts', 'items', fullType, 'attachments'], [{
      id: 'slot1', partType: 'NAmag', attachmentNameSelf: 'NAmag', attachmentNameParent: 'NAmag',
      parts: [{ itemFullType: bare ? 'MagOnGun' : partId, modelId: 'STANAG' }],
    }])).next;
    return { p: p as WeaponPackProject, fullType, partId };
  }

  it('finds the part that wears the magazine s model, and qualifies a bare name', () => {
    const { p, fullType, partId } = withMagPart(true);
    expect(magazinePart(p, fullType)).toEqual({ partType: 'NAmag', itemType: partId });
  });

  it('is null for a gun whose parts do not look like its magazine', () => {
    const { project, fullType } = pack('assault-rifle', 'AK 74');
    expect(magazinePart(project, fullType)).toBeNull();
  });
});

describe('qualifyPart', () => {
  it('leaves another mod s module alone', () => {
    expect(qualifyPart('Base.x2Scope', 'NA')).toBe('Base.x2Scope');
    expect(qualifyPart('STANAG_MAG_ATTACHMENT', 'NA')).toBe('NA.STANAG_MAG_ATTACHMENT');
  });
});
