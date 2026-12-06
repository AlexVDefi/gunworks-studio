import { describe, expect, it } from 'vitest';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch } from '@core/model/patch';
import type { WeaponPackProject } from '@core/model/project';
import { drivenStages, planFiles } from '@core/emit/plan';
import { validate } from '@core/validate/rules';

function withLoad(recipe: string) {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns' }) as WeaponPackProject;
  const g = gunFromRecipe(recipeById(recipe)!, p, { displayName: 'Gun' });
  p = applyPatch(p, addGunPatch(g, p)).next;
  p = applyPatch(p, { label: 'stage', ops: [{ op: 'set', path: ['gunworks', 'weapons', g.fullType, 'reload', 0, 'stages'], value: { load: { clipId: 'c' } } }] }).next;
  p = applyPatch(p, { label: 'clip', ops: [{ op: 'set', path: ['anims', 'clips', 'c'], value: { id: 'c', animName: 'Bob_Gun_load', lengthSeconds: 1.7, source: { kind: 'baseDelta', baseClip: 'x', deltas: {} }, events: [] } }] }).next;
  return { p, gun: g.fullType };
}
const nodes = (p: WeaponPackProject): Record<string, string> => Object.fromEntries(
  planFiles(p).files.filter((f) => f.path.endsWith('.xml')).map((f) => [f.path.split('/').pop()!, new TextDecoder().decode(f.bytes)]),
);
const ending = (out: Record<string, string>, suffix: string): string => Object.entries(out).find(([k]) => k.endsWith(suffix))![1];

describe('the steps the framework plays under the pack own name', () => {
  it('has a node for taking the magazine out, played as the reload backwards', () => {
    const { p, gun } = withLoad('assault-rifle');
    expect(drivenStages(p.gunworks.weapons[gun].reload[0])).toEqual(['load', 'loadShort', 'rack', 'unload']);
    const out = nodes(p);
    const unload = ending(out, '_Unload.xml');
    expect(unload).toContain('<m_AnimName>Bob_Gun_load</m_AnimName>');
    expect(unload).toContain('<m_AnimReverse>true</m_AnimReverse>');
    expect(unload).toContain('<m_EventName>unloadFinished</m_EventName>');
    expect(unload).toContain('<m_Name>isUnloading</m_Name>');
    expect(Object.keys(out).some((k) => k.endsWith('_Rack.xml'))).toBe(true);
    expect(validate(p).filter((f) => f.rule === 'GW012')).toEqual([]);
  });

  it('has a rack node for a gun loaded round by round, from the clip the game racks it with', () => {
    const { p, gun } = withLoad('lever-action');
    expect(drivenStages(p.gunworks.weapons[gun].reload[0])).toEqual(['load', 'rack']);
    const rack = ending(nodes(p), '_Rack.xml');
    expect(rack).toContain('<m_AnimName>Bob_Reload_Lever_Rack</m_AnimName>');
    expect(rack).toContain('<m_EventName>rackBullet</m_EventName>');
  });
});
