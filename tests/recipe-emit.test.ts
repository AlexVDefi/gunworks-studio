import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { emitRecipe, emitRecipeScript, inputLine } from '@core/emit/recipe-emit';
import { planFiles } from '@core/emit/plan';
import { validate } from '@core/validate/rules';
import { starterRecipe } from '@core/model/craft';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import { gunStations } from '../src/ui/stations';
import type { RecipeDef, WeaponPackProject } from '@core/model/project';

const dec = new TextDecoder();

function pack() {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns', author: 'me' });
  const g = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'AK 74' });
  p = applyPatch(p, addGunPatch(g, p)).next;
  return { project: p, fullType: g.fullType };
}

const set = (p: WeaponPackProject, path_: Array<string | number>, v: unknown): WeaponPackProject =>
  applyPatch(p, setPath('t', path_, v)).next;

const withRecipe = (p: WeaponPackProject, r: RecipeDef) => set(p, ['scripts', 'recipes', r.id], r);

const luaOf = (p: WeaponPackProject, file: string): string => {
  const f = planFiles(p).files.find((x) => x.path.endsWith(file));
  return f ? dec.decode(f.bytes) : '';
};

const base = (over: Partial<RecipeDef> = {}): RecipeDef => ({
  id: 'r1', name: 'TestGuns_MakeRifle',
  inputs: [{ count: 2, items: ['TestGuns.GunParts'] }],
  outputs: [{ item: 'TestGuns.AK74', count: 1 }],
  tags: ['InHandCraft'], raw: {}, ...over,
});

describe('an ingredient line', () => {
  it('writes a specific item as a bracket list, so any one of them will do', () => {
    expect(inputLine({ count: 2, items: ['TestGuns.GunParts', 'Base.ScrapMetal'] }))
      .toBe('item 2 [TestGuns.GunParts;Base.ScrapMetal],');
  });

  it('writes a tag match as tags[], which is how vanilla asks for "a screwdriver"', () => {
    expect(inputLine({ count: 1, tags: ['base:screwdriver'] }))
      .toBe('item 1 tags[base:screwdriver],');
  });

  it('puts mode:keep and flags in the order the parser reads them', () => {
    expect(inputLine({ count: 1, tags: ['base:hammer'], keep: true, flags: ['MayDegradeLight'] }))
      .toBe('item 1 tags[base:hammer] mode:keep flags[MayDegradeLight],');
  });

  it('prefers tags over items, because the two are different line shapes', () => {
    expect(inputLine({ count: 1, tags: ['base:saw'], items: ['Base.Saw'] })).toContain('tags[base:saw]');
  });

  it('refuses to write a line that matches nothing', () => {
    expect(inputLine({ count: 1, items: [] })).toBeNull();
    expect(inputLine({ count: 1, tags: ['  '] })).toBeNull();
  });

  it('never writes a count below one', () => {
    expect(inputLine({ count: 0, items: ['Base.Nails'] })).toBe('item 1 [Base.Nails],');
  });
});

describe('a craftRecipe block', () => {
  it('is the shape Gunsmithing ships', () => {
    const lua = emitRecipe(base({
      time: 500, timedAction: 'Making', category: 'Gunsmithing',
      skill: { perk: 'Blacksmith', level: 2 },
      xpAward: { perk: 'Blacksmith', amount: 50 },
      needToBeLearn: true,
      autoLearn: [{ perk: 'Blacksmith', level: 2 }],
      inputs: [
        { count: 1, tags: ['base:screwdriver'], keep: true, flags: ['MayDegradeLight'] },
        { count: 2, items: ['TestGuns.GunParts'] },
      ],
    }))!;

    expect(lua).toContain('craftRecipe TestGuns_MakeRifle');
    expect(lua).toContain('time = 500,');
    expect(lua).toContain('timedAction = Making,');
    expect(lua).toContain('Tags = InHandCraft,');
    expect(lua).toContain('category = Gunsmithing,');
    expect(lua).toContain('SkillRequired = Blacksmith:2,');
    expect(lua).toContain('xpAward = Blacksmith:50,');
    expect(lua).toContain('NeedToBeLearn = true,');
    expect(lua).toContain('AutoLearnAll = Blacksmith:2,');
    expect(lua).toContain('item 1 tags[base:screwdriver] mode:keep flags[MayDegradeLight],');
    expect(lua).toContain('item 2 [TestGuns.GunParts],');
    expect(lua).toContain('item 1 TestGuns.AK74,');
    expect(lua.indexOf('inputs')).toBeLessThan(lua.indexOf('outputs'));
  });

  it('writes several place tags as one semicolon list', () => {
    expect(emitRecipe(base({ tags: ['AnySurfaceCraft', 'CanBeDoneInDark'] })))
      .toContain('Tags = AnySurfaceCraft;CanBeDoneInDark,');
  });

  it('keeps anything the app does not model, so adopting a pack loses nothing', () => {
    expect(emitRecipe(base({ raw: { AllowBatchCraft: [true], Tooltip: ['Tooltip_Whatever'] } })))
      .toContain('AllowBatchCraft = true,');
  });

  it('writes nothing at all for a recipe that makes nothing', () => {
    expect(emitRecipe(base({ outputs: [] }))).toBeNull();
    expect(emitRecipe(base({ outputs: [{ item: '   ', count: 1 }] }))).toBeNull();
  });

  it('writes nothing for a recipe with no usable ingredient', () => {
    expect(emitRecipe(base({ inputs: [{ count: 1, items: [] }] }))).toBeNull();
  });

  it('sorts the file by name, so an export is a diff and not a reshuffle', () => {
    const body = emitRecipeScript('TestGuns', [
      base({ id: 'b', name: 'Zeta' }), base({ id: 'a', name: 'Alpha' }),
    ])!;
    expect(body.indexOf('craftRecipe Alpha')).toBeLessThan(body.indexOf('craftRecipe Zeta'));
    expect(body.startsWith('module TestGuns\n{')).toBe(true);
  });

  it('writes no file for a pack with no recipes', () => {
    expect(emitRecipeScript('TestGuns', [])).toBeNull();
  });
});

