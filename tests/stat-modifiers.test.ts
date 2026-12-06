import { describe, expect, it } from 'vitest';
import { describeModifier, newModifier, retype } from '../src/ui/StatModifiers';
import { supportsArithmetic, type StatName } from '@core/gunworks/stat-registry';
import type { StatModifier } from '@core/model/project';

const stat = (s: string) => s as StatName;

describe('what a new change starts as', () => {
  it('a number starts as a multiply of 1, which is visibly "no change yet"', () => {
    const m = newModifier(stat('MaxDamage'));
    expect(m).toEqual({ op: 'multiply', stat: 'MaxDamage', factor: 1 });
    expect(describeModifier(m)).toBe('MaxDamage unchanged.');
  });

  it('a sound name starts as a set, because it cannot be multiplied', () => {
    expect(newModifier(stat('BreakSound')).op).toBe('set');
    expect(supportsArithmetic(stat('BreakSound'))).toBe(false);
  });

  it('a yes/no stat starts as a set to yes rather than an empty string', () => {
    expect(newModifier(stat('ContainsClip'))).toEqual({ op: 'set', stat: 'ContainsClip', value: true });
  });
});

describe('changing the op', () => {
  it('carries the number across rather than resetting it', () => {
    const m: StatModifier = { op: 'multiply', stat: stat('MaxDamage'), factor: 0.8 };
    expect(retype(m, 'adjust', m.stat)).toEqual({ op: 'adjust', stat: 'MaxDamage', offset: 0.8 });
  });

  it('never lands a multiply on zero, which would zero the stat for good', () => {
    const m: StatModifier = { op: 'adjust', stat: stat('MaxDamage'), offset: 0 };
    expect(retype(m, 'multiply', m.stat)).toEqual({ op: 'multiply', stat: 'MaxDamage', factor: 1 });
  });

  it('keeps a set value when the stat it moves to is still a set', () => {
    const m: StatModifier = { op: 'set', stat: stat('BreakSound'), value: 'M16Break' };
    expect(retype(m, 'set', stat('ClickSound'))).toEqual({ op: 'set', stat: 'ClickSound', value: 'M16Break' });
  });
});

describe('the sentence under each row', () => {
  it('reads a multiplier as a percentage, in the direction it moves', () => {
    expect(describeModifier({ op: 'multiply', stat: stat('SoundRadius'), factor: 0.4 }))
      .toBe('SoundRadius down 60% while this is on.');
    expect(describeModifier({ op: 'multiply', stat: stat('MaxDamage'), factor: 1.25 }))
      .toBe('MaxDamage up 25% while this is on.');
  });

  it('reads an offset as a plain amount, never as a signed number', () => {
    expect(describeModifier({ op: 'adjust', stat: stat('AimingTime'), offset: -2 }))
      .toBe('AimingTime down 2 while this is on.');
    expect(describeModifier({ op: 'adjust', stat: stat('AimingTime'), offset: 3 }))
      .toBe('AimingTime up 3 while this is on.');
  });

  it('says "unchanged" for the identity of either op, so an untouched row admits it', () => {
    expect(describeModifier({ op: 'multiply', stat: stat('MaxDamage'), factor: 1 })).toMatch(/unchanged/);
    expect(describeModifier({ op: 'adjust', stat: stat('MaxDamage'), offset: 0 })).toMatch(/unchanged/);
  });

  it('reads a set, including the empty one that does nothing', () => {
    expect(describeModifier({ op: 'set', stat: stat('BreakSound'), value: 'M16Break' }))
      .toBe('BreakSound set to M16Break while this is on.');
    expect(describeModifier({ op: 'set', stat: stat('BreakSound'), value: '' }))
      .toBe('BreakSound set to nothing while this is on.');
  });

  it('reads the one list-valued stat as a list', () => {
    expect(describeModifier({ op: 'set', stat: stat('FireModePossibilities'), value: ['Single', 'Auto'] }))
      .toBe('FireModePossibilities set to Single, Auto while this is on.');
  });
});
