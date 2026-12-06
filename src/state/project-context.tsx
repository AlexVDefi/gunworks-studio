import { createContext, useCallback, useContext, useMemo, useRef, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { createStore, type Store } from '@core/model/store';
import { getIn, type Patch, type Path } from '@core/model/patch';
import type { WeaponPackProject } from '@core/model/project';

export interface ProjectApi {
  store: Store<WeaponPackProject>;
  dispatch(patch: Patch): void;
}

const Ctx = createContext<ProjectApi | null>(null);

export function ProjectProvider({ initial, children }: { initial: WeaponPackProject; children: ReactNode }) {
  const storeRef = useRef<Store<WeaponPackProject> | null>(null);
  if (!storeRef.current) storeRef.current = createStore(initial);
  const store = storeRef.current;

  const api = useMemo<ProjectApi>(() => ({ store, dispatch: (p) => { store.dispatch(p); } }), [store]);
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export function useProjectApi(): ProjectApi {
  const api = useContext(Ctx);
  if (!api) throw new Error('useProjectApi must be used inside a ProjectProvider');
  return api;
}

export function useProjectValue<T>(path: Path): T {
  const { store } = useProjectApi();
  const subscribe = useCallback((cb: () => void) => store.subscribe(path, cb), [store, path.join('')]);
  const snapshot = useCallback(() => getIn(store.get(), path) as T, [store, path.join('')]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function useProject(): WeaponPackProject {
  const { store } = useProjectApi();
  const subscribe = useCallback((cb: () => void) => store.subscribe([], cb), [store]);
  return useSyncExternalStore(subscribe, () => store.get(), () => store.get());
}

export function useProjectSelector<T>(scope: Path, select: (p: WeaponPackProject) => T): T {
  const { store } = useProjectApi();
  const cache = useRef<{ version: number; select: unknown; value: T } | null>(null);
  const subscribe = useCallback((cb: () => void) => store.subscribe(scope, cb), [store, scope.join('')]);
  const snapshot = useCallback(() => {
    const v = store.version();
    const c = cache.current;
    if (c && c.version === v && c.select === select) return c.value;
    const fresh = { version: v, select, value: select(store.get()) };
    cache.current = fresh;
    return fresh.value;
  }, [store, select]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function useHistory() {
  const { store } = useProjectApi();
  const subscribe = useCallback((cb: () => void) => store.subscribe([], cb), [store]);
  const version = useSyncExternalStore(subscribe, () => store.version(), () => store.version());
  return useMemo(() => ({
    canUndo: store.canUndo(),
    canRedo: store.canRedo(),
    undoLabel: store.undoLabel(),
    redoLabel: store.redoLabel(),
    undo: () => store.undo(),
    redo: () => store.redo(),
  }), [store, version]);
}