describe('through the export', () => {
  it('lands in its own script file', () => {
    const { project } = pack();
    const lua = luaOf(withRecipe(project, base()), 'crafting/recipes.txt');
    expect(lua).toContain('craftRecipe TestGuns_MakeRifle');
    expect(lua).toContain('AUTO-GENERATED');
  });

  it('a pack with no recipes ships no recipe file', () => {
    const { project } = pack();
    expect(planFiles(project).files.some((f) => f.path.includes('crafting/recipes.txt'))).toBe(false);
  });
});

describe('the recipe a new one starts as', () => {
  it('is craftable the moment it is added, with no blockers', () => {
    const { project, fullType } = pack();
    const r = starterRecipe(project, fullType);
    const p = withRecipe(project, r);
    const found = validate(p).filter((f) => f.rule.startsWith('CRAFT'));
    expect(found.map((f) => `${f.rule} ${f.title}`)).toEqual([]);
  });

  it('seeds the tool as KEPT, because the alternative destroys it every craft', () => {
    const { project, fullType } = pack();
    const r = starterRecipe(project, fullType);
    expect(r.inputs[0].keep).toBe(true);
    expect(emitRecipe(r)).toContain('mode:keep');
  });

  it('seeds a place tag, or the recipe would appear in no menu', () => {
    const { project, fullType } = pack();
    expect(starterRecipe(project, fullType).tags).toContain('InHandCraft');
  });

  it('names itself after what it makes, and legally', () => {
    const { project, fullType } = pack();
    expect(starterRecipe(project, fullType).name).toMatch(/^\w+$/);
  });
});

