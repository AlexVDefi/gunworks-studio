import { describe, expect, it } from 'vitest';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { GUN_TYPE_RECIPES, recipeById } from '@core/model/recipes';
import { vanillaAmmo } from '@core/gunworks/vanilla-ammo';
import { applyPatch } from '@core/model/patch';
import type { WeaponItemDef, WeaponPackProject } from '@core/model/project';
import { emitItemBlock } from '@core/emit/script-emit';
import { setMagazineRoundsPatch } from '@core/model/ammo';
import { newItemPatch } from '@core/model/items';
import { validate } from '@core/validate/rules';
import { canFix, fixFor } from '@core/validate/fixes';

function pack(recipe: string) {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns' }) as WeaponPackProject;
  const g = gunFromRecipe(recipeById(recipe)!, p, { displayName: 'Gun', round: null });
  p = applyPatch(p, addGunPatch(g, p)).next;
  return { p, gun: g.fullType };
}
const lines = (p: WeaponPackProject, gun: string) => emitItemBlock(p.scripts.items[gun] as WeaponItemDef).map((l) => l.trim());

describe('the round a new gun fires', () => {
  it('is a game round matched to its type, with no new round in the pack', () => {
    let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns' }) as WeaponPackProject;
    const g = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'AK' });
    p = applyPatch(p, addGunPatch(g, p)).next;
    expect((p.scripts.items[g.fullType] as WeaponItemDef).ammoType).toBe('base:bullets_556');
    expect(p.scripts.items[g.magazine!.id].raw.AmmoType).toEqual(['base:bullets_556']);
    expect(Object.values(p.scripts.items).some((i) => i.kind === 'ammo')).toBe(false);
    expect(p.scripts.registries.ammoTypes).toEqual([]);
    expect(validate(p).filter((f) => f.severity === 'blocker' && /AMMO|PACK003/.test(f.rule))).toEqual([]);
  });

  it('is a Gunworks round when one is asked for', () => {
    const p = emptyProject({ modId: 'TestGuns', name: 'Test Guns' }) as WeaponPackProject;
    const g = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'AK', round: 'swmg:bullet_762x39' });
    expect(g.weapon.ammoType).toBe('swmg:bullet_762x39');
    expect(g.bullet).toBeUndefined();
  });

  it('every type names a round the game or Gunworks has', () => {
    for (const r of GUN_TYPE_RECIPES) expect(vanillaAmmo(r.round), r.id).toBeDefined();
  });
});

describe('a gun made from a type', () => {
  it('can hit, and does not tire the shooter or sound like a bat', () => {
    const { p, gun } = pack('assault-rifle');
    const out = lines(p, gun);
    expect(out).toContain('HitChance = 50,');
    expect(out).toContain('UseEndurance = false,');
    expect(out).toContain('ImpactSound = null,');
    expect(out).toContain('IdleAnim = Idle_Weapon2,');
    expect(validate(p).filter((f) => f.rule === 'GUN001')).toEqual([]);
  });

  it('writes racking after a shot in the word the script parser reads', () => {
    const { p, gun } = pack('bolt-action');
    const out = lines(p, gun);
    expect(out).toContain('RackAfterShoot = true,');
    expect(out.some((l) => l.startsWith('RackAfterShot '))).toBe(false);
  });

  it('gives a new round the tag that lets it into ammo straps', () => {
    const { p, gun } = pack('pistol');
    const own = (p.scripts.items[gun] as WeaponItemDef).ammoType!;
    const round = p.scripts.registries.ammoTypes.find((a) => a.id === own)!.item;
    expect(p.scripts.items[round].tags).toContain('base:ammo');
    const made = newItemPatch(p, { kind: 'ammo', displayName: 'Slugs' });
    expect(applyPatch(p, made.patch).next.scripts.items[made.fullType].tags).toContain('base:ammo');
  });
});

