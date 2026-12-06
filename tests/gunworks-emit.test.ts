import { describe, expect, it } from 'vitest';
import { emitGunworksLua, isPlaceholderReload, reloadRejection, restoreStatsFor } from '@core/emit/gunworks-emit';
import { luaNumber, luaValue, raw } from '@core/lua/lua-value';
import { GUNWORKS_RECEIVERS, scanCalls } from '@core/lua/lua-scan';
import { planFiles } from '@core/emit/plan';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import type { ReloadProfile, WeaponPackProject } from '@core/model/project';

const dec = new TextDecoder();

function pack(recipeId = 'assault-rifle', name = 'AK 74') {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns', author: 'me' });
  const g = gunFromRecipe(recipeById(recipeId)!, p, { displayName: name });
  p = applyPatch(p, addGunPatch(g, p)).next;
  return { project: p, fullType: g.fullType };
}

const luaOf = (p: WeaponPackProject, file: string): string | null => {
  const f = planFiles(p).files.find((x) => x.path.endsWith(file));
  return f ? dec.decode(f.bytes) : null;
};

describe('lua values', () => {
  it('writes bare keys where Lua allows and quotes where it does not', () => {
    expect(luaValue({ animId: 'X', 'Base.M16': 1 })).toContain('animId = "X"');
    expect(luaValue({ animId: 'X', 'Base.M16': 1 })).toContain('["Base.M16"] = 1');
  });

  it('never emits a Lua keyword as a bare key', () => {
    expect(luaValue({ end: 1 })).toContain('["end"] = 1');
  });

  it('keeps clip lengths exact instead of leaking float noise', () => {
    expect(luaNumber(26.3333)).toBe('26.3333');
    expect(luaNumber(0.1 + 0.2)).toBe('0.3');
    expect(luaNumber(6)).toBe('6');
  });

  it('emits enum references unquoted', () => {
    expect(luaValue({ type: raw('AmmoType.BULLETS_556') })).toContain('type = AmmoType.BULLETS_556');
  });

  it('is deterministic regardless of key insertion order', () => {
    const a = luaValue({ b: 1, a: 2, c: 3 });
    const b = luaValue({ c: 3, a: 2, b: 1 });
    expect(a).toBe(b);
  });
});

describe('reload registration', () => {
  const base: ReloadProfile = {
    id: 'r1', animId: 'TestGunsAK74', archetype: 'magazine', style: 'sprite',
    sprite: { loaded: 'TestGuns.AK74', unloaded: 'TestGuns.AK74_NoMag' },
    magItem: 'TestGuns.AK74Magazine',
    shortRackAfterInsert: true, stages: {},
  };

  it('accepts a complete sprite profile', () => {
    expect(reloadRejection(base)).toBeNull();
  });

  it.each([
    ['sprite.loaded', { ...base, sprite: { loaded: '', unloaded: 'x' } }],
    ['sprite.unloaded', { ...base, sprite: { loaded: 'x', unloaded: '' } }],
    ['magItem', { ...base, magItem: undefined }],
    ['animId', { ...base, animId: '' }],
  ])('rejects a sprite profile missing %s', (field, profile) => {
    expect(reloadRejection(profile as ReloadProfile)).toContain(field.split('.').pop()!);
  });

  it('accepts style none on a magazine gun, which Gunworks plays as an animation-only profile', () => {
    const r = reloadRejection({ ...base, style: 'none', sprite: undefined, magItem: undefined });
    expect(r).toBeNull();
  });

  it('accepts style none on a non-magazine gun', () => {
    const r = reloadRejection({ ...base, archetype: 'boltactionnomag', style: 'none', sprite: undefined, magItem: undefined });
    expect(r).toBeNull();
  });

  it('rejects an attachments profile with no magItem, as Gunworks does', () => {
    const r = reloadRejection({ ...base, style: 'attachments', sprite: undefined, magItem: undefined, attachments: { magPart: 'mag', parts: { mag: { partType: 'Clip', itemType: 'X.Mag' } } } });
    expect(r).toContain('magItem');
  });

  it('rejects an attachments profile whose magPart names no part', () => {
    const r = reloadRejection({
      ...base, style: 'attachments', sprite: undefined, magItem: 'X.Mag',
      attachments: { magPart: 'mag', parts: {} },
    });
    expect(r).toContain('magPart');
  });
});

