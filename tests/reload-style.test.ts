import { describe, expect, it } from 'vitest';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, type Op } from '@core/model/patch';
import type { ReloadStage, ReloadStyle, WeaponPackProject } from '@core/model/project';
import { planFiles } from '@core/emit/plan';
import { validate } from '@core/validate/rules';
import { stagesForProfile } from '@core/model/reload-style';
import { changeReloadTypePatch } from '@core/model/reload-type';

function gun(recipe: string, style: ReloadStyle | undefined, built: ReloadStage[]) {
  let p = emptyProject({ modId: 'Test Guns', name: 'Test Guns' }) as WeaponPackProject;
  const g = gunFromRecipe(recipeById(recipe)!, p, { displayName: 'Gun' });
  p = applyPatch(p, addGunPatch(g, p)).next;
  const base = ['gunworks', 'weapons', g.fullType, 'reload', 0];
  const ops: Op[] = [
    { op: 'set', path: [...base, 'rules'], value: style },
    { op: 'set', path: [...base, 'stages'], value: Object.fromEntries(built.map((s) => [s, { clipId: `c-${s}`, blendTime: 0.2, clipLength: 0.5 }])) },
    ...built.map((s): Op => ({
      op: 'set', path: ['anims', 'clips', `c-${s}`],
      value: { id: `c-${s}`, animName: `Bob_Gun_${s}`, lengthSeconds: 0.5, source: { kind: 'baseDelta', baseClip: 'x', deltas: {} }, events: [] },
    })),
  ];
  p = applyPatch(p, { label: 'setup', ops }).next;
  return { p, fullType: g.fullType };
}

const files = (p: WeaponPackProject): Record<string, string> => Object.fromEntries(
  planFiles(p).files.map((f) => [f.path.split('/').pop()!, new TextDecoder().decode(f.bytes)]),
);
const ending = (out: Record<string, string>, suffix: string): string => Object.entries(out).find(([k]) => k.endsWith(suffix))?.[1] ?? '';

describe('reload styles', () => {
  it('add their steps to the reload type, and only where the type allows them', () => {
    expect(stagesForProfile({ archetype: 'shotgun', rules: 'chamberFirst' })).toEqual(['unload', 'load', 'loadChamber', 'rack', 'rackAim', 'rackOpen', 'rackClose']);
    expect(stagesForProfile({ archetype: 'magazine', rules: 'chamberFirst' })).not.toContain('rackOpen');
    expect(stagesForProfile({ archetype: 'boltactionnomag', rules: 'openToLoad' })).not.toContain('clip');
    expect(stagesForProfile({ archetype: 'boltactionnomag', rules: 'openToLoad' }, { clip: true })).toContain('clip');
  });

  it('a pump that chambers first writes its rules under the pack name and its strokes as their own nodes', () => {
    const { p } = gun('pump-shotgun', 'chamberFirst', ['load', 'rack', 'rackOpen', 'loadChamber', 'rackClose']);
    const out = files(p);
    const weapons = ending(out, 'RegisterWeapons.lua');
    expect(weapons).toContain('rules = "TestGuns_style_chamberFirst"');
    expect(weapons).toMatch(/rackOpen = 0\.5/);
    expect(weapons).toMatch(/loadChamber = 0\.5/);

    const rules = ending(out, 'RegisterReloadRules.lua');
    expect(rules).toContain('local ReloadRules = require("WeaponSystems/ReloadAnim/Rules")');
    expect(rules).toContain('local ReloadAnim = require("WeaponSystems/Utils/ReloadAnim")');
    expect(rules).toContain('if not ReloadRules.steps.open then');
    expect(rules).toContain('ReloadRules.RACK_PHASE_CLOSE'.replace('ReloadRules', 'ReloadAnim'));
    expect(rules).toContain('ReloadRules.STEP_LOAD_CHAMBER');
    expect(rules).toContain('ReloadRules.Register("TestGuns_chamberFirstWhenEmpty"');
    expect(rules).toContain('ReloadRules.RegisterPreset("TestGuns_style_chamberFirst", { "TestGuns_chamberFirstWhenEmpty", "TestGuns_rackInTwoStrokes" })');
    expect(rules).not.toContain('insertClip');
    expect(rules).not.toMatch(/pcall|ipairs|next\(/);

    const open = ending(out, '_RackOpen.xml');
    expect(open).toContain('<m_Name>GunworksRackPhase</m_Name>');
    expect(open).toContain('<m_StringValue>open</m_StringValue>');
    expect(open).toContain('<m_EventName>rackStart</m_EventName>');
    expect(open).not.toContain('rackBullet');
    const close = ending(out, '_RackClose.xml');
    expect(close).toContain('<m_StringValue>close</m_StringValue>');
    expect(close).toContain('<m_EventName>rackBullet</m_EventName>');
    expect(close).toContain('<m_EventName>rackEnd</m_EventName>');
    const chamber = ending(out, '_LoadChamber.xml');
    expect(chamber).toContain('<m_Name>GunworksReloadStep</m_Name>');
    expect(chamber).toContain('<m_StringValue>loadChamber</m_StringValue>');
    expect(validate(p).filter((f) => f.rule === 'ANIM004')).toEqual([]);
  });

  it('a gun without a style writes no rules file and no rules field', () => {
    const { p } = gun('pump-shotgun', undefined, ['load', 'rack']);
    const out = files(p);
    expect(ending(out, 'RegisterReloadRules.lua')).toBe('');
    expect(ending(out, 'RegisterWeapons.lua')).not.toContain('rules =');
  });

  it('warns while a style step has no animation of its own', () => {
    const { p, fullType } = gun('assault-rifle', 'lockBack', ['load']);
    const found = validate(p).filter((f) => f.rule === 'ANIM004');
    expect(found).toHaveLength(1);
    expect(found[0].where.gun).toBe(fullType);
  });

  it('a magazine gun with an animation-only reload says style none, or Gunworks reads it as a sprite profile', () => {
    const { p } = gun('assault-rifle', undefined, ['load']);
    expect(ending(files(p), 'RegisterWeapons.lua')).toContain('style = "none"');
    const { p: pump } = gun('pump-shotgun', undefined, ['load']);
    expect(ending(files(pump), 'RegisterWeapons.lua')).not.toContain('style =');
  });

  it('changing to a reload type the style does not fit drops the style and its steps', () => {
    const { p, fullType } = gun('pump-shotgun', 'chamberFirst', ['load', 'rackOpen', 'loadChamber']);
    const change = changeReloadTypePatch(p, fullType, 'magazine')!;
    const next = applyPatch(p, change.patch).next.gunworks.weapons[fullType].reload[0];
    expect(next.rules).toBeUndefined();
    expect(change.dropped).toEqual(expect.arrayContaining(['rackOpen', 'loadChamber']));
  });
});
