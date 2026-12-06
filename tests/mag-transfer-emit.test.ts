import { describe, expect, it } from 'vitest';
import { planFiles } from '@core/emit/plan';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import { propChoices } from '@core/anim/prop-choices';
import type { ReloadProfile, WeaponPackProject } from '@core/model/project';

function packWithMarkers(style: ReloadProfile['style']) {
  let p = emptyProject({ modId: 'NA', name: 'NA' }) as WeaponPackProject;
  const g = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'G36C' });
  p = applyPatch(p, addGunPatch(g, p)).next;
  const mag = propChoices(p, g.fullType)[0].item;
  p = applyPatch(p, setPath('clip', ['anims', 'clips', 'c1'], {
    id: 'c1', animName: 'Bob_G36C_Load', lengthSeconds: 1.7,
    source: { kind: 'baseDelta', baseClip: 'Bob_Reload_Rifle_Load', baseFrom: 'cleanBase', deltas: {}, order: 'XYZ', mode: 'post' },
    events: [
      { event: 'loadFinished', time: 'End' },
      { event: 'gwSetProp', timePc: 0.2, value: mag },
      { event: 'gwPartToGun', timePc: 0.65, value: mag },
    ],
  })).next;
  const base = p.gunworks.weapons[g.fullType].reload[0];
  p = applyPatch(p, setPath('reload', ['gunworks', 'weapons', g.fullType, 'reload'], [{
    ...base, animId: 'G36C', style, magItem: mag,
    sprite: style === 'sprite' ? { loaded: 'NA.G36C', unloaded: 'NA.G36C_NoMag' } : undefined,
    attachments: style === 'attachments'
      ? { magPart: 'mag', parts: { mag: { partType: 'NAmag', itemType: 'NA.MagOnGun' } } }
      : undefined,
    stages: { load: { clipId: 'c1', blendTime: 0.2, clipLength: 1.7 } },
  }])).next;
  const { files } = planFiles(p, {});
  const text = (end: string) => new TextDecoder().decode(files.find((f) => f.path.endsWith(end))!.bytes);
  return { mag, node: text('G36C_Load.xml'), lua: text('RegisterWeapons.lua') };
}

describe('a magazine moved by the reload timeline', () => {
  it('goes back on the gun as the mag part when the gun shows its magazine as a part', () => {
    const { node } = packWithMarkers('attachments');
    expect(node).toContain('<m_EventName>changeWeaponPart</m_EventName>');
    expect(node).toContain('<m_ParameterValue>NA.MagOnGun</m_ParameterValue>');
    expect(node).not.toContain('gwPartToGun');
  });

  it('goes back on the gun as the loaded model for a sprite swap', () => {
    const { node } = packWithMarkers('sprite');
    expect(node).toContain('<m_EventName>changeWeaponSprite</m_EventName>');
    expect(node).toContain('<m_ParameterValue>NA.G36C</m_ParameterValue>');
  });

  it.each(['attachments', 'sprite'] as const)('empties the hand the magazine left (%s), so it is not shown twice', (style) => {
    const { node } = packWithMarkers(style);
    const events = [...node.matchAll(/<m_EventName>(\w+)<\/m_EventName>\s*<m_TimePc>([\d.]+)<\/m_TimePc>\s*<m_ParameterValue>([^<]*)<\/m_ParameterValue>/g)]
      .map((m) => `${m[1]}@${m[2]}=${m[3]}`);
    expect(events).toContain('gwSetProp@0.6500=');
  });

  it('lists every item the markers put in a hand, or a server drops them', () => {
    const { lua, mag } = packWithMarkers('attachments');
    expect(lua).toMatch(new RegExp(`partState = \\{\\s*props = \\{\\s*"${mag.replace('.', '\\.')}"`));
  });
});