describe('a gun that was made before its handling was', () => {
  const stripped = () => {
    const { p, gun } = pack('battle-rifle');
    const g = p.scripts.items[gun] as WeaponItemDef;
    const { HitChance: _h, PushBackMod: _p, ...stats } = g.stats;
    const raw = Object.fromEntries(Object.entries(g.raw).filter(([k]) => /Sound$|Anim$|^SubCategory$|^AttachmentType$|^MuzzleFlashModelKey$/.test(k) && k !== 'IdleAnim' && k !== 'ImpactSound'));
    const next = applyPatch(p, { label: 'old', ops: [{ op: 'set', path: ['scripts', 'items', gun], value: { ...g, stats, raw } }] }).next;
    return { p: next, gun };
  };

  it('is reported, with the game gun it would be brought into line with', () => {
    const { p, gun } = stripped();
    const found = validate(p).filter((f) => f.rule === 'GUN001');
    expect(found).toHaveLength(1);
    expect(found[0].where.gun).toBe(gun);
    expect(found[0].fix?.label).toBe('Copy the AssaultRifle2 handling');
    expect(canFix(found[0])).toBe(true);
  });

  it('is repaired in one step without touching what it already says', () => {
    const { p, gun } = stripped();
    const before = p.scripts.items[gun] as WeaponItemDef;
    const next = applyPatch(p, fixFor(p, validate(p).find((f) => f.rule === 'GUN001')!)!).next;
    const out = lines(next, gun);
    expect(out).toContain('HitChance = 50,');
    expect(out).toContain('UseEndurance = false,');
    expect(out).toContain('StopPower = 2,');
    expect((next.scripts.items[gun] as WeaponItemDef).raw.EquipSound).toEqual(before.raw.EquipSound);
    expect(validate(next).filter((f) => f.rule === 'GUN001')).toEqual([]);
  });
});

describe('how many rounds a magazine holds', () => {
  it('is also how many the gun that comes with it holds', () => {
    const { p, gun } = pack('smg');
    const mag = (p.scripts.items[gun] as WeaponItemDef).magazineType!;
    const next = applyPatch(p, setMagazineRoundsPatch(p, mag, 50)).next;
    expect(next.scripts.items[mag].raw.MaxAmmo).toEqual([50]);
    expect(lines(next, gun)).toContain('MaxAmmo = 50,');
    expect(lines(next, gun).filter((l) => l.startsWith('MaxAmmo ')).length).toBe(1);
  });
});

describe('a gun listed under rounds nothing defines', () => {
  it('is no longer how a new gun starts', () => {
    const { p } = pack('assault-rifle');
    expect(p.gunworks.ammo.itemFamilies).toEqual({});
    expect(validate(p).filter((f) => f.rule === 'GW017')).toEqual([]);
  });

  it('is reported in an older pack and taken out of the list in one step', () => {
    const { p, gun } = pack('assault-rifle');
    const old = applyPatch(p, { label: 'old', ops: [{ op: 'set', path: ['gunworks', 'ammo', 'itemFamilies'], value: { Gun_ammo: [gun] } }] }).next;
    const found = validate(old).filter((f) => f.rule === 'GW017');
    expect(found).toHaveLength(1);
    expect(found[0].where.gun).toBe(gun);
    const next = applyPatch(old, fixFor(old, found[0])!).next;
    expect(next.gunworks.ammo.itemFamilies).toEqual({});
  });

  it('is left alone once the pack says which rounds they are', () => {
    const { p, gun } = pack('assault-rifle');
    const ok = applyPatch(p, { label: 'fam', ops: [{ op: 'set', path: ['gunworks', 'ammo'], value: { families: { Gun_ammo: [{ type: 'Base.556Bullets' }] }, itemFamilies: { Gun_ammo: [gun] }, ammoStats: {} } }] }).next;
    expect(validate(ok).filter((f) => f.rule === 'GW017')).toEqual([]);
  });
});
