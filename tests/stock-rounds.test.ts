import { describe, expect, it } from 'vitest';
import { matchStockRounds } from '@core/gunworks/vanilla-ammo';

const ids = (q: string) => matchStockRounds(q).map((r) => r.id);

describe('finding a round the game or Gunworks already has', () => {
  it('puts the exact calibre first, the game before Gunworks', () => {
    expect(ids('5.56')[0]).toBe('base:bullets_556');
    expect(ids('5.56')).toContain('swmg:bullet_556x45');
    expect(ids('7.62x39')[0]).toBe('swmg:bullet_762x39');
  });

  it('knows the other names a round goes by', () => {
    expect(ids('7.62x51 NATO')).toContain('base:bullets_308');
    expect(ids('12 gauge')).toContain('base:shotgun_shells');
    expect(ids('shotgun shells')[0]).toBe('base:shotgun_shells');
  });

  it('ranks a variant by its words', () => {
    expect(ids('5.56 hollow point')[0]).toBe('swmg:bullet_556x45_hollow_point');
  });

  it('finds nothing for a calibre neither has', () => {
    expect(ids('6.5 Creedmoor')).toEqual([]);
    expect(ids('rounds')).toEqual([]);
  });
});