describe('a freshly created gun', () => {
  it('seeds a placeholder reload rather than one the framework would refuse', () => {
    const { project, fullType } = pack();
    const profile = project.gunworks.weapons[fullType].reload[0];
    expect(isPlaceholderReload(profile)).toBe(true);
  });

  it('emits no RegisterWeapon for it, so the gun keeps the vanilla reload cleanly', () => {
    const { project } = pack();
    const lua = luaOf(project, 'RegisterWeapons.lua');
    expect(lua).toBeNull();
  });

  it('still emits the rest of its Gunworks setup', () => {
    const { project, fullType } = pack();
    const rof = luaOf(project, 'RegisterRateOfFire.lua');
    expect(rof).toContain('RateOfFire.RegisterMultipleWeapons');
    expect(rof).toContain(fullType);
    expect(luaOf(project, 'RegisterMagazines.lua')).toContain('Magazine.RegisterMagazineProfile');
  });
});

describe('restore stats', () => {
  it('is the sorted union of every stat the modifiers touch', () => {
    const mods = [
      { op: 'multiply' as const, stat: 'MaxDamage' as const, factor: 0.7 },
      { op: 'multiply' as const, stat: 'MinDamage' as const, factor: 0.7 },
      { op: 'multiply' as const, stat: 'MaxDamage' as const, factor: 0.9 },
    ];
    expect(restoreStatsFor(mods)).toEqual(['MaxDamage', 'MinDamage']);
  });

  it('drops names the framework has no accessor for, because they would throw at boot', () => {
    const mods = [{ op: 'set' as const, stat: 'NotARealStat' as never, value: 1 }];
    expect(restoreStatsFor(mods)).toEqual([]);
  });

  it('is emitted alongside the modifiers that need it', () => {
    const { project } = pack();
    const p = applyPatch(project, setPath('ammo stats', ['gunworks', 'ammo', 'ammoStats'], {
      '556_mil': [{ op: 'multiply', stat: 'MaxDamage', factor: 0.7 }],
    })).next;
    const lua = luaOf(p, 'RegisterAmmo.lua')!;
    expect(lua).toContain('Ammo.RegisterMultipleAmmoStats');
    expect(lua).toContain('StatsFactory.Multiply("MaxDamage", 0.7)');
    expect(lua).toContain('Ammo.RegisterRestoreStats({ "MaxDamage" })');
  });
});

describe('durations', () => {
  it('come from the clip lengths and are never stored separately', () => {
    const { project, fullType } = pack('pump-shotgun', 'Trench Gun');
    const profile = project.gunworks.weapons[fullType].reload[0];
    const p = applyPatch(project, setPath('build reload', ['gunworks', 'weapons', fullType, 'reload'], [{
      ...profile,
      stages: {
        load: { clipId: 'c1', blendTime: 0.2, clipLength: 3.5 },
        rack: { clipId: 'c2', blendTime: 0.6, clipLength: 1.25 },
      },
    }])).next;

    const lua = luaOf(p, 'RegisterWeapons.lua')!;
    expect(lua).toContain('load = 3.5');
    expect(lua).toContain('rack = 1.25');
    expect(JSON.stringify(p.gunworks)).not.toContain('durations');
  });
});

