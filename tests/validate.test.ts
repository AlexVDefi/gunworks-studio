import { describe, expect, it } from 'vitest';
import { validate } from '@core/validate/rules';
import { canFix, fixFor } from '@core/validate/fixes';
import { blocks } from '@core/validate/findings';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import type { WeaponPackProject } from '@core/model/project';

function pack(recipeId = 'assault-rifle', name = 'AK 74') {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns', author: 'me' });
  const g = gunFromRecipe(recipeById(recipeId)!, p, { displayName: name, round: null });
  p = applyPatch(p, addGunPatch(g, p)).next;
  return { project: p, fullType: g.fullType };
}

const set = (p: WeaponPackProject, path: string[], value: unknown): WeaponPackProject =>
  applyPatch(p, setPath('test', path, value)).next;

const rules = (p: WeaponPackProject) => validate(p).map((f) => f.rule);
const find = (p: WeaponPackProject, rule: string) => validate(p).filter((f) => f.rule === rule);

const withReload = (p: WeaponPackProject, fullType: string, patch: Record<string, unknown>) =>
  set(p, ['gunworks', 'weapons', fullType, 'reload'], [{ ...p.gunworks.weapons[fullType].reload[0], ...patch }]);

describe('a gun straight out of the recipe', () => {
  it('has no blockers, because the whole premise is that it is playable immediately', () => {
    const { project } = pack();
    const found = validate(project);
    expect(blocks(found)).toBe(false);
  });

  it('does not complain about its placeholder reload', () => {
    const { project } = pack();
    expect(rules(project)).not.toContain('GW002');
    expect(rules(project)).not.toContain('GW003');
  });
});

describe('GW001 stat names', () => {
  it('blocks a stat the framework has no accessor for', () => {
    const { project } = pack();
    const p = set(project, ['gunworks', 'ammo', 'ammoStats'], {
      hot: [{ op: 'multiply', stat: 'DamageMax', factor: 1.2 }],
    });
    const f = find(p, 'GW001');
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('blocker');
    expect(f[0].detail).toContain('DamageMax');
  });

  it('accepts the correctly spelled one', () => {
    const { project } = pack();
    const p = set(project, ['gunworks', 'ammo', 'ammoStats'], {
      hot: [{ op: 'multiply', stat: 'MaxDamage', factor: 1.2 }],
    });
    expect(find(p, 'GW001')).toHaveLength(0);
  });
});

describe('GW015 a change that resets what the gun is doing', () => {
  it('warns on a folded stock that changes the rounds loaded, and offers to remove it', () => {
    const { project, fullType } = pack();
    const p = set(project, ['gunworks', 'foldingStock'], {
      [fullType]: { modifiers: { folded: [{ op: 'set', stat: 'CurrentAmmoCount', value: 0 }, { op: 'multiply', stat: 'HitChance', factor: 0.9 }] } },
    });
    const f = find(p, 'GW015');
    expect(f.map((x) => x.detail)).toEqual([expect.stringContaining('CurrentAmmoCount')]);
    expect(f[0].where.station).toBe('attachments');
    expect(f[0].fix?.kind).toBe('removeModifier');
  });

  it('leaves a part that changes how the gun is built alone', () => {
    const { project } = pack();
    const p = set(project, ['gunworks', 'partStats'], { 'TestGuns.Scope': [{ op: 'multiply', stat: 'MaxRange', factor: 1.2 }] });
    expect(find(p, 'GW015')).toHaveLength(0);
  });
});

