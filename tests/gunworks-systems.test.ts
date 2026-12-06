import { describe, expect, it } from 'vitest';
import { planFiles } from '@core/emit/plan';
import { validate } from '@core/validate/rules';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import { gunStations, STATIONS } from '../src/ui/stations';
import { newModifier } from '../src/ui/StatModifiers';
import { restoreStatsFor } from '@core/emit/gunworks-emit';
import { STAT_NAMES } from '@core/gunworks/stat-registry';
import type { WeaponPackProject } from '@core/model/project';

const dec = new TextDecoder();

function pack(recipeId = 'assault-rifle', name = 'AK 74') {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns', author: 'me' });
  const g = gunFromRecipe(recipeById(recipeId)!, p, { displayName: name });
  p = applyPatch(p, addGunPatch(g, p)).next;
  return { project: p, fullType: g.fullType };
}

const set = (p: WeaponPackProject, path: Array<string | number>, v: unknown): WeaponPackProject =>
  applyPatch(p, setPath('t', path, v)).next;

const luaOf = (p: WeaponPackProject, file: string): string => {
  const f = planFiles(p).files.find((x) => x.path.endsWith(file));
  return f ? dec.decode(f.bytes) : '';
};

const rules = (p: WeaponPackProject) => validate(p).map((f) => f.rule);

describe('what the Part rules station writes', () => {
  it('a required-attachment rule reaches the framework as a plain any-of list', () => {
    const { project } = pack();
    const p = set(project, ['gunworks', 'requiredAttachments'], [
      { childType: 'TestGuns.Scope4x', parents: ['TestGuns.RailTop', 'TestGuns.RailSide'] },
    ]);
    const lua = luaOf(p, 'RegisterAttachments.lua');
    expect(lua).toContain('RequiredAttachment.RegisterRequired("TestGuns.Scope4x", { "TestGuns.RailSide", "TestGuns.RailTop" })');
  });

  it('a mixed rule becomes { all, any }, which is the only grouping the framework reads', () => {
    const { project } = pack();
    const p = set(project, ['gunworks', 'requiredAttachments'], [
      { childType: 'TestGuns.Scope4x', parents: { all: ['TestGuns.RailTop'], any: ['TestGuns.MountA', 'TestGuns.MountB'] } },
    ]);
    const lua = luaOf(p, 'RegisterAttachments.lua');
    expect(lua).toContain('all = { "TestGuns.RailTop" }');
    expect(lua).toContain('any = { "TestGuns.MountA", "TestGuns.MountB" }');
  });

  it('the all-only form drops the empty any rather than writing any = {}', () => {
    const { project } = pack();
    const p = set(project, ['gunworks', 'requiredAttachments'], [
      { childType: 'TestGuns.Scope4x', parents: { all: ['TestGuns.RailTop'] } },
    ]);
    expect(luaOf(p, 'RegisterAttachments.lua')).not.toContain('any =');
  });

  it('exclusives, pairs and welded-on parts all reach their registries', () => {
    const { project } = pack();
    let p = set(project, ['gunworks', 'upgradeExclusives'], [['TestGuns.Scope4x', 'TestGuns.RedDot']]);
    p = set(p, ['gunworks', 'dynamicPairs'], [['TestGuns.StockLong', 'TestGuns.StockShort']]);
    p = set(p, ['gunworks', 'preventRemoval'], ['TestGuns.IntegratedScope']);
    p = set(p, ['gunworks', 'railing', 'exclusives'], [['TestGuns.BigScope', 'TestGuns.Laser']]);

    const lua = luaOf(p, 'RegisterAttachments.lua');
    expect(lua).toContain('UpgradeExclusives.SetExclusives("TestGuns.Scope4x", "TestGuns.RedDot")');
    expect(lua).toContain('DynamicAttachment.RegisterPair("TestGuns.StockLong", "TestGuns.StockShort")');
    expect(lua).toContain('PreventRemoval.Register({ "TestGuns.IntegratedScope" })');
    expect(lua).toContain('Railing.SetExclusives("TestGuns.BigScope", "TestGuns.Laser")');
    for (const req of ['UpgradeExclusives', 'DynamicAttachment', 'PreventRemoval', 'Railing']) {
      expect(lua, `${req} not required`).toContain(`require("WeaponSystems/Utils/${req}")`);
    }
  });

  it('warns rather than shipping a rule with a blank half', () => {
    const { project } = pack();
    const p = set(project, ['gunworks', 'upgradeExclusives'], [['TestGuns.Scope4x', '']]);
    const found = validate(p).filter((f) => f.rule === 'PARTS002');
    expect(found).toHaveLength(1);
    expect(found[0].severity).toBe('warning');
    expect(found[0].where.station).toBe('rules');
  });

  it('warns that a rule requiring nothing is the opposite of a rule', () => {
    const { project } = pack();
    const p = set(project, ['gunworks', 'requiredAttachments'], [{ childType: 'TestGuns.Scope4x', parents: [] }]);
    expect(validate(p).filter((f) => f.rule === 'PARTS002')[0].title).toMatch(/needs nothing/);
  });

  it('says nothing about a complete rule', () => {
    const { project } = pack();
    const p = set(project, ['gunworks', 'dynamicPairs'], [['TestGuns.A', 'TestGuns.B']]);
    expect(rules(p)).not.toContain('PARTS002');
  });
});

