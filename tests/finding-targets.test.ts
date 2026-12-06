import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RULE_IDS, validate } from '@core/validate/rules';
import { targetOf, type Finding } from '@core/validate/findings';
import type { PackTabId } from '@core/validate/stations-shared';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import { isWeapon, type WeaponPackProject } from '@core/model/project';

const TABS: PackTabId[] = ['guns', 'items', 'parts', 'recipes', 'loot'];

function pack() {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns', author: 'me' });
  const g = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'AK 74', round: null });
  p = applyPatch(p, addGunPatch(g, p)).next;
  return { project: p, fullType: g.fullType };
}
const set = (p: WeaponPackProject, path: Array<string | number>, value: unknown): WeaponPackProject =>
  applyPatch(p, setPath('test', path, value)).next;

function corpus(): Array<{ name: string; project: WeaponPackProject }> {
  const { project, fullType } = pack();
  const gun = project.scripts.items[fullType];
  const recipe = {
    id: 'r1', name: 'TestGuns_Make', inputs: [{ count: 1, tags: ['base:screwdriver'], keep: true }], outputs: [{ item: '', count: 1 }],
    tags: [], category: 'x', timedAction: 'Making', time: 10, raw: {},
  };
  const clip = {
    id: 'c', animName: 'Bob_X', lengthSeconds: 2,
    source: { kind: 'import', assetId: 'a', format: 'glb', propFix: true },
    events: [{ event: 'gwSetPart', timePc: 1.5, value: 'Trapdoor=TestGuns.Open' }],
  };
  return [
    { name: 'fresh gun', project },
    { name: 'no Gunworks requirement', project: set(project, ['meta', 'require'], []) },
    { name: 'duplicate gun', project: set(project, ['scripts', 'items', 'other'], { ...gun, id: 'other' }) },
    { name: 'duplicate magazine', project: (() => {
      const mag = Object.values(project.scripts.items).find((i) => i.kind === 'magazine');
      return mag ? set(project, ['scripts', 'items', 'othermag'], { ...mag, id: 'othermag' }) : project;
    })() },
    { name: 'part stat that does not exist', project: set(project, ['gunworks', 'partStats'], { 'TestGuns.Scope': [{ op: 'multiply', stat: 'NoSuchStat', factor: 2 }] }) },
    { name: 'part that resets state', project: set(project, ['gunworks', 'partStats'], { 'TestGuns.Scope': [{ op: 'set', stat: 'CurrentAmmoCount', value: 0 }] }) },
    { name: 'folding stock that resets state', project: set(project, ['gunworks', 'foldingStock'], {
      [fullType]: { modifiers: { folded: [{ op: 'set', stat: 'CurrentAmmoCount', value: 0 }], deployed: [] } },
    }) },
    { name: 'half a part rule', project: set(set(project, ['gunworks', 'upgradeExclusives'], [['TestGuns.A', '']]), ['gunworks', 'requiredAttachments'], [{ childType: '', parents: [] }]) },
    { name: 'requirement nothing provides', project: set(project, ['gunworks', 'requiredAttachments'], [{ childType: 'TestGuns.Scope4x', parents: ['TestGuns.NoSuchRail'] }]) },
    { name: 'requirement cycle', project: set(project, ['gunworks', 'requiredAttachments'], [
      { childType: 'TestGuns.A', parents: ['TestGuns.B'] }, { childType: 'TestGuns.B', parents: ['TestGuns.A'] },
    ]) },
    { name: 'half an underbarrel', project: set(project, ['gunworks', 'underbarrels'], [{ attachmentType: '', underbarrelType: '' }]) },
    { name: 'half a bayonet knife', project: set(project, ['gunworks', 'bayonets', 'knives'], [{ knifeType: '', bayonetType: '', spearType: '' }]) },
    { name: 'broken recipe', project: set(project, ['scripts', 'recipes', 'r1'], recipe) },
    { name: 'clip used by no gun', project: set(project, ['anims', 'clips'], { c: clip }) },
  ];
}

const landsOn = (p: WeaponPackProject, f: Finding): string | null => {
  const t = targetOf(f);
  if (!t) return 'no target';
  if (t.kind === 'gun') {
    const item = p.scripts.items[t.gun];
    return item && isWeapon(item) ? null : `gun ${t.gun} is not a gun in the project`;
  }
  if (!TABS.includes(t.tab)) return `tab ${t.tab} does not exist`;
  if (t.item && !p.scripts.items[t.item]) return `item ${t.item} is not in the project`;
  return null;
};

describe('Show me always lands', () => {
  const runs = corpus().map(({ name, project }) => ({ name, project, findings: validate(project) }));
  const seen = new Set(runs.flatMap((r) => r.findings.map((f) => f.rule)));

  it('lists every rule the validator can raise', () => {
    const source = readFileSync(new URL('../core/validate/rules.ts', import.meta.url), 'utf8');
    const raised = new Set([...source.matchAll(/rule: '([A-Z]+\d{3})'/g)].map((m) => m[1]));
    for (const id of raised) expect(RULE_IDS as readonly string[], `${id} is missing from RULE_IDS`).toContain(id);
  });

  it('gives every finding a gun that exists or a tab that exists', () => {
    for (const { name, project, findings } of runs) {
      for (const f of findings) expect(landsOn(project, f), `${name}: ${f.rule} "${f.title}"`).toBeNull();
    }
  });

  it('walks every rule id and finds a target for each one the corpus raises', () => {
    for (const id of RULE_IDS) {
      for (const { name, project, findings } of runs) {
        for (const f of findings.filter((x) => x.rule === id)) expect(landsOn(project, f), `${name}: ${id}`).toBeNull();
      }
    }
    for (const id of ['GW001', 'GW015', 'PACK001', 'PACK002', 'PARTS001', 'PARTS002', 'CRAFT001', 'CRAFT002', 'CRAFT003', 'ANIM001', 'ANIM002']) {
      expect(seen.has(id), `${id} not raised by the corpus`).toBe(true);
    }
  });

  it('sends part rules to the Parts library, recipes to Recipes, and a part stat to the Parts library', () => {
    const all = runs.flatMap((r) => r.findings);
    for (const f of all.filter((x) => x.rule === 'PARTS001')) expect(targetOf(f)).toEqual({ kind: 'tab', tab: 'parts', item: undefined });
    for (const f of all.filter((x) => x.rule.startsWith('CRAFT'))) expect(targetOf(f)).toMatchObject({ kind: 'tab', tab: 'recipes' });
    const partStat = runs.find((r) => r.name === 'part stat that does not exist')!.findings.find((f) => f.rule === 'GW001')!;
    expect(targetOf(partStat)).toMatchObject({ kind: 'tab', tab: 'parts' });
  });

  it('opens the second copy of a duplicate where it can be renamed', () => {
    const dupGun = runs.find((r) => r.name === 'duplicate gun')!.findings.find((f) => f.rule === 'PACK002')!;
    expect(targetOf(dupGun)).toEqual({ kind: 'gun', gun: 'other', station: 'text' });
    const dupMag = runs.find((r) => r.name === 'duplicate magazine')!.findings.find((f) => f.rule === 'PACK002');
    if (dupMag) expect(targetOf(dupMag)).toEqual({ kind: 'tab', tab: 'items', item: 'othermag' });
  });

  it('opens a folding stock problem on the gun that folds', () => {
    const f = runs.find((r) => r.name === 'folding stock that resets state')!.findings.find((x) => x.rule === 'GW015')!;
    expect(targetOf(f)).toMatchObject({ kind: 'gun', station: 'attachments' });
  });
});