describe('GW002 a reload the framework would refuse', () => {
  it('blocks a sprite profile with no magazine item', () => {
    const { project, fullType } = pack();
    const p = withReload(project, fullType, {
      style: 'sprite',
      sprite: { loaded: 'TestGuns.AK74', unloaded: 'TestGuns.AK74_NoMag' },
      magItem: undefined,
      stages: { load: { clipId: 'c', blendTime: 0.2, clipLength: 2 } },
    });
    const f = find(p, 'GW002');
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('blocker');
    expect(f[0].title).toMatch(/won't play/);
    expect(f[0].detail).toContain('magItem');
  });
});

describe('GW003 style none on a magazine gun', () => {
  it('no longer blocks it: Gunworks plays it as an animation-only profile', () => {
    const { project, fullType } = pack();
    const p = withReload(project, fullType, {
      style: 'none',
      stages: { load: { clipId: 'c', blendTime: 0.2, clipLength: 2 } },
    });
    expect(rules(p)).not.toContain('GW003');
    expect(rules(p)).not.toContain('GW002');
  });

  it('does not fire for a pump shotgun, which reloads through a different code path', () => {
    const { project, fullType } = pack('pump-shotgun', 'Trench Gun');
    const p = withReload(project, fullType, {
      style: 'none',
      stages: { load: { clipId: 'c', blendTime: 0.2, clipLength: 2 } },
    });
    expect(rules(p)).not.toContain('GW003');
  });
});

describe('GW004 the chamber step', () => {
  it('says the standard animation is used, without calling it a fault', () => {
    const { project, fullType } = pack('pump-shotgun', 'Trench Gun');
    const p = withReload(project, fullType, {
      stages: { load: { clipId: 'c', blendTime: 0.2, clipLength: 2 } },
    });
    const f = find(p, 'GW004');
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('info');
    expect(f[0].fix).toBeUndefined();
  });

  it('stays quiet for a muzzle-loader, which has nothing to close', () => {
    const { project, fullType } = pack('pump-shotgun', 'Trench Gun');
    const p = withReload(project, fullType, {
      autoRack: false,
      stages: { load: { clipId: 'c', blendTime: 0.2, clipLength: 2 } },
    });
    expect(rules(p)).not.toContain('GW004');
  });
});

describe('GW012 the steps the framework drives', () => {
  const withClip = (p: WeaponPackProject) => set(p, ['anims', 'clips'], {
    c: {
      id: 'c', animName: 'Bob_Test_Load', lengthSeconds: 2, events: [],
      source: { kind: 'baseDelta', baseClip: 'Bob_Reload_Rifle_Load', baseFrom: 'vanilla', deltas: {}, order: 'XYZ', mode: 'post' },
    },
  });

  it('blocks a gun whose reload has no animation for the step the game asks for first', () => {
    const { project, fullType } = pack('assault-rifle', 'Half Rifle');
    const p = withReload(project, fullType, {
      style: 'sprite', magItem: 'X.Mag', sprite: { loaded: 'X.A', unloaded: 'X.B' },
      shortRackAfterInsert: true,
      stages: { rack: { clipId: 'c', blendTime: 0.2, clipLength: 2 } },
    });
    const f = find(withClip(p), 'GW012');
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('blocker');
    expect(f[0].howToFix).toMatch(/Reload/);
  });

  it('stays quiet once every driven step resolves to a node', () => {
    const { project, fullType } = pack('assault-rifle', 'Whole Rifle');
    const p = withReload(project, fullType, {
      style: 'sprite', magItem: 'X.Mag', sprite: { loaded: 'X.A', unloaded: 'X.B' },
      shortRackAfterInsert: true,
      stages: { load: { clipId: 'c', blendTime: 0.2, clipLength: 2 } },
    });
    expect(rules(withClip(p))).not.toContain('GW012');
  });

  it('does not ask a per-round gun for steps the framework never drives on it', () => {
    const { project, fullType } = pack('pump-shotgun', 'Trench Gun');
    const p = withReload(project, fullType, {
      stages: { load: { clipId: 'c', blendTime: 0.2, clipLength: 2 } },
    });
    expect(rules(withClip(p))).not.toContain('GW012');
  });

  it('fires when a stage points at a clip that is not in the pack', () => {
    const { project, fullType } = pack('assault-rifle', 'Ghost Clip');
    const p = withReload(project, fullType, {
      style: 'sprite', magItem: 'X.Mag', sprite: { loaded: 'X.A', unloaded: 'X.B' },
      stages: { load: { clipId: 'gone', blendTime: 0.2, clipLength: 2 } },
    });
    expect(rules(p)).toContain('GW012');
  });
});

describe('GW014 how long a per-round reload really takes', () => {
  const withClip = (p: WeaponPackProject) => set(p, ['anims', 'clips'], {
    c: {
      id: 'c', animName: 'Bob_Test_Load', lengthSeconds: 26.3, events: [],
      source: { kind: 'import', assetId: 'a', format: 'glb', propFix: true },
    },
  });

  it('warns when a whole-reload animation is used as the per-round one', () => {
    const { project, fullType } = pack('pump-shotgun', 'Slow Gun');
    const p = withClip(withReload(project, fullType, {
      stages: { load: { clipId: 'c', blendTime: 0.2, clipLength: 26.3 } },
    }));
    const f = find(p, 'GW014');
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('warning');
    expect(f[0].title).toMatch(/1[5-9][0-9]s/);
  });

  it('stays quiet for a one-shot gun, where the long animation IS the reload', () => {
    const { project, fullType } = pack('break-action', 'Musket');
    let p = withClip(withReload(project, fullType, {
      stages: { load: { clipId: 'c', blendTime: 0.2, clipLength: 26.3 } },
    }));
    p = set(p, ['scripts', 'items', fullType, 'maxAmmo'], 1);
    expect(rules(p)).not.toContain('GW014');
  });

  it('stays quiet for a magazine gun, which loads in one go', () => {
    const { project, fullType } = pack('assault-rifle', 'Mag Gun');
    const p = withClip(withReload(project, fullType, {
      style: 'sprite', magItem: 'X.Mag', sprite: { loaded: 'X.A', unloaded: 'X.B' },
      stages: { load: { clipId: 'c', blendTime: 0.2, clipLength: 26.3 } },
    }));
    expect(rules(p)).not.toContain('GW014');
  });

  it('stays quiet for an ordinary per-round clip', () => {
    const { project, fullType } = pack('pump-shotgun', 'Normal Gun');
    const p = withClip(withReload(project, fullType, {
      stages: { load: { clipId: 'c', blendTime: 0.2, clipLength: 0.7 } },
    }));
    expect(rules(p)).not.toContain('GW014');
  });
});

describe('GW006 the finishing mark', () => {
  const withClip = (p: WeaponPackProject, events: unknown[]) => set(p, ['anims', 'clips'], {
    c: { id: 'c', animName: 'Bob_Test_Load', lengthSeconds: 2, source: { kind: 'import', assetId: 'a', format: 'glb', propFix: true }, events },
  });

  it('does NOT block a clip carrying only prop markers, because the emitter adds the finish', () => {
    const { project, fullType } = pack('pump-shotgun', 'Trench Gun');
    let p = withReload(project, fullType, {
      stages: {
        load: { clipId: 'c', blendTime: 0.2, clipLength: 2 },
        rack: { clipId: 'c', blendTime: 0.6, clipLength: 1 },
      },
    });
    p = withClip(p, [{ event: 'gwSetProp', timePc: 0.4, value: 'TestGuns.Shell' }]);
    expect(find(p, 'GW006')).toHaveLength(0);
  });

  it('is satisfied by a loadFinished at the end', () => {
    const { project, fullType } = pack('pump-shotgun', 'Trench Gun');
    let p = withReload(project, fullType, {
      stages: {
        load: { clipId: 'c', blendTime: 0.2, clipLength: 2 },
        rack: { clipId: 'c', blendTime: 0.6, clipLength: 1 },
      },
    });
    p = withClip(p, [{ event: 'loadFinished', time: 'End' }]);
    expect(rules(p)).not.toContain('GW006');
  });

  it('blocks a stage pointing at a clip that is not in the pack', () => {
    const { project, fullType } = pack('pump-shotgun', 'Trench Gun');
    const p = withReload(project, fullType, {
      stages: { load: { clipId: 'gone', blendTime: 0.2, clipLength: 2 } },
    });
    const f = find(p, 'GW006');
    expect(f.some((x) => x.detail?.includes('missing clip'))).toBe(true);
  });
});

describe('GW010 the unload plays backwards', () => {
  it('warns when a magazine unload node runs forwards', () => {
    const { project, fullType } = pack();
    let p = withReload(project, fullType, {
      style: 'sprite',
      sprite: { loaded: 'a', unloaded: 'b' },
      magItem: 'TestGuns.AK74Magazine',
      stages: { unload: { clipId: 'c', blendTime: 0.2, clipLength: 2 } },
    });
    p = set(p, ['anims', 'clips'], {
      c: { id: 'c', animName: 'Bob_AK74_Unload', lengthSeconds: 2, source: { kind: 'import', assetId: 'a', format: 'glb', propFix: true }, events: [{ event: 'unloadFinished', time: 'End' }] },
    });
    p = set(p, ['anims', 'nodes'], {
      n: {
        id: 'n', nodeName: 'AK74_Unload', animName: 'Bob_AK74_Unload', conditions: [], events: [],
        blendTime: 0.2, reverse: false, speedScale: 'ReloadSpeed', conditionPriority: 10,
        looped: false, earlyTransitionOut: true, deferredBoneAxis: 'Y',
      },
    });
    const f = find(p, 'GW010');
    expect(f).toHaveLength(1);
    expect(f[0].fix?.kind).toBe('setNodeReverse');
  });
});

describe('GW008 mount point names', () => {
  const withPositionedPart = (project: WeaponPackProject, fullType: string) => {
    const gun = project.scripts.items[fullType] as unknown as { attachments: Array<Record<string, unknown>> };
    let p = set(project, ['scripts', 'models', 'Scope'], {
      id: 'Scope', meshAssetId: 'm', scale: 1, isStatic: true,
      attachments: { scope: { offset: [0, 0, 0], rotate: [0, 0, 0] } },
    });
    p = set(p, ['scripts', 'items', fullType, 'attachments'], gun.attachments.map((a, i) => (i === 0
      ? { ...a, attachmentNameSelf: 'scope', parts: [{ itemFullType: 'TestGuns.Scope', modelId: 'Scope' }] }
      : a)));
    return p;
  };

  it('warns when a part that was positioned has nothing on the gun to sit on', () => {
    const { project, fullType } = pack();
    const gun = project.scripts.items[fullType] as unknown as { attachments: Array<Record<string, unknown>> };
    let p = withPositionedPart(project, fullType);
    p = set(p, ['scripts', 'items', fullType, 'attachments'],
      (p.scripts.items[fullType] as unknown as { attachments: Array<Record<string, unknown>> }).attachments
        .map((a, i) => (i === 0 ? { ...a, attachmentNameParent: 'nowhere' } : a)));

    const f = find(p, 'GW008');
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('warning');
    expect(f[0].why).toMatch(/sits at its center/);
    expect(gun.attachments.length).toBeGreaterThan(0);
  });

  it('says nothing about a part modelled in place, which is what shipped packs do', () => {
    const { project, fullType } = pack();
    const gun = project.scripts.items[fullType] as unknown as { attachments: Array<Record<string, unknown>> };
    const p = set(project, ['scripts', 'items', fullType, 'attachments'], gun.attachments.map((a, i) => (i === 0
      ? { ...a, attachmentNameSelf: 'bolt_lock', attachmentNameParent: 'bolt_lock', parts: [{ itemFullType: 'TestGuns.Bolt', modelId: 'Bolt' }] }
      : a)));

    expect(find(p, 'GW008')).toEqual([]);
  });

  it('passes on a gun built by the recipe, because both sides come from one record', () => {
    const { project } = pack();
    expect(rules(project)).not.toContain('GW008');
  });
});

describe('GW009 attachable parts need a model on the gun', () => {
  it('warns about a part with only a ground model, and offers to copy it', () => {
    const { project, fullType } = pack();
    const gun = project.scripts.items[fullType] as unknown as { attachments: Array<Record<string, unknown>> };
    let p = set(project, ['scripts', 'items', 'TestGuns.Scope'], {
      id: 'TestGuns.Scope', module: 'TestGuns', name: 'Scope', kind: 'weaponPart',
      displayName: 'Scope', icon: 'Scope', weight: 0.3, tags: [], raw: {},
      partType: 'Scope', worldStaticModel: 'ScopeGround',
    });
    p = set(p, ['scripts', 'items', fullType, 'attachments'],
      gun.attachments.map((a, i) => (i === 0 ? { ...a, parts: [{ itemFullType: 'TestGuns.Scope', modelId: 'Scope' }] } : a)));

    const f = find(p, 'GW009');
    expect(f).toHaveLength(1);
    expect(f[0].fix?.kind).toBe('copyWorldStaticModel');
    expect(f[0].where.item).toBe('TestGuns.Scope');
  });
});

describe('ART002 missing texture', () => {
  it('warns when the pack ships the mesh itself', () => {
    const { project, fullType } = pack();
    const gun = project.scripts.items[fullType] as unknown as { modelId: string };
    let p = set(project, ['assets', 'records', 'mine'], {
      id: 'mine', kind: 'mesh', name: 'AK', fileName: 'AK.fbx',
      sha256: 'abc', bytes: 10, origin: 'imported',
    });
    p = set(p, ['scripts', 'models', gun.modelId, 'meshAssetId'], 'mine');
    expect(find(p, 'ART002')).toHaveLength(1);
  });

  it('says nothing about a BORROWED mesh, because the engine textures it by name', () => {
    const { project, fullType } = pack();
    const gun = project.scripts.items[fullType] as unknown as { modelId: string };
    let p = set(project, ['assets', 'records', 'borrowed'], {
      id: 'borrowed', kind: 'mesh', name: 'M16_Rifle', fileName: 'M16_Rifle.x',
      sha256: '', bytes: 0, origin: 'external', externalPath: 'weapons/firearm/M16_Rifle',
    });
    p = set(p, ['scripts', 'models', gun.modelId, 'meshAssetId'], 'borrowed');
    expect(find(p, 'ART002')).toEqual([]);
  });
});

describe('pack-level rules', () => {
  it('blocks a pack that uses Gunworks without requiring it', () => {
    const { project } = pack();
    const p = set(project, ['meta', 'require'], []);
    const f = find(p, 'PACK001');
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('blocker');
  });

  it('blocks two items sharing a fullType', () => {
    const { project, fullType } = pack();
    const gun = project.scripts.items[fullType];
    const p = set(project, ['scripts', 'items', 'other'], { ...gun, id: 'other' });
    expect(find(p, 'PACK002')).toHaveLength(1);
  });

  it('blocks an ammo type the pack never declares', () => {
    const { project } = pack();
    const p = set(project, ['scripts', 'registries', 'ammoTypes'], []);
    const f = find(p, 'PACK003');
    expect(f).toHaveLength(1);
    expect(f[0].fix?.kind).toBe('addAmmoType');
  });

  it('warns when two reloads both apply unconditionally', () => {
    const { project, fullType } = pack();
    const first = {
      ...project.gunworks.weapons[fullType].reload[0],
      style: 'sprite', sprite: { loaded: 'a', unloaded: 'b' }, magItem: 'TestGuns.AK74Magazine',
      stages: { load: { clipId: 'c', blendTime: 0.2, clipLength: 2 } },
    };
    const p = set(project, ['gunworks', 'weapons', fullType, 'reload'], [first, { ...first, id: 'r2' }]);
    expect(find(p, 'PACK004')).toHaveLength(1);
  });
});

describe('animation marker rules', () => {
  it('blocks a marker placed outside the clip', () => {
    const { project } = pack();
    const p = set(project, ['anims', 'clips'], {
      c: {
        id: 'c', animName: 'Bob_X', lengthSeconds: 2,
        source: { kind: 'import', assetId: 'a', format: 'glb', propFix: true },
        events: [{ event: 'gwSetProp', timePc: 1.4, value: 'TestGuns.Mag' }],
      },
    });
    const f = find(p, 'ANIM001');
    expect(f).toHaveLength(1);
    expect(f[0].title).toMatch(/never fires/);
  });

  it('warns that a prop with no model will be invisible during the reload', () => {
    const { project, fullType } = pack();
    const mag = project.gunworks.weapons[fullType] ? `${project.meta.modId}.AK74Magazine` : '';
    const p = set(project, ['anims', 'clips'], {
      c: {
        id: 'c', animName: 'Bob_X', lengthSeconds: 2,
        source: { kind: 'import', assetId: 'a', format: 'glb', propFix: true },
        events: [{ event: 'gwSetProp', timePc: 0.5, value: mag }],
      },
    });
    const f = find(p, 'ANIM003');
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('warning');
    expect(f[0].title).toMatch(/invisible/);
    expect(f[0].howToFix).toMatch(/Model station/);
  });

  it('says so differently when the prop is not an item in this pack', () => {
    const { project } = pack();
    const p = set(project, ['anims', 'clips'], {
      c: {
        id: 'c', animName: 'Bob_X', lengthSeconds: 2,
        source: { kind: 'import', assetId: 'a', format: 'glb', propFix: true },
        events: [{ event: 'gwSetProp', timePc: 0.5, value: 'OtherMod.Thing' }],
      },
    });
    const f = find(p, 'ANIM003');
    expect(f).toHaveLength(1);
    expect(f[0].howToFix).toMatch(/other mods are fine/);
  });

  it('stops warning once the prop has a model', () => {
    const { project, fullType } = pack();
    const mag = `${project.meta.modId}.AK74Magazine`;
    let p = set(project, ['scripts', 'models', 'MagModel'], {
      id: 'MagModel', meshAssetId: 'mesh1', scale: 1, isStatic: true, attachments: {},
    });
    p = set(p, ['scripts', 'items', mag, 'staticModel'], 'MagModel');
    p = set(p, ['anims', 'clips'], {
      c: {
        id: 'c', animName: 'Bob_X', lengthSeconds: 2,
        source: { kind: 'import', assetId: 'a', format: 'glb', propFix: true },
        events: [{ event: 'gwSetProp', timePc: 0.5, value: mag }],
      },
    });
    expect(fullType).toBeTruthy();
    expect(rules(p)).not.toContain('ANIM003');
  });

  it('warns about a carried prop with only a ground model, which the preview would still draw', () => {
    const { project } = pack();
    const mag = `${project.meta.modId}.AK74Magazine`;
    let p = set(project, ['scripts', 'models', 'MagModel'], {
      id: 'MagModel', meshAssetId: 'mesh1', scale: 1, isStatic: true, attachments: {},
    });
    p = set(p, ['scripts', 'items', mag, 'worldStaticModel'], 'MagModel');
    p = set(p, ['anims', 'clips'], {
      c: {
        id: 'c', animName: 'Bob_X', lengthSeconds: 2,
        source: { kind: 'import', assetId: 'a', format: 'glb', propFix: true },
        events: [{ event: 'gwSetHandProp', timePc: 0.5, value: mag }],
      },
    });
    const f = find(p, 'ANIM003');
    expect(f).toHaveLength(1);
    expect(f[0].fix).toMatchObject({ kind: 'copyWorldStaticModel', args: { fullType: mag } });
    const fixed = applyPatch(p, fixFor(p, f[0])!).next;
    expect(fixed.scripts.items[mag].staticModel).toBe('MagModel');
    expect(rules(fixed)).not.toContain('ANIM003');
  });

  it('offers a stand-in for a base-game round, which has no model to be carried with', () => {
    const { project, fullType } = pack();
    const clip = {
      id: 'c', animName: 'Bob_X', lengthSeconds: 2,
      source: { kind: 'import', assetId: 'a', format: 'glb', propFix: true },
      events: [{ event: 'gwSetProp', timePc: 0, value: 'Base.ShotgunShells' }, { event: 'gwSetProp', timePc: 0.6, value: '' }],
    };
    let p = set(project, ['anims', 'clips'], { c: clip });
    const [first] = p.gunworks.weapons[fullType].reload;
    p = set(p, ['gunworks', 'weapons', fullType, 'reload'], [{ ...first, stages: { load: { clipId: 'c', blendTime: 0.2, clipLength: 2 } } }]);
    const f = find(p, 'ANIM003');
    expect(f).toHaveLength(1);
    expect(f[0].fix?.kind).toBe('carryStandIn');
    expect(canFix(f[0])).toBe(true);

    const fixed = applyPatch(p, fixFor(p, f[0])!).next;
    const standIn = `${fullType.split('.')[0]}.ShotgunShells_Carried`;
    expect(fixed.scripts.items[standIn]).toMatchObject({ kind: 'reloadProp', staticModel: 'Base.ShotGunShells', raw: { Hidden: [true] } });
    expect(fixed.anims.clips.c.events.map((e) => e.value)).toEqual([standIn, '']);
    expect(rules(fixed)).not.toContain('ANIM003');
  });

  it('warns when gwSetPart names a mount the gun does not have', () => {
    const { project } = pack();
    const p = set(project, ['anims', 'clips'], {
      c: {
        id: 'c', animName: 'Bob_X', lengthSeconds: 2,
        source: { kind: 'import', assetId: 'a', format: 'glb', propFix: true },
        events: [{ event: 'gwSetPart', timePc: 0.5, value: 'Trapdoor=TestGuns.Open' }],
      },
    });
    const f = find(p, 'ANIM002');
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('warning');
  });
});

describe('the finished-pack warnings', () => {
  it('warns that a gun nothing places will never be found', () => {
    const { project } = pack();
    const f = find(project, 'WORLD001');
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('warning');
    expect(f[0].title).toMatch(/Never spawns/);
  });

  it('stops warning once it is placed somewhere', () => {
    const { project, fullType } = pack();
    const p = set(project, ['world', 'distribution'], [
      { op: 'insert', baseItem: 'Base.AssaultRifle', chance: 2, tables: ['ArmyStorageGuns'], newItem: fullType },
    ]);
    expect(rules(p)).not.toContain('WORLD001');
  });

  it('offers to spawn a gun like its vanilla twin, half as often', () => {
    const { project, fullType } = pack('pump-shotgun', 'Coach Gun');
    const lootContainers = { GunStoreShotguns: { rolls: 4, items: [['Base.Shotgun', 20]] as Array<[string, number]>, source: 'game' } };
    const [f] = validate(project, { lootContainers }).filter((x) => x.rule === 'WORLD001');
    expect(f.fix?.label).toBe('Spawn it like the Shotgun');
    const fixed = applyPatch(project, fixFor(project, f)!).next;
    expect(fixed.world.distribution).toEqual([{ op: 'place', item: fullType, spots: [{ container: 'GunStoreShotguns', weight: 10 }] }]);
    expect(validate(fixed, { lootContainers }).map((x) => x.rule)).not.toContain('WORLD001');
  });

  it('warns about a container the game does not have, once the game is read', () => {
    const { project, fullType } = pack();
    const p = set(project, ['world', 'distribution'], [{ op: 'place', item: fullType, spots: [{ container: 'CrateGuns', weight: 2 }] }]);
    expect(rules(p)).not.toContain('WORLD002');
    const f = validate(p, { lootContainers: { ArmyStorageGuns: { rolls: 1, items: [], source: 'game' } } })
      .filter((x) => x.rule === 'WORLD002');
    expect(f).toHaveLength(1);
    expect(f[0].title).toBe('Unknown container CrateGuns');
  });
});

describe('every finding', () => {
  it('names an effect in the game rather than a field in a file', () => {
    const { project, fullType } = pack();
    let p = set(project, ['meta', 'require'], []);
    p = withReload(p, fullType, { style: 'none', stages: { load: { clipId: 'c', blendTime: 0.2, clipLength: 2 } } });

    const found = validate(p);
    expect(found.length).toBeGreaterThan(3);
    for (const f of found) {
      expect(f.title).not.toMatch(/[a-z]+\.[a-z]+[A-Z]/);
      expect(f.title).not.toMatch(/\b(nil|null|undefined|table|string)\b/);
      expect(f.why.length).toBeGreaterThan(20);
      expect(f.howToFix.length).toBeGreaterThan(10);
    }
  });

  it('has a stable id, so the Problems list can be keyed on it', () => {
    const { project } = pack();
    const a = validate(project).map((f) => f.id);
    const b = validate(structuredClone(project)).map((f) => f.id);
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(a.length);
  });
});

describe('PARTS001 required attachments', () => {
  it('warns about a part that needs something the pack does not contain', () => {
    const { project } = pack();
    const p = set(project, ['gunworks', 'requiredAttachments'], [
      { childType: 'TestGuns.Scope', parents: ['TestGuns.NotAThing'] },
    ]);
    const f = find(p, 'PARTS001');
    expect(f).toHaveLength(1);
    expect(f[0].title).toMatch(/never be fitted/);
  });

  it('blocks a cycle, where each part waits for the other', () => {
    const { project } = pack();
    const p = set(project, ['gunworks', 'requiredAttachments'], [
      { childType: 'TestGuns.A', parents: ['TestGuns.B'] },
      { childType: 'TestGuns.B', parents: ['TestGuns.A'] },
    ]);
    const f = find(p, 'PARTS001').filter((x) => x.severity === 'blocker');
    expect(f).toHaveLength(1);
    expect(f[0].detail).toMatch(/cycle/);
  });

  it('leaves other mods parts alone, since they are not ours to judge', () => {
    const { project } = pack();
    const p = set(project, ['gunworks', 'requiredAttachments'], [
      { childType: 'TestGuns.Scope', parents: ['SomeOtherMod.Rail'] },
    ]);
    expect(find(p, 'PARTS001')).toHaveLength(0);
  });

  it('accepts a requirement the pack satisfies', () => {
    const { project, fullType } = pack();
    const gun = project.scripts.items[fullType] as unknown as { attachments: Array<{ partType: string }> };
    const p = set(project, ['gunworks', 'requiredAttachments'], [
      { childType: 'TestGuns.Scope', parents: [gun.attachments[0].partType] },
    ]);
    expect(find(p, 'PARTS001')).toHaveLength(0);
  });
});

describe('ART001 missing icons', () => {
  it('names the item when it is not a gun, and trusts an icon the game ships', () => {
    const { project } = pack();
    const mag = Object.values(project.scripts.items).find((i) => i.kind === 'magazine')!;
    let p = set(project, ['scripts', 'items', mag.id, 'icon'], 'M16Clip');
    p = set(p, ['scripts', 'items', mag.id, 'iconAssetId'], undefined);
    const hit = find(p, 'ART001').find((f) => f.id.endsWith(mag.id))!;
    expect(hit.where.item).toBe(mag.id);
    expect(hit.where.gun).toBeUndefined();

    const shipped = validate(p, { gameIcons: new Set(['m16clip']) }).filter((f) => f.rule === 'ART001');
    expect(shipped.map((f) => f.id)).not.toContain(hit.id);
  });
});

describe('parts and recipes from an imported pack', () => {
  it('GW009 sees a part named bare on its ModelWeaponPart line', () => {
    const { project, fullType } = pack();
    const gun = project.scripts.items[fullType];
    let p = set(project, ['scripts', 'items', `${gun.module}.Stock`], {
      id: `${gun.module}.Stock`, module: gun.module, name: 'Stock', kind: 'weaponPart', displayName: 'Stock',
      icon: null, weight: 0, tags: [], partType: 'NAstock', worldStaticModel: 'StockModel', raw: {},
    });
    p = set(p, ['scripts', 'items', fullType, 'attachments'], [{
      id: 's1', partType: 'NAstock', attachmentNameSelf: 'NAstock', attachmentNameParent: 'NAstock',
      parts: [{ itemFullType: 'Stock', modelId: 'StockModel' }],
    }]);
    expect(find(p, 'GW009').map((f) => f.id)).toContain(`GW009:${gun.module}.Stock`);
  });
});