describe('what the Parts station writes', () => {
  it('a part effect registers with the restore list derived from it', () => {
    const { project } = pack();
    const p = set(project, ['gunworks', 'partStats'], {
      'TestGuns.Silencer': [
        { op: 'multiply', stat: 'SoundRadius', factor: 0.4 },
        { op: 'adjust', stat: 'AimingTime', offset: -2 },
      ],
    });
    const lua = luaOf(p, 'RegisterAttachments.lua');
    expect(lua).toContain('CustomStatsAttachments.RegisterMultipleParts');
    expect(lua).toContain('StatsFactory.Multiply("SoundRadius", 0.4)');
    expect(lua).toContain('StatsFactory.Adjust("AimingTime", -2)');
    expect(lua).toContain('CustomStatsAttachments.RegisterRestoreStats({ "AimingTime", "SoundRadius" })');
  });

  it('can only offer stats the framework can put back', () => {
    expect(STAT_NAMES as readonly string[]).not.toContain('Weight');
    expect(restoreStatsFor([{ op: 'adjust', stat: 'Weight' as never, offset: 1 }])).toEqual([]);
    expect(newModifier('SoundRadius').op).toBe('multiply');
    expect(newModifier('WeaponSprite').op).toBe('set');
  });

  it('a rail and this gun\'s refusals both register', () => {
    const { project, fullType } = pack();
    let p = set(project, ['gunworks', 'railing', 'railings'], { PicatinnyTop: ['TestGuns.Scope4x', 'TestGuns.RedDot'] });
    p = set(p, ['gunworks', 'railing', 'weaponExclusions'], { [fullType]: ['TestGuns.BigScope'] });

    const lua = luaOf(p, 'RegisterAttachments.lua');
    expect(lua).toContain('Railing.RegisterRailing("PicatinnyTop", { "TestGuns.RedDot", "TestGuns.Scope4x" })');
    expect(lua).toContain(`Railing.RegisterWeaponExclusions("${fullType}", { "TestGuns.BigScope" })`);
  });

  it('an underbarrel registers through Underbarrel.Register, keeping the host model by default', () => {
    const { project } = pack();
    const p = set(project, ['gunworks', 'underbarrels'], [
      { attachmentType: 'TestGuns.M203', underbarrelType: 'TestGuns.M203Launcher' },
      { attachmentType: 'TestGuns.Masterkey', underbarrelType: 'TestGuns.MasterkeyGun', model: 'self' },
    ]);
    const lua = luaOf(p, 'RegisterAttachments.lua').replace(/\s+/g, ' ');
    expect(lua).toContain('Underbarrel.Register({ attachment = "TestGuns.M203", weapon = "TestGuns.M203Launcher", })');
    expect(lua).toMatch(/Underbarrel\.Register\(\{ attachment = "TestGuns\.Masterkey", [^}]*model = "self"/);
    expect(lua).not.toContain('RegisterUnderbarrelAttachment');
  });

  it('a half-finished underbarrel is reported against the Parts station', () => {
    const { project } = pack();
    const p = set(project, ['gunworks', 'underbarrels'], [{
      attachmentType: 'TestGuns.M203', underbarrelType: '',
    }]);
    const found = validate(p).filter((f) => f.rule === 'PARTS002');
    expect(found).toHaveLength(1);
    expect(found[0].where.station).toBe('attachments');
  });

  it('a generic part that fits itself registers against this gun', () => {
    const { project, fullType } = pack();
    const p = set(project, ['gunworks', 'universal', 'outcomes'], [{
      weaponType: fullType, genericItemType: 'TestGuns.AnyScope', outcomes: ['TestGuns.Scope4x'],
    }]);
    expect(luaOf(p, 'RegisterAttachments.lua')).toContain(
      `UniversalAttachment.RegisterOutcomes("${fullType}", "TestGuns.AnyScope", { "TestGuns.Scope4x" })`,
    );
  });
});

describe('what the Ammo station writes', () => {
  it('a speed loader registers for this gun', () => {
    const { project, fullType } = pack('revolver', 'Peacemaker');
    const p = set(project, ['gunworks', 'speedLoaders'], { [fullType]: ['TestGuns.SpeedLoader38'] });
    expect(luaOf(p, 'RegisterMagazines.lua')).toContain(
      `SpeedLoader.RegisterWeapon({ "${fullType}" }, { "TestGuns.SpeedLoader38" })`,
    );
  });
});

describe('what the Moving parts station writes', () => {
  const folding = (models: { folded: string; deployed: string }) => ({
    models,
    initialState: 'folded' as const,
    modifiers: {
      folded: [{ op: 'multiply' as const, stat: 'Weight' as const, factor: 2 }],
      deployed: [{ op: 'multiply' as const, stat: 'AimingTime' as const, factor: 0.5 }],
    },
  });

  it('a bipod emits its DEPLOYED modifiers, which is the half the framework reads', () => {
    const { project, fullType } = pack();
    const p = set(project, ['gunworks', 'foldingBipod'], {
      [fullType]: folding({ folded: 'BipodFolded', deployed: 'BipodDown' }),
    });
    const lua = luaOf(p, 'RegisterMovingParts.lua');
    expect(lua).toContain('FoldingBipod.RegisterMultipleWeapons');
    expect(lua).toContain('StatsFactory.Multiply("AimingTime", 0.5)');
    expect(lua).not.toContain('Weight');
    expect(lua).toContain('FoldingBipod.RegisterRestoreStats({ "AimingTime" })');
  });

  it('a deployed bipod part and a plain Bipod attachment can rest on surfaces, the folded part cannot', () => {
    const { project, fullType } = pack();
    let p = set(project, ['gunworks', 'foldingBipod'], {
      [fullType]: {
        attachments: { partType: 'BipodIntegrated', folded: 'TestGuns.Bipod_Folded', deployed: 'TestGuns.Bipod_Deployed' },
        initialState: 'folded',
        modifiers: { folded: [], deployed: [] },
      },
    });
    p = set(p, ['scripts', 'items', 'TestGuns.Harris'], {
      ...project.scripts.items[fullType], id: 'TestGuns.Harris', name: 'Harris', kind: 'weaponPart', partType: 'Bipod',
    });
    const lua = luaOf(p, 'RegisterMovingParts.lua');
    expect(lua).toContain('local BipodSystem = require("WeaponSystems/Utils/BipodSystem")');
    expect(lua).toContain('BipodSystem.RegisterMultipleBipods({ "TestGuns.Bipod_Deployed", "TestGuns.Harris" })');
    expect(lua).not.toMatch(/RegisterMultipleBipods\([^)]*Bipod_Folded/);
  });

  it('a stock emits its FOLDED modifiers, which is the other way round', () => {
    const { project, fullType } = pack();
    const p = set(project, ['gunworks', 'foldingStock'], {
      [fullType]: folding({ folded: 'StockFolded', deployed: 'StockOut' }),
    });
    const lua = luaOf(p, 'RegisterMovingParts.lua');
    expect(lua).toContain('FoldingStock.RegisterMultipleWeapons');
    expect(lua).toContain('StatsFactory.Multiply("Weight", 2)');
    expect(lua).not.toContain('AimingTime');
  });

  it('warns when one of the two positions has no model', () => {
    const { project, fullType } = pack();
    const p = set(project, ['gunworks', 'foldingBipod'], {
      [fullType]: folding({ folded: 'BipodFolded', deployed: '' }),
    });
    const found = validate(p).filter((f) => f.rule === 'PARTS002');
    expect(found).toHaveLength(1);
    expect(found[0].where.station).toBe('attachments');
    expect(found[0].where.gun).toBe(fullType);
  });

  it('a part that folds registers as two part items on one mount kind, which is what the framework swaps', () => {
    const { project, fullType } = pack();
    const p = set(project, ['gunworks', 'foldingStock'], {
      [fullType]: {
        attachments: { partType: 'Stock', deployed: 'TestGuns.Stock', folded: 'TestGuns.Stock_Folded' },
        initialState: 'deployed', modifiers: { folded: [], deployed: [] },
      },
    });
    const lua = luaOf(p, 'RegisterMovingParts.lua');
    expect(lua).toMatch(/attachments = \{[^}]*deployed = "TestGuns.Stock"[^}]*folded = "TestGuns.Stock_Folded"[^}]*partType = "Stock"/);
    expect(lua).toContain('initialState = "deployed"');
    expect(lua).not.toContain('models');
    expect(validate(p).filter((f) => f.rule === 'PARTS002')).toHaveLength(0);
  });

  it('a bayonet the gun can take, a knife that becomes one, and a built-in blade all register', () => {
    const { project, fullType } = pack();
    let p = set(project, ['gunworks', 'bayonets', 'mountable'], { TestGunsBayonet: [fullType] });
    p = set(p, ['gunworks', 'bayonets', 'knives'], [
      { knifeType: 'Base.HuntingKnife', bayonetType: 'TestGuns.KnifeBayonet', spearType: 'TestGuns.KnifeSpear' },
    ]);
    p = set(p, ['gunworks', 'bayonets', 'integrated'], {
      [fullType]: {
        initialState: 'folded',
        attachments: { partType: 'Bayonet', deployed: 'TestGuns.BladeOut', folded: 'TestGuns.BladeIn' },
        models: { deployed: 'BladeOut', folded: 'BladeIn' },
        spearType: 'TestGuns.RifleSpear',
      },
    });

    const lua = luaOf(p, 'RegisterMovingParts.lua');
    expect(lua).toContain(`Bayonet.RegisterMountableWeapon("TestGunsBayonet", { "${fullType}" })`);
    expect(lua).toContain('Bayonet.RegisterBayonetKnife("Base.HuntingKnife", "TestGuns.KnifeBayonet", "TestGuns.KnifeSpear")');
    expect(lua).toContain(`Bayonet.RegisterIntegratedBayonet("${fullType}"`);
    expect(lua).toContain('spearType = "TestGuns.RifleSpear"');
  });

  it('warns about a knife bayonet missing one of its three items', () => {
    const { project } = pack();
    const p = set(project, ['gunworks', 'bayonets', 'knives'], [
      { knifeType: 'Base.HuntingKnife', bayonetType: 'TestGuns.KnifeBayonet', spearType: '' },
    ]);
    expect(validate(p).filter((f) => f.rule === 'PARTS002')[0].where.station).toBe('attachments');
  });
});