describe('when clauses', () => {
  const twoVariants = (p: WeaponPackProject, fullType: string) => {
    const base = {
      ...p.gunworks.weapons[fullType].reload[0],
      style: 'sprite' as const,
      sprite: { loaded: 'TestGuns.AK74', unloaded: 'TestGuns.AK74_NoMag' },
      magItem: 'TestGuns.AK74Magazine',
      stages: { load: { clipId: 'c', blendTime: 0.2, clipLength: 2 } },
    };
    return applyPatch(p, setPath('variants', ['gunworks', 'weapons', fullType, 'reload'], [
      { ...base, id: 'drum', animId: 'AK74Drum', when: { attach: 'TestGuns.DrumMag', present: true } },
      { ...base, id: 'plain', animId: 'AK74' },
    ])).next;
  };

  it('survives the export instead of being silently dropped', () => {
    const { project, fullType } = pack();
    const lua = luaOf(twoVariants(project, fullType), 'RegisterWeapons.lua')!;
    expect(lua).toContain('attach = "TestGuns.DrumMag"');
    expect(lua).toContain('present = true');
  });

  it('goes through the facade, which is what turns it into a predicate', () => {
    const { project, fullType } = pack();
    const lua = luaOf(twoVariants(project, fullType), 'RegisterWeapons.lua')!;
    expect(lua).toContain('local Gunworks = require("WeaponSystems/Gunworks")');
    expect(lua).toContain('Gunworks.RegisterWeapon("TestGuns.AK74"');
    expect(lua).not.toContain('matches');
  });

  it('writes several variants as a list and a lone profile bare', () => {
    const { project, fullType } = pack();
    const many = luaOf(twoVariants(project, fullType), 'RegisterWeapons.lua')!;
    expect(many).toMatch(/reload = \{\s+\{/);

    const one = applyPatch(project, setPath('one', ['gunworks', 'weapons', fullType, 'reload'], [{
      ...project.gunworks.weapons[fullType].reload[0],
      style: 'sprite', sprite: { loaded: 'a', unloaded: 'b' }, magItem: 'TestGuns.AK74Magazine',
      stages: { load: { clipId: 'c', blendTime: 0.2, clipLength: 2 } },
    }])).next;
    expect(luaOf(one, 'RegisterWeapons.lua')!).toMatch(/reload = \{\s+animId/);
  });

  it('carries a grip variant too', () => {
    const { project, fullType } = pack();
    const p = applyPatch(project, setPath('grip', ['gunworks', 'weapons', fullType, 'grip'], [
      { id: 'g1', animId: 'AK74Grip', when: { attach: 'Foregrip', present: true } },
    ])).next;
    const lua = luaOf(p, 'RegisterWeapons.lua')!;
    expect(lua).toContain('grip = {');
    expect(lua).toContain('attach = "Foregrip"');
  });

  it('registers moving parts with the gun rather than in a second file', () => {
    const { project, fullType } = pack();
    const p = applyPatch(project, setPath('parts', ['gunworks', 'weapons', fullType, 'animatedParts'], {
      attachments: { open: 'TestGuns.SlideOpen', locked: 'TestGuns.SlideLocked' },
    })).next;
    expect(luaOf(p, 'RegisterWeapons.lua')!).toContain('animatedParts = {');
    expect(luaOf(p, 'RegisterMovingParts.lua')).toBeNull();
  });
});

describe('required attachments', () => {
  const withRule = (p: WeaponPackProject, parents: unknown) =>
    applyPatch(p, setPath('req', ['gunworks', 'requiredAttachments'], [
      { childType: 'TestGuns.Scope', parents },
    ])).next;

  it('writes a bare list for any-of', () => {
    const { project } = pack();
    const lua = luaOf(withRule(project, ['TestGuns.Rail', 'TestGuns.RIS']), 'RegisterAttachments.lua')!;
    expect(lua).toContain('{ "TestGuns.RIS", "TestGuns.Rail" }');
  });

  it('writes the explicit form for mixed rules', () => {
    const { project } = pack();
    const lua = luaOf(withRule(project, { all: ['TestGuns.Rail'], any: ['TestGuns.RingA', 'TestGuns.RingB'] }), 'RegisterAttachments.lua')!;
    expect(lua).toContain('all = { "TestGuns.Rail" }');
    expect(lua).toContain('any = { "TestGuns.RingA", "TestGuns.RingB" }');
  });
});

describe('anim nodes', () => {
  const withStages = (recipeId: string, name: string) => {
    const { project, fullType } = pack(recipeId, name);
    const base = project.gunworks.weapons[fullType].reload[0];
    let p = applyPatch(project, setPath('clips', ['anims', 'clips'], {
      c: {
        id: 'c', animName: 'Bob_Test', lengthSeconds: 2,
        source: { kind: 'import', assetId: 'a', format: 'glb', propFix: true },
        events: [{ event: 'gwSetProp', timePc: 0.4, value: 'TestGuns.AK74Magazine' }],
      },
    })).next;
    p = applyPatch(p, setPath('stages', ['gunworks', 'weapons', fullType, 'reload'], [{
      ...base,
      style: 'sprite', sprite: { loaded: 'a', unloaded: 'b' }, magItem: 'TestGuns.AK74Magazine',
      stages: {
        load: { clipId: 'c', blendTime: 0.2, clipLength: 2 },
        unload: { clipId: 'c', blendTime: 0.2, clipLength: 2 },
      },
    }])).next;
    return p;
  };

  it('lands under AnimSets/player/actions, where the engine looks', () => {
    const p = withStages('assault-rifle', 'AK 74');
    const paths = planFiles(p).files.map((f) => f.path);
    expect(paths.some((x) => x.endsWith('AnimSets/player/actions/TestGunsAK74_Load.xml'))).toBe(true);
  });

  it('marks a magazine unload to play backwards', () => {
    const p = withStages('assault-rifle', 'AK 74');
    const unload = planFiles(p).files.find((f) => f.path.endsWith('_Unload.xml'))!;
    expect(dec.decode(unload.bytes)).toContain('<m_AnimReverse>true</m_AnimReverse>');
  });

  it('plays an unload made from the reversed reload as it is', () => {
    let p = withStages('assault-rifle', 'AK 74');
    p = applyPatch(p, setPath('reversed', ['anims', 'clips', 'c', 'reverseOf'], 'c0')).next;
    const unload = planFiles(p).files.find((f) => f.path.endsWith('_Unload.xml'))!;
    expect(dec.decode(unload.bytes)).not.toContain('m_AnimReverse');
  });

  it('does not mark a pump shotgun unload, which is not a reversed load', () => {
    const p = withStages('pump-shotgun', 'Trench Gun');
    const unload = planFiles(p).files.find((f) => f.path.endsWith('_Unload.xml'))!;
    expect(dec.decode(unload.bytes)).not.toContain('m_AnimReverse');
  });

  it('carries the markers the author placed into the node', () => {
    const p = withStages('assault-rifle', 'AK 74');
    const load = planFiles(p).files.find((f) => f.path.endsWith('_Load.xml'))!;
    const xml = dec.decode(load.bytes);
    expect(xml).toContain('<m_EventName>gwSetProp</m_EventName>');
    expect(xml).toContain('<m_TimePc>0.4000</m_TimePc>');
  });

  it('emits no node for a gun still on the vanilla animation', () => {
    const { project } = pack();
    expect(planFiles(project).files.some((f) => f.path.includes('AnimSets'))).toBe(false);
  });
});

describe('the output reads back', () => {
  it('parses with the same scanner used on shipped packs', () => {
    const { project, fullType } = pack();
    const p = applyPatch(project, setPath('ammo family', ['gunworks', 'ammo', 'itemFamilies'], {
      test_556: [fullType],
    })).next;

    const lua = luaOf(p, 'RegisterAmmo.lua')!;
    const calls = scanCalls(lua, GUNWORKS_RECEIVERS);
    const call = calls.find((c) => c.fn === 'RegisterItemWithFamily');
    expect(call).toBeTruthy();
    expect(call!.confidence).toBe('literal');
    expect(call!.args?.[0]).toBe('test_556');
    expect(call!.args?.[1]).toEqual([fullType]);
  });

  it('wires every file to OnGameBoot, which is when the framework expects registration', () => {
    const { project } = pack();
    for (const f of planFiles(project).files.filter((x) => x.path.includes('/lua/shared/'))) {
      const body = dec.decode(f.bytes);
      if (!body.includes('WeaponSystems/Utils/')) continue;
      expect(body).toMatch(/Events\.OnGameBoot\.Add\(\w+\)/);
    }
  });

  it('is byte-identical across two exports of the same project', () => {
    const { project } = pack();
    const a = emitGunworksLua(project).files.map((f) => f.body).join('\n');
    const b = emitGunworksLua(structuredClone(project)).files.map((f) => f.body).join('\n');
    expect(a).toBe(b);
  });
});
