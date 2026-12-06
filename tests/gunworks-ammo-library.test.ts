import { describe, expect, it } from 'vitest';
import { GUNWORKS_AMMO_TYPES, isVanillaAmmoType, vanillaAmmo, vanillaRound } from '../core/gunworks/vanilla-ammo';

describe("Gunworks' shared ammunition library", () => {
  it('is read from the framework, not kept by hand', () => {
    expect(GUNWORKS_AMMO_TYPES.length).toBeGreaterThanOrEqual(25);
    expect(GUNWORKS_AMMO_TYPES.every((a) => a.id.startsWith('swmg:') && a.item.startsWith('SWMG.'))).toBe(true);
  });

  it('counts as stock ammo, so a gun firing it is not told its round belongs to another mod', () => {
    expect(isVanillaAmmoType('swmg:bullet_9x19')).toBe(true);
    expect(vanillaAmmo('SWMG:bullet_9x19')?.item).toBe('SWMG.9x19_Bullet');
    expect(vanillaRound('SWMG.9x19_Bullet')?.label).toBe('9x19mm');
  });
});
