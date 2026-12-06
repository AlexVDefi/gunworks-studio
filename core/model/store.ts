import { applyPatch, pathTouches, touchedPaths, type Patch, type Path } from './patch';

export interface StoreOptions {
  historyLimit?: number;
  coalesceMs?: number;
  now?: () => number;
}

interface HistoryEntry { patch: Patch; inverse: Patch; at: number }

export interface Store<T> {
  get(): T;
  dispatch(patch: Patch): T;
  refresh(patch: Patch): T;
  reset(next: T): void;
  undo(): boolean;
  redo(): boolean;
  canUndo(): boolean;
  canRedo(): boolean;
  undoLabel(): string | null;
  redoLabel(): string | null;
  subscribe(scope: Path, listener: () => void): () => void;
  version(): number;
}

export function createStore<T>(initial: T, opts: StoreOptions = {}): Store<T> {
  const historyLimit = opts.historyLimit ?? 200;
  const coalesceMs = opts.coalesceMs ?? 400;
  const now = opts.now ?? (() => Date.now());

  let state = initial;
  let version = 0;
  const undoStack: HistoryEntry[] = [];
  const redoStack: HistoryEntry[] = [];
  const subs = new Set<{ scope: Path; fn: () => void }>();

  const notify = (paths: Path[]) => {
    version++;
    for (const s of [...subs]) {
      if (s.scope.length === 0 || paths.some((p) => pathTouches(s.scope, p))) s.fn();
    }
  };

  return {
    get: () => state,
    version: () => version,

    dispatch(patch) {
      if (!patch.ops.length) return state;
      const { next, inverse } = applyPatch(state, patch);
      state = next;

      const t = now();
      const top = undoStack[undoStack.length - 1];
      if (top && patch.coalesceKey && top.patch.coalesceKey === patch.coalesceKey && t - top.at <= coalesceMs) {
        top.patch = { ...top.patch, ops: [...top.patch.ops, ...patch.ops] };
        top.at = t;
      } else {
        undoStack.push({ patch, inverse, at: t });
        if (undoStack.length > historyLimit) undoStack.shift();
      }
      redoStack.length = 0;

      notify(touchedPaths(patch));
      return state;
    },

    refresh(patch) {
      if (!patch.ops.length) return state;
      state = applyPatch(state, patch).next;
      notify(touchedPaths(patch));
      return state;
    },

    reset(next) {
      state = next;
      undoStack.length = 0;
      redoStack.length = 0;
      notify([[]]);
    },

    undo() {
      const entry = undoStack.pop();
      if (!entry) return false;
      const { next } = applyPatch(state, entry.inverse);
      state = next;
      redoStack.push(entry);
      notify([...touchedPaths(entry.patch), ...touchedPaths(entry.inverse)]);
      return true;
    },

    redo() {
      const entry = redoStack.pop();
      if (!entry) return false;
      const { next, inverse } = applyPatch(state, entry.patch);
      state = next;
      undoStack.push({ ...entry, inverse });
      notify(touchedPaths(entry.patch));
      return true;
    },

    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    undoLabel: () => undoStack[undoStack.length - 1]?.patch.label ?? null,
    redoLabel: () => redoStack[redoStack.length - 1]?.patch.label ?? null,

    subscribe(scope, fn) {
      const entry = { scope, fn };
      subs.add(entry);
      return () => { subs.delete(entry); };
    },
  };
}