describe('the part rules and moving parts stations', () => {
  it('are both there, and both read as finished when the gun needs neither', () => {
    const { project, fullType } = pack();
    const s = gunStations(project, fullType, validate(project));
    expect(STATIONS.map((x) => x.id)).not.toContain('rules');
    expect(STATIONS.map((x) => x.id)).toContain('attachments');
    expect(STATIONS.map((x) => x.id)).not.toContain('moving');
    expect(s.rules.status).toBe('notNeeded');
    expect(s.rules.note).toMatch(/Most guns need none/);
  });

  it('report done once the gun actually uses one', () => {
    const { project, fullType } = pack();
    let p = set(project, ['gunworks', 'preventRemoval'], ['TestGuns.IntegratedScope']);
    p = set(p, ['gunworks', 'bayonets', 'mountable'], { TestGunsBayonet: [fullType] });
    const s = gunStations(p, fullType, validate(p));
    expect(s.rules.status).toBe('done');
  });

  it('a moving part belonging to ANOTHER gun does not light up this one', () => {
    const { project, fullType } = pack();
    const p = set(project, ['gunworks', 'foldingBipod'], { 'TestGuns.SomeOtherGun': { initialState: 'folded', modifiers: { folded: [], deployed: [] } } });
    expect(gunStations(p, fullType, []).attachments).toEqual(gunStations(project, fullType, []).attachments);
  });

  it('sends a required-attachment problem to the station that now edits it', () => {
    const { project } = pack();
    const p = set(project, ['gunworks', 'requiredAttachments'], [
      { childType: 'TestGuns.Scope4x', parents: ['TestGuns.NoSuchRail'] },
    ]);
    const found = validate(p).filter((f) => f.rule === 'PARTS001');
    expect(found).toHaveLength(1);
    expect(found[0].where.station).toBe('rules');
  });
});
