import { describe, expect, it } from 'vitest';

const animates = (tracks: string[], bone: string): boolean =>
  tracks.some((raw) => {
    const n = raw.replace(/\.[^.]+$/, '');
    return n === bone || n.endsWith(`/${bone}`) || n.endsWith(`[${bone}]`);
  });

describe('finding a bone track by name', () => {
  it('matches a plain node track', () => {
    expect(animates(['Bip01_Prop2.quaternion'], 'Bip01_Prop2')).toBe(true);
  });

  it('matches a bone of a skinned mesh, which is what broke', () => {
    expect(animates(['.bones[Bip01_Prop2].quaternion'], 'Bip01_Prop2')).toBe(true);
  });

  it('matches a node addressed through its parent', () => {
    expect(animates(['Armature/Bip01_Prop2.position'], 'Bip01_Prop2')).toBe(true);
  });

  it('says no when the clip has no track for that bone', () => {
    const tracks = ['Bip01_Prop1.quaternion', '.bones[Bip01_L_Hand].quaternion', 'Bip01_Spine.position'];
    expect(animates(tracks, 'Bip01_Prop2')).toBe(false);
    expect(animates(tracks, 'Bip01_Prop1')).toBe(true);
  });

  it('does not match a bone whose name merely ends with the one asked for', () => {
    expect(animates(['.bones[Bip01_L_Hand].quaternion'], 'Hand')).toBe(false);
    expect(animates(['Extra_Bip01_Prop2.quaternion'], 'Bip01_Prop2')).toBe(false);
  });

  it('handles an empty clip without throwing', () => {
    expect(animates([], 'Bip01_Prop2')).toBe(false);
  });
});
