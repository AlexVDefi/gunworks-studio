import { describe, expect, it } from 'vitest';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, editPath } from '@core/model/patch';
import { starterRecipe } from '@core/model/craft';
import { validate } from '@core/validate/rules';
import { parseProject, serializeProject } from '@core/model/persist';

function withRecipe() {
  let p = emptyProject({ modId: 'Rec', name: 'Rec' });
  const built = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'AK47' });
  p = applyPatch(p, addGunPatch(built, p)).next;
  const r = starterRecipe(p, built.fullType);
  return { p: applyPatch(p, editPath('Add', ['scripts', 'recipes', r.id], r)).next, id: r.id };
}

describe('removing a recipe', () => {
  it('takes it out of the project instead of leaving an empty entry', () => {
    const { p, id } = withRecipe();
    const next = applyPatch(p, { label: 'Remove a recipe', ops: [{ op: 'delete', path: ['scripts', 'recipes', id] }] }).next;
    expect(id in next.scripts.recipes).toBe(false);
    expect(() => validate(next)).not.toThrow();
  });

  it('opens a project saved with an empty recipe entry', () => {
    const { p, id } = withRecipe();
    const raw = JSON.parse(serializeProject(p));
    raw.scripts.recipes[id] = null;
    const back = parseProject(JSON.stringify(raw));
    expect(back.scripts.recipes).toEqual({});
    expect(() => validate(back)).not.toThrow();
  });
});