describe('the four silent failures', () => {
  const rulesOf = (p: WeaponPackProject) => validate(p).filter((f) => f.rule.startsWith('CRAFT'));

  it('CRAFT001: a recipe that makes nothing blocks the export', () => {
    const { project } = pack();
    const f = rulesOf(withRecipe(project, base({ outputs: [] })));
    expect(f[0].rule).toBe('CRAFT001');
    expect(f[0].severity).toBe('blocker');
    expect(f[0].where.station).toBe('craft');
  });

  it('CRAFT002: a recipe needing nothing is free and endless', () => {
    const { project } = pack();
    const f = rulesOf(withRecipe(project, base({ inputs: [] })));
    expect(f.map((x) => x.rule)).toContain('CRAFT002');
  });

  it('CRAFT003: with no place tag it shows up in no crafting menu', () => {
    const { project } = pack();
    const f = rulesOf(withRecipe(project, base({ tags: [] })));
    expect(f[0].rule).toBe('CRAFT003');
    expect(f[0].title).toMatch(/can't be crafted/);
  });

  it('CRAFT004: a tool with no mode:keep is eaten by every craft', () => {
    const { project } = pack();
    const f = rulesOf(withRecipe(project, base({
      inputs: [{ count: 1, tags: ['base:screwdriver'], flags: ['MayDegradeLight'] }],
    })));
    expect(f[0].rule).toBe('CRAFT004');
    expect(f[0].title).toMatch(/uses up its tool/);
  });

  it('CRAFT004 says nothing once the tool is kept', () => {
    const { project } = pack();
    const f = rulesOf(withRecipe(project, base({
      inputs: [
        { count: 1, tags: ['base:screwdriver'], keep: true, flags: ['MayDegradeLight'] },
        { count: 2, items: ['Base.ScrapMetal'] },
      ],
    })));
    expect(f).toEqual([]);
  });

  it('CRAFT002 warns when every ingredient is a kept tool, since nothing is used up', () => {
    const { project } = pack();
    const f = rulesOf(withRecipe(project, base({
      inputs: [{ count: 1, tags: ['base:screwdriver'], keep: true, flags: ['MayDegradeLight'] }],
    })));
    expect(f.map((x) => `${x.rule} ${x.severity}`)).toEqual(['CRAFT002 warning']);
    expect(f[0].title).toMatch(/uses nothing up/);
  });

  it('the starter recipe uses up a material', () => {
    const { project, fullType } = pack();
    const r = starterRecipe(project, fullType);
    expect(r.inputs.some((i) => !i.keep && (i.items?.length || i.tags?.length))).toBe(true);
  });

  it('catches two recipes sharing one name, where the game keeps only one', () => {
    const { project } = pack();
    let p = withRecipe(project, base({ id: 'a' }));
    p = withRecipe(p, base({ id: 'b' }));
    expect(rulesOf(p).some((f) => f.title.includes('Duplicate recipe'))).toBe(true);
  });

  it('catches an output naming an item this pack does not ship', () => {
    const { project } = pack();
    const f = rulesOf(withRecipe(project, base({ outputs: [{ item: 'TestGuns.NoSuchGun', count: 1 }] })));
    expect(f.some((x) => x.title.includes('unknown item'))).toBe(true);
  });

  it('says nothing about another mod\'s item, which is not ours to judge', () => {
    const { project } = pack();
    const f = rulesOf(withRecipe(project, base({ outputs: [{ item: 'OtherMod.Thing', count: 1 }] })));
    expect(f).toEqual([]);
  });
});

describe('the Crafting station', () => {
  it('reads not needed for a gun the player can only find', () => {
    const { project, fullType } = pack();
    const s = gunStations(project, fullType, validate(project));
    expect(s.craft.status).toBe('notNeeded');
    expect(s.craft.note).toMatch(/can only find it/);
  });

  it('reads done once something makes this gun', () => {
    const { project, fullType } = pack();
    const p = withRecipe(project, starterRecipe(project, fullType));
    expect(gunStations(p, fullType, validate(p)).craft.status).toBe('done');
  });

  it('a recipe making a DIFFERENT item does not light this gun up', () => {
    const { project, fullType } = pack();
    const p = withRecipe(project, base({ outputs: [{ item: 'TestGuns.SomethingElse', count: 1 }] }));
    expect(gunStations(p, fullType, []).craft.status).toBe('notNeeded');
  });
});

const GS = fileURLToPath(new URL('./fixtures/gunsmithing-1.1.0/GunSmithing_Recipes.txt', import.meta.url));

describe.runIf(fs.existsSync(GS))('against a shipped weapon pack', () => {
  const shipped = fs.readFileSync(GS, 'utf8');

  it('writes the same block shape Gunsmithing ships for its musket', () => {
    const ours = emitRecipe({
      id: 'x', name: 'Gunsmithing_AssembleMusket1770',
      time: 500, timedAction: 'Making', tags: ['InHandCraft'], category: 'Gunsmithing',
      skill: { perk: 'Blacksmith', level: 2 },
      xpAward: { perk: 'Blacksmith', amount: 50 },
      needToBeLearn: true,
      autoLearn: [{ perk: 'Blacksmith', level: 2 }],
      inputs: [
        { count: 1, tags: ['base:screwdriver'], keep: true, flags: ['MayDegradeLight'] },
        { count: 1, items: ['Gunsmithing.Crafting_Stock'], flags: ['InheritCondition'] },
        { count: 3, items: ['Gunsmithing.GunBands'] },
      ],
      outputs: [{ item: 'Gunsmithing.Musket1770_Crafted', count: 1 }],
      raw: {},
    })!;

    const missing = ours.split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !['{', '}', 'inputs', 'outputs'].includes(l))
      .filter((l) => !shipped.includes(l));
    expect(missing, 'lines our emitter writes that the shipped pack does not').toEqual([]);
  });

  it('the file it ships parses back into the same line shapes we write', () => {
    const lines = [...shipped.matchAll(/^\s*(item \d+ .*),\s*$/gm)].map((m) => m[1]);
    expect(lines.length).toBeGreaterThan(20);
    const shape = /^item \d+ (tags\[[^\]]+\]|\[[^\]]+\]|[\w.]+)( mode:(keep|destroy|mixture))?( flags\[[^\]]+\])?$/;
    expect(lines.filter((l) => !shape.test(l))).toEqual([]);
  });
});
