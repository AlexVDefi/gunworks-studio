import { describe, expect, it } from 'vitest';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath, type Patch } from '@core/model/patch';
import type { ClipDef, WeaponItemDef, WeaponPackProject } from '@core/model/project';
import { changeReloadTypePatch, RELOAD_TYPES } from '@core/model/reload-type';
import { actionModelOps, openModelSlot } from '@core/model/open-model';
import { isEngineReloadType } from '@core/model/project';
import { ARCHETYPES } from '@core/gunworks/stat-registry';
import { actionMoments, setActionAt } from '@core/anim/action';
import { gunMagazines } from '@core/model/ammo';
import { canFix, fixFor } from '@core/validate/fixes';

const clip = (id: string, events: ClipDef['events'] = []) => ({ id, animName: id, lengthSeconds: 1, events, source: { kind: 'baseDelta', baseClip: 'B', deltas: {} } });
const apply = (p: WeaponPackProject, patch: Patch) => applyPatch(p, patch).next;

function gun(recipe: string, stages: string[]) {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns' }) as WeaponPackProject;
  const g = gunFromRecipe(recipeById(recipe)!, p, { displayName: 'Coach' });
  p = apply(p, addGunPatch(g, p));
  const defs: Record<string, unknown> = {};
  for (const s of stages) {
    p = apply(p, setPath('clip', ['anims', 'clips', `c_${s}`], clip(`c_${s}`)));
    defs[s] = { clipId: `c_${s}`, blendTime: 0.2, clipLength: 1 };
  }
  p = apply(p, setPath('stages', ['gunworks', 'weapons', g.fullType, 'reload', 0, 'stages'], defs));
  return { p, fullType: g.fullType };
}

const weapon = (p: WeaponPackProject, ft: string) => p.scripts.items[ft] as WeaponItemDef;

