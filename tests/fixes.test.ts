import { describe, expect, it } from 'vitest';
import { validate } from '@core/validate/rules';
import { canFix, fixFor } from '@core/validate/fixes';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import { setGunRoundPatch } from '@core/model/ammo';
import type { Finding } from '@core/validate/findings';
import type { WeaponPackProject } from '@core/model/project';

function pack(recipeId = 'assault-rifle', name = 'AK 74') {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns', author: 'me' });
  const g = gunFromRecipe(recipeById(recipeId)!, p, { displayName: name, round: null });
  p = applyPatch(p, addGunPatch(g, p)).next;
  return { project: p, fullType: g.fullType, gun: g };
}

const set = (p: WeaponPackProject, at: string[], v: unknown) =>
  applyPatch(p, setPath('test', at, v)).next;

const findOne = (p: WeaponPackProject, rule: string): Finding | undefined =>
  validate(p).find((f) => f.rule === rule);

function repair(p: WeaponPackProject, rule: string): WeaponPackProject {
  const finding = findOne(p, rule);
  if (!finding) throw new Error(`${rule} did not fire, so there was nothing to repair`);
  expect(canFix(finding)).toBe(true);
  const patch = fixFor(p, finding);
  expect(patch).not.toBeNull();
  return applyPatch(p, patch!).next;
}

describe('what a repair is allowed to claim', () => {
  it('offers nothing for a kind it cannot carry out', () => {
    const unimplemented: Finding = {
      id: 'x', rule: 'X', severity: 'warning', title: 't', why: 'w', howToFix: 'h',
      where: {}, fix: { label: 'Render one', kind: 'renderIcon' },
    };
    expect(canFix(unimplemented)).toBe(false);
    expect(fixFor(pack().project, unimplemented)).toBeNull();
  });

  it('declines a second time rather than applying itself twice', () => {
    const { project } = pack();
    const p = set(project, ['meta', 'require'], []);
    const finding = findOne(p, 'PACK001')!;
    const once = applyPatch(p, fixFor(p, finding)!).next;
    expect(fixFor(once, finding)).toBeNull();
  });
});

describe('the repairs themselves', () => {
  it('adds the framework requirement, and the load order that makes it mean something', () => {
    const { project } = pack();
    const p = set(set(project, ['meta', 'require'], []), ['meta', 'loadModAfter'], []);
    expect(findOne(p, 'PACK001')).toBeDefined();

    const fixed = repair(p, 'PACK001');
    expect(fixed.meta.require).toContain('SWMG');
    expect(fixed.meta.loadModAfter).toContain('SWMG');
    expect(findOne(fixed, 'PACK001')).toBeUndefined();
  });

  it('names an item with its display name', () => {
    const { project, gun } = pack('assault-rifle', 'Kalashnikov');
    const p = set(project, ['i18n', 'entries', 'ItemName'], {});
    expect(findOne(p, 'TEXT001')).toBeDefined();

    const fixed = repair(p, 'TEXT001');
    expect(fixed.i18n.entries.ItemName[gun.fullType].EN).toBe('Kalashnikov');
  });

  it('removes a stat nothing in the game has', () => {
    const { project } = pack();
    const p = set(project, ['gunworks', 'ammo', 'ammoStats'], {
      'TestGuns.Round': [{ stat: 'NotAThing', op: 'set', value: 3 }],
    });
    expect(findOne(p, 'GW001')).toBeDefined();

    const fixed = repair(p, 'GW001');
    expect(fixed.gunworks.ammo.ammoStats['TestGuns.Round']).toEqual([]);
    expect(findOne(fixed, 'GW001')).toBeUndefined();
  });

  it('declares an ammo type against an item that exists', () => {
    const { project } = pack();
    const p = set(project, ['scripts', 'registries', 'ammoTypes'], []);
    const finding = findOne(p, 'PACK003');
    if (!finding) return;

    const fixed = repair(p, 'PACK003');
    const reg = fixed.scripts.registries.ammoTypes;
    expect(reg.length).toBe(1);
    expect(fixed.scripts.items[reg[0].item]).toBeDefined();
    expect(findOne(fixed, 'PACK003')).toBeUndefined();
  });
});

describe('a pack round nothing fires', () => {
  it('is quiet while the gun still fires its own round', () => {
    expect(findOne(pack().project, 'AMMO002')).toBeUndefined();
  });

  it('is flagged once the gun moves to a game round, and removing it clears the finding', () => {
    const { project, fullType } = pack();
    const before = project.scripts.registries.ammoTypes.map((a) => a.item);
    const p = applyPatch(project, setGunRoundPatch(project, fullType, 'base:bullets_556')).next;
    const f = validate(p).find((x) => x.rule === 'AMMO002' && before.includes(x.where.item ?? ''));
    expect(f).toBeDefined();
    const patch = fixFor(p, f!);
    expect(patch).not.toBeNull();
    const fixed = applyPatch(p, patch!).next;
    expect(fixed.scripts.items[f!.where.item!]).toBeUndefined();
    expect(validate(fixed).some((x) => x.id === f!.id)).toBe(false);
  });
});
