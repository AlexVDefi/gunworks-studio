import { describe, expect, it } from 'vitest';
import { GUN_TYPE_RECIPES, recipeById, recipeSnapshot } from '@core/model/recipes';
import { addGunPatch, emptyProject, gunFromRecipe, safeName } from '@core/model/defaults';
import { applyPatch } from '@core/model/patch';
import { ARCHETYPES, isNonMagArchetype, isStatName, stagesFor } from '@core/gunworks/stat-registry';
import {
  ENGINE_RELOAD_TYPES, isEngineReloadType, isWeapon, type WeaponItemDef,
} from '@core/model/project';

const pack = () => emptyProject({ modId: 'TestGuns', name: 'Test Guns', author: 'me' });

describe('gun type recipes', () => {
  it('covers every archetype the framework supports', () => {
    const used = new Set(GUN_TYPE_RECIPES.map((r) => r.archetype));
    for (const a of ARCHETYPES) {
      expect(used.has(a), `no recipe produces archetype ${a}`).toBe(true);
    }
  });

  it('only uses stat names the framework knows', () => {
    for (const r of GUN_TYPE_RECIPES) {
      for (const s of Object.keys(r.stats)) {
        expect(isStatName(s), `${r.id} uses unknown stat ${s}`).toBe(true);
      }
    }
  });

  it('gives magazine-fed types a capacity and non-magazine types none', () => {
    for (const r of GUN_TYPE_RECIPES) {
      if (isNonMagArchetype(r.archetype)) {
        expect(r.magazineCapacity, `${r.id} is non-mag but declares a magazine`).toBeNull();
      } else {
        expect(r.magazineCapacity, `${r.id} is magazine-fed but has no capacity`).toBeGreaterThan(0);
      }
    }
  });

  it('declares a burst count whenever it offers burst fire', () => {
    for (const r of GUN_TYPE_RECIPES) {
      if (r.rof.burstCount !== undefined) expect(r.rof.burstCount).toBeGreaterThan(1);
    }
  });

  it('always includes a world mount point', () => {
    for (const r of GUN_TYPE_RECIPES) {
      expect(r.mountPoints, `${r.id} has no world transform`).toContain('world');
    }
  });

  it('produces a snapshot covering the fields it writes', () => {
    const r = recipeById('assault-rifle')!;
    const snap = recipeSnapshot(r);
    expect(snap.archetype).toBe('magazine');
    expect(snap['rof.rpm']).toBe(r.rof.rpm);
    expect(snap['stats.MaxDamage']).toBe(r.stats.MaxDamage);
  });
});

describe('gunFromRecipe', () => {
  it('builds a complete, registerable gun in one step', () => {
    const p = pack();
    const g = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'AK 74' });

    expect(g.fullType).toBe('TestGuns.AK74');
    expect(g.weapon.kind).toBe('weapon');
    expect(g.model.id).toBe('AK74');
    expect(g.gunworks.fullType).toBe(g.fullType);
    expect(g.rof.rpm).toBeGreaterThan(0);
    expect(g.magazine).toBeDefined();
    expect(g.weapon.magazineType).toBe(g.magazine!.id);
  });

  it('seeds the reload at style none rather than a half-configured sprite', () => {
    const p = pack();
    const g = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'AK 74' });
    const profile = g.gunworks.reload[0];
    expect(profile.style).toBe('none');
    expect(profile.animId).toBeTruthy();
    expect(profile.archetype).toBe('magazine');
  });

  it('gives non-magazine types no magazine and no magazine profile', () => {
    const p = pack();
    const g = gunFromRecipe(recipeById('pump-shotgun')!, p, { displayName: 'Trench Gun' });
    expect(g.magazine).toBeUndefined();
    expect(g.magProfile).toBeUndefined();
    expect((g.weapon as WeaponItemDef).magazineType).toBeUndefined();
  });

  it('creates a mount point slot for every point except world', () => {
    const p = pack();
    const r = recipeById('assault-rifle')!;
    const g = gunFromRecipe(r, p, { displayName: 'AK 74' });
    expect(g.weapon.attachments).toHaveLength(r.mountPoints.length - 1);
    for (const slot of g.weapon.attachments) {
      expect(g.model.attachments[slot.attachmentNameParent]).toBeDefined();
    }
    expect(g.model.attachments.world).toBeDefined();
  });

  it('applies to a project as one undoable patch', () => {
    const p = pack();
    const g = gunFromRecipe(recipeById('pistol')!, p, { displayName: 'M9' });
    const { next, inverse } = applyPatch(p, addGunPatch(g, p));

    expect(next.scripts.items[g.fullType]).toBeDefined();
    expect(next.scripts.models[g.model.id]).toBeDefined();
    expect(next.gunworks.weapons[g.fullType]).toBeDefined();
    expect(next.gunworks.rateOfFire.weapons[g.fullType]).toBeDefined();
    expect(next.recipeDefaults[g.fullType].recipeId).toBe('pistol');
    expect(next.gunworks.magazines.profiles[g.magProfile!][0]).toBe(g.magazine!.id);

    const back = applyPatch(next, inverse).next;
    expect(back.scripts.items[g.fullType]).toBeUndefined();
    expect(back.gunworks.weapons[g.fullType]).toBeUndefined();
  });

  it('keeps the archetype consistent with the stages it will need', () => {
    const p = pack();
    for (const r of GUN_TYPE_RECIPES) {
      const g = gunFromRecipe(r, p, { displayName: r.label });
      const stages = stagesFor(g.gunworks.reload[0].archetype);
      expect(stages, `${r.id} has no rack stage`).toContain('rack');
      if (g.magazine) expect(stages).toContain('loadShort');
      else expect(stages).not.toContain('loadShort');
    }
  });
});

describe('emptyProject', () => {
  it('always requires SWMG', () => {
    expect(pack().meta.require).toContain('SWMG');
  });

  it('sanitises the mod id into a usable module name', () => {
    expect(safeName('My Cool Guns!')).toBe('MyCoolGuns');
    expect(safeName('9mm')).toBe('_9mm');
    expect(emptyProject({ modId: 'My Guns', name: 'x' }).layout.defaultModule).toBe('MyGuns');
  });

  it('starts with every Gunworks system present but empty', () => {
    const gw = pack().gunworks;
    expect(gw.weapons).toEqual({});
    expect(gw.ammo.families).toEqual({});
    expect(gw.magazines.profiles).toEqual({});
    expect(gw.bayonets.mountable).toEqual({});
    expect(gw.underbarrels).toEqual([]);
  });

  it('marks the weapon item as a weapon for the type guard', () => {
    const p = pack();
    const g = gunFromRecipe(recipeById('smg')!, p, { displayName: 'MP5' });
    expect(isWeapon(g.weapon)).toBe(true);
    expect(isWeapon(g.magazine!)).toBe(false);
  });
});

describe('the engine reload type on every recipe', () => {
  it('uses a name the ENGINE knows, not the Gunworks archetype', () => {
    const wrong = GUN_TYPE_RECIPES
      .filter((r) => !isEngineReloadType(r.weaponReloadType))
      .map((r) => `${r.id}: ${r.weaponReloadType}`);
    expect(wrong).toEqual([]);
  });

  it('keeps the two vocabularies distinguishable, or this test proves nothing', () => {
    expect(isEngineReloadType('lever')).toBe(false);
    expect(isEngineReloadType('leveraction')).toBe(true);
    expect(ENGINE_RELOAD_TYPES).toContain('leveraction');
  });
});