describe('changing how a gun reloads', () => {
  it('names every archetype, each with an engine reload type', () => {
    expect(RELOAD_TYPES.map((t) => t.archetype).sort()).toEqual([...ARCHETYPES].sort());
    for (const t of RELOAD_TYPES) {
      const { p, fullType } = gun(t.archetype === 'magazine' ? 'pistol' : 'assault-rifle', []);
      const next = apply(p, changeReloadTypePatch(p, fullType, t.archetype)!.patch);
      expect(isEngineReloadType(weapon(next, fullType).weaponReloadType)).toBe(true);
    }
  });

  it('a rifle becomes a break action: drops the fast reload, unlinks the magazine, keeps the rest', () => {
    const { p, fullType } = gun('assault-rifle', ['load', 'loadShort', 'rack']);
    expect(weapon(p, fullType).magazineType).toBeTruthy();
    const change = changeReloadTypePatch(p, fullType, 'doublebarrel')!;
    expect(change.dropped).toEqual(['loadShort']);
    expect(change.kept.sort()).toEqual(['load', 'rack']);
    expect(change.magazineUnlinked).toBe(true);
    const next = apply(p, change.patch);
    const profile = next.gunworks.weapons[fullType].reload[0];
    expect(profile.archetype).toBe('doublebarrel');
    expect(profile.style).toBe('none');
    expect(profile.shortRackAfterInsert).toBe(false);
    expect(Object.keys(profile.stages).sort()).toEqual(['load', 'rack']);
    expect(next.anims.clips.c_loadShort).toBeUndefined();
    expect(next.anims.clips.c_load).toBeTruthy();
    expect(weapon(next, fullType).weaponReloadType).toBe('doublebarrelshotgun');
    expect(weapon(next, fullType).magazineType).toBeUndefined();
    expect(next.scripts.items[weapon(p, fullType).magazineType!]).toBeTruthy();
    expect(gunMagazines(next, fullType)).toEqual([]);
    expect(Object.values(next.gunworks.magazines.weaponProfiles).flat()).not.toContain(fullType);
  });

  it('undo puts the dropped clip and the magazine back', () => {
    const { p, fullType } = gun('assault-rifle', ['load', 'loadShort']);
    const { next, inverse } = applyPatch(p, changeReloadTypePatch(p, fullType, 'doublebarrel')!.patch);
    const back = apply(next, inverse);
    expect(back.anims.clips.c_loadShort).toBeTruthy();
    expect(weapon(back, fullType).magazineType).toBe(weapon(p, fullType).magazineType);
    expect(back.gunworks.weapons[fullType].reload[0].archetype).toBe('magazine');
  });

  it('a break action becomes a rifle: clears the open model and its moments, makes it a magazine', () => {
    let { p, fullType } = gun('break-action', ['load', 'rack']);
    const slot = openModelSlot(p, fullType)!;
    p = apply(p, { label: 'open', ops: [...slot.ops, ...actionModelOps(apply(p, { label: 's', ops: slot.ops }), fullType, slot.modelId)] });
    p = apply(p, setPath('ev', ['anims', 'clips', 'c_load', 'events'], setActionAt([], true, 0.2, `TestGuns.${slot.modelId}`)));
    const change = changeReloadTypePatch(p, fullType, 'magazine')!;
    expect(change.openCleared).toBe(true);
    const next = apply(p, change.patch);
    const mag = weapon(next, fullType).magazineType!;
    expect(change.magazine).toBe(mag);
    expect(next.scripts.items[mag].raw).toMatchObject({ MaxAmmo: [30], GunType: [fullType], AmmoType: [weapon(p, fullType).ammoType] });
    expect(gunMagazines(next, fullType)).toEqual([mag]);
    expect(weapon(next, fullType).maxAmmo).toBe(30);
    expect(next.gunworks.weapons[fullType].animatedParts).toBeUndefined();
    expect(actionMoments(next.anims.clips.c_load.events)).toEqual([]);
    expect(next.gunworks.weapons[fullType].reload[0].shortRackAfterInsert).toBe(true);
  });

  it('there and back relinks the magazine it had instead of making a second', () => {
    const { p, fullType } = gun('assault-rifle', []);
    const first = weapon(p, fullType).magazineType;
    const shot = apply(p, changeReloadTypePatch(p, fullType, 'doublebarrel')!.patch);
    const back = changeReloadTypePatch(shot, fullType, 'magazine')!;
    expect(back.magazine).toBe(first);
    const next = apply(shot, back.patch);
    expect(Object.values(next.scripts.items).filter((i) => i.kind === 'magazine')).toHaveLength(1);
  });

  it('the Problems fix for a magazine gun with no magazine now works', () => {
    let { p, fullType } = gun('assault-rifle', []);
    p = apply(p, setPath('no mag', ['scripts', 'items', fullType, 'magazineType'], undefined));
    p = apply(p, { label: 'no mags', ops: [{ op: 'delete', path: ['scripts', 'items', `${fullType}Magazine`] }] });
    expect(Object.values(p.scripts.items).some((i) => i.kind === 'magazine')).toBe(false);
    const finding = { fix: { label: 'Create a magazine for me', kind: 'createMagazine', args: { fullType } } } as never;
    expect(canFix(finding)).toBe(true);
    const next = apply(p, fixFor(p, finding)!);
    expect(gunMagazines(next, fullType)).toHaveLength(1);
  });

  it('the same type changes nothing', () => {
    const { p, fullType } = gun('break-action', []);
    expect(changeReloadTypePatch(p, fullType, 'doublebarrel')).toBeNull();
  });
});

describe('the open-action model', () => {
  it('is made from the gun model the first time and reused after', () => {
    const { p, fullType } = gun('break-action', ['load']);
    const gunModel = weapon(p, fullType).modelId;
    const first = openModelSlot(p, fullType)!;
    expect(first.modelId).toBe(`${gunModel}_OPEN`);
    const made = apply(p, { label: 'make', ops: first.ops });
    expect(made.scripts.models[first.modelId].attachments).toEqual(p.scripts.models[gunModel].attachments);
    expect(openModelSlot(made, fullType)).toEqual({ modelId: first.modelId, ops: [] });
  });

  it('choosing it points the action at it and moves the open moments with it', () => {
    let { p, fullType } = gun('break-action', ['load']);
    p = apply(p, setPath('ev', ['anims', 'clips', 'c_load', 'events'], setActionAt([], true, 0.3, 'TestGuns.Old')));
    p = apply(p, setPath('m', ['scripts', 'models', 'Other'], { ...p.scripts.models[weapon(p, fullType).modelId], id: 'Other' }));
    const next = apply(p, { label: 'choose', ops: actionModelOps(p, fullType, 'Other') });
    expect(next.gunworks.weapons[fullType].animatedParts?.models?.open).toBe('TestGuns.Other');
    expect(next.anims.clips.c_load.events.find((e) => e.event === 'changeWeaponSprite')?.value).toBe('TestGuns.Other');
    expect(openModelSlot(next, fullType)!.modelId).toBe('Other');
  });
});
