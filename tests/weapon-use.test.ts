import { describe, expect, it } from 'vitest';
import { detectWeaponUse } from '@core/model/weapon-use';

const lines = (o: Record<string, string>) => (k: string) => o[k];

describe('what a weapon item is for', () => {
  it.each([
    ['AK47', { Ranged: 'true', SubCategory: 'Firearm', WeaponSprite: 'MarzGuns.AK47', MinDamage: '1.5' }, 'firearm'],
    ['M203_Weapon', { Ranged: 'true', IsAimedFirearm: 'true', WeaponSprite: 'MarzGuns.M203' }, 'firearm'],
    ['Musket', { WeaponSprite: 'X.Musket', Tags: 'base:hasmetal;base:firearm' }, 'firearm'],
    ['World_Army_Rifle_Spawner', { ItemType: 'base:weapon' }, 'spawner'],
    ['Loot_Crate', { ItemType: 'base:weapon' }, 'spawner'],
    ['M67', { SwingAnim: 'Throw', ExplosionPower: '90', WeaponSprite: 'MarzGuns.M67_READY' }, 'thrown'],
    ['40mm_HE_Explosion', { DisplayCategory: 'Explosives', WeaponSprite: 'MarzGuns.M67_READY' }, 'thrown'],
    ['M9_BAYONET', { SubCategory: 'Stab', SwingAnim: 'Stab', WeaponSprite: 'MarzGuns.M9_BAYONET', MinDamage: '0.6' }, 'melee'],
  ] as const)('%s is a %s', (name, script, use) => {
    expect(detectWeaponUse(name, lines(script))).toBe(use);
  });

  it('a gun that names its ammo is a firearm even without Ranged', () => {
    expect(detectWeaponUse('Flintlock', lines({ WeaponSprite: 'X.F', SwingAnim: 'Rifle' }), 'X.Ball')).toBe('firearm');
  });
});
