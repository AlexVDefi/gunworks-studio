import { describe, expect, it } from 'vitest';
import { createStore } from '@core/model/store';
import { editPath } from '@core/model/patch';
import { renameItemPatch } from '@core/model/items';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch } from '@core/model/patch';

describe('typing into a field', () => {
  const base = () => ({ meta: { name: 'Pack' }, stats: { MaxDamage: 1, MinDamage: 0 } });

  it('is one undo step per field, however many keystrokes', () => {
    let t = 0;
    const s = createStore(base(), { now: () => t, coalesceMs: 400 });
    for (const v of ['C', 'Co', 'Col', 'Cold']) { t += 120; s.dispatch(editPath('Rename', ['meta', 'name'], v)); }
    expect(s.get().meta.name).toBe('Cold');
    s.undo();
    expect(s.get().meta.name).toBe('Pack');
    expect(s.canUndo()).toBe(false);
  });

  it('keeps two fields as two steps', () => {
    let t = 0;
    const s = createStore(base(), { now: () => t, coalesceMs: 400 });
    s.dispatch(editPath('Max', ['stats', 'MaxDamage'], 2));
    t += 50;
    s.dispatch(editPath('Min', ['stats', 'MinDamage'], 1));
    s.undo();
    expect(s.get().stats).toEqual({ MaxDamage: 2, MinDamage: 0 });
  });

  it('renames a gun with one patch per keystroke, coalesced, name and English text together', () => {
    let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns' });
    const g = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'AK' });
    p = applyPatch(p, addGunPatch(g, p)).next;
    let t = 0;
    const s = createStore(p, { now: () => t, coalesceMs: 400 });
    for (const v of ['AK 7', 'AK 74']) { t += 100; s.dispatch(renameItemPatch(s.get(), g.fullType, v)); }
    expect(s.get().scripts.items[g.fullType].displayName).toBe('AK 74');
    expect(s.get().i18n.entries.ItemName?.[g.fullType]?.EN).toBe('AK 74');
    s.undo();
    expect(s.get().scripts.items[g.fullType].displayName).toBe('AK');
    expect(s.canUndo()).toBe(false);
  });
});
