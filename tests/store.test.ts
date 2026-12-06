import { describe, expect, it, vi } from 'vitest';
import { createStore } from '@core/model/store';
import { applyPatch, deleteIn, getIn, pathTouches, setIn, setPath } from '@core/model/patch';

describe('patch', () => {
  it('shares every untouched subtree', () => {
    const root = { a: { x: 1 }, b: { y: 2 }, list: [{ n: 1 }, { n: 2 }] };
    const next = setIn(root, ['a', 'x'], 9);
    expect(next.a.x).toBe(9);
    expect(next.b).toBe(root.b);
    expect(next.list).toBe(root.list);
    expect(next).not.toBe(root);
    expect(root.a.x).toBe(1);
  });

  it('creates missing containers, array for numeric segments', () => {
    const next = setIn({} as Record<string, unknown>, ['a', 0, 'b'], 7);
    expect(getIn(next, ['a', 0, 'b'])).toBe(7);
    expect(Array.isArray(getIn(next, ['a']))).toBe(true);
  });

  it('splices arrays on delete instead of leaving holes', () => {
    const next = deleteIn({ list: [1, 2, 3] }, ['list', 1]);
    expect(next.list).toEqual([1, 3]);
  });

  it('returns an inverse that restores the previous value', () => {
    const root = { stats: { MaxDamage: 1.5 } };
    const { next, inverse } = applyPatch(root, setPath('Set damage', ['stats', 'MaxDamage'], 2.4));
    expect(next.stats.MaxDamage).toBe(2.4);
    expect(applyPatch(next, inverse).next).toEqual(root);
  });

  it('undoes a newly added key by removing it, not by setting undefined', () => {
    const root: Record<string, unknown> = { a: 1 };
    const { next, inverse } = applyPatch(root, setPath('Add b', ['b'], 2));
    expect('b' in next).toBe(true);
    const back = applyPatch(next, inverse).next;
    expect('b' in back).toBe(false);
  });

  it('scopes path matching to the subtree', () => {
    expect(pathTouches(['scripts', 'items'], ['scripts', 'items', 'A', 'weight'])).toBe(true);
    expect(pathTouches(['scripts', 'items', 'A'], ['scripts', 'items'])).toBe(true);
    expect(pathTouches(['scripts', 'items'], ['i18n', 'entries'])).toBe(false);
  });
});

describe('store', () => {
  const base = () => ({ meta: { name: 'Pack' }, stats: { MaxDamage: 1 }, list: [1, 2, 3] });

  it('applies, undoes and redoes', () => {
    const s = createStore(base());
    s.dispatch(setPath('Set damage', ['stats', 'MaxDamage'], 5));
    expect(s.get().stats.MaxDamage).toBe(5);
    expect(s.canUndo()).toBe(true);
    expect(s.undoLabel()).toBe('Set damage');

    s.undo();
    expect(s.get().stats.MaxDamage).toBe(1);
    expect(s.canRedo()).toBe(true);

    s.redo();
    expect(s.get().stats.MaxDamage).toBe(5);
  });

  it('collapses a slider drag into one undo step', () => {
    let t = 0;
    const s = createStore(base(), { now: () => t, coalesceMs: 400 });
    for (const v of [2, 3, 4, 5]) {
      t += 30;
      s.dispatch(setPath('Set damage', ['stats', 'MaxDamage'], v, 'stats.MaxDamage'));
    }
    expect(s.get().stats.MaxDamage).toBe(5);
    s.undo();
    expect(s.get().stats.MaxDamage).toBe(1);
    expect(s.canUndo()).toBe(false);
  });

  it('starts a new undo step once the coalesce window lapses', () => {
    let t = 0;
    const s = createStore(base(), { now: () => t, coalesceMs: 400 });
    s.dispatch(setPath('Set damage', ['stats', 'MaxDamage'], 2, 'k'));
    t += 900;
    s.dispatch(setPath('Set damage', ['stats', 'MaxDamage'], 3, 'k'));
    s.undo();
    expect(s.get().stats.MaxDamage).toBe(2);
  });

  it('refreshes derived data without touching undo or redo', () => {
    const s = createStore(base());
    s.dispatch(setPath('a', ['stats', 'MaxDamage'], 2));
    s.undo();
    const seen = vi.fn();
    s.subscribe(['meta'], seen);
    s.refresh(setPath('cache', ['meta', 'name'], 'Solved'));
    expect(s.get().meta.name).toBe('Solved');
    expect(seen).toHaveBeenCalledOnce();
    expect(s.canUndo()).toBe(false);
    expect(s.canRedo()).toBe(true);
    s.redo();
    expect(s.get().stats.MaxDamage).toBe(2);
    expect(s.get().meta.name).toBe('Solved');
  });

  it('clears the redo stack once a new edit lands', () => {
    const s = createStore(base());
    s.dispatch(setPath('a', ['stats', 'MaxDamage'], 2));
    s.undo();
    expect(s.canRedo()).toBe(true);
    s.dispatch(setPath('b', ['stats', 'MaxDamage'], 7));
    expect(s.canRedo()).toBe(false);
  });

  it('only notifies subscribers whose subtree was touched', () => {
    const s = createStore(base());
    const stats = vi.fn();
    const meta = vi.fn();
    const all = vi.fn();
    s.subscribe(['stats'], stats);
    s.subscribe(['meta'], meta);
    s.subscribe([], all);

    s.dispatch(setPath('Set damage', ['stats', 'MaxDamage'], 4));
    expect(stats).toHaveBeenCalledTimes(1);
    expect(meta).not.toHaveBeenCalled();
    expect(all).toHaveBeenCalledTimes(1);
  });

  it('survives a listener unsubscribing during notification', () => {
    const s = createStore(base());
    const seen: string[] = [];
    const off = s.subscribe([], () => { seen.push('a'); off(); });
    s.subscribe([], () => seen.push('b'));
    s.dispatch(setPath('x', ['stats', 'MaxDamage'], 2));
    expect(seen).toContain('a');
    expect(seen).toContain('b');
  });

  it('bounds history and drops the oldest', () => {
    const s = createStore(base(), { historyLimit: 3 });
    for (let i = 1; i <= 6; i++) s.dispatch(setPath(`v${i}`, ['stats', 'MaxDamage'], i));
    let steps = 0;
    while (s.undo()) steps++;
    expect(steps).toBe(3);
  });

  it('reset clears history', () => {
    const s = createStore(base());
    s.dispatch(setPath('x', ['stats', 'MaxDamage'], 9));
    s.reset(base());
    expect(s.canUndo()).toBe(false);
    expect(s.get().stats.MaxDamage).toBe(1);
  });

  it('bumps version on every change so memos can key off it', () => {
    const s = createStore(base());
    const v0 = s.version();
    s.dispatch(setPath('x', ['stats', 'MaxDamage'], 3));
    expect(s.version()).toBeGreaterThan(v0);
  });
});
