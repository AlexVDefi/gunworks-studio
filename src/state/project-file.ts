import { useCallback, useEffect, useRef, useState } from 'react';
import type { OwnershipManifest } from '@core/model/persist';
import { emptyManifest } from '@core/model/persist';
import type { WeaponPackProject } from '@core/model/project';
import type { Store } from '@core/model/store';
import { parseProject } from '@core/model/persist';
import type { ProjectTarget } from '@core/model/gwproject';
import {
  autosave, clearAutosave, createProjectFolder, loadProjectFile, loadProjectFolder, openProjectFolder, recoverableProjects,
  saveProjectFile, saveProjectTo, type LoadedProject, type ProjectLocation,
} from '../platform/project-io';
import type { AutosaveRecord } from '../platform/idb';
import { bindProjectSource, resetAssetCache } from '../platform/asset-store';
import {
  forgetPack, noteExport, recentFileRef, recentHandle, recentPacks, rememberPack, rememberProjectFile, type RecentPack,
} from '../platform/recent-packs';
import { pickProjectToOpen, pickProjectToSave, projectFileName, type ProjectFileRef } from '../platform/project-file-io';
import { pickTargetMod, rememberTarget, restoreTarget, targetInfo, type TargetMod } from '../platform/project-target';

const MEMORY: ProjectLocation = { kind: 'memory', label: 'Not saved yet' };

const SAVE_DEBOUNCE_MS = 1200;

export type SaveState = 'clean' | 'dirty' | 'saving' | 'error';

export interface FileError { title: string; message: string }

export interface ProjectFile {
  location: ProjectLocation;
  manifest: OwnershipManifest;
  setManifest(m: OwnershipManifest): void;
  saveState: SaveState;
  savedAt: number | null;
  error: FileError | null;
  busy: boolean;
  recovery: AutosaveRecord[];
  recents: RecentPack[];
  lastExport: { label: string; at: number } | null;
  target: TargetMod | null;
  openProject(): Promise<boolean>;
  openFolder(): Promise<boolean>;
  openRecent(rec: RecentPack): Promise<boolean>;
  startNew(project: WeaponPackProject, target?: TargetMod | null): Promise<boolean>;
  recover(rec: AutosaveRecord): Promise<boolean>;
  newFolder(): Promise<void>;
  saveNow(): Promise<boolean>;
  saveAs(): Promise<boolean>;
  chooseTarget(): Promise<boolean>;
  clearTarget(): void;
  replace(project: WeaponPackProject): void;
  discardRecovery(id: string): void;
  forgetRecent(label: string): void;
  noteExported(label: string): void;
  refresh(): void;
  clearError(): void;
}

export function useProjectFile(store: Store<WeaponPackProject>): ProjectFile {
  const [location, setLocation] = useState<ProjectLocation>(MEMORY);
  const [manifest, setManifest] = useState<OwnershipManifest>(() => emptyManifest(store.get().id));
  const [saveState, setSaveState] = useState<SaveState>('clean');
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState<FileError | null>(null);
  const [busy, setBusy] = useState(false);
  const [autosaves, setAutosaves] = useState<AutosaveRecord[]>([]);
  const [recents, setRecents] = useState<RecentPack[]>([]);
  const [lastExport, setLastExport] = useState<{ label: string; at: number } | null>(null);
  const [target, setTargetState] = useState<TargetMod | null>(null);

  const locRef = useRef(location);
  const manRef = useRef(manifest);
  const targetRef = useRef(target);
  locRef.current = location;
  manRef.current = manifest;
  targetRef.current = target;

  const timer = useRef<number | null>(null);
  const savedVersion = useRef(store.version());

  const flush = useCallback(async () => {
    const loc = locRef.current;
    if (loc.kind !== 'folder' || !loc.sink) return;
    const version = store.version();
    if (version === savedVersion.current) return;
    setSaveState('saving');
    try {
      await saveProjectTo(loc.sink, store.get(), manRef.current);
      savedVersion.current = version;
      setSavedAt(Date.now());
      setSaveState(store.version() === version ? 'clean' : 'dirty');
      setError(null);
      setRecents(await rememberPack(loc, store.get(), false));
    } catch (e) {
      setSaveState('error');
      setError({ title: "Couldn't save the project", message: msg(e) });
    }
  }, [store]);

  useEffect(() => store.subscribe([], () => {
    if (store.version() !== savedVersion.current) setSaveState('dirty');
    void autosave(store.get());
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), SAVE_DEBOUNCE_MS);
  }), [store, flush]);

  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') void flush(); };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [flush]);

  const refresh = useCallback(() => {
    void (async () => {
      setAutosaves(await recoverableProjects(store.get().id));
      setRecents(await recentPacks());
    })();
  }, [store]);

  useEffect(refresh, [refresh]);

  const loadTarget = useCallback((projectId: string, info: ProjectTarget | null) => {
    setTargetState(null);
    void restoreTarget(projectId, info).then((t) => { if (store.get().id === projectId) setTargetState(t); });
  }, [store]);

  const adopt = useCallback((loc: ProjectLocation, m: OwnershipManifest, fileSavedAt: number | null = null) => {
    setLocation(loc);
    setManifest(m);
    locRef.current = loc;
    manRef.current = m;
    savedVersion.current = store.version();
    setSaveState('clean');
    setSavedAt(Date.now());
    setError(null);
    void (async () => {
      const list = loc.kind === 'file' && loc.file
        ? await rememberProjectFile(loc.file, store.get(), fileSavedAt ?? Date.now())
        : await rememberPack(loc, store.get());
      setRecents(list);
      setLastExport(list.find((r) => r.label === loc.label)?.lastExport ?? null);
    })();
  }, [store]);

  const guard = useCallback(async (title: string, fn: () => Promise<boolean | void>): Promise<boolean> => {
    setBusy(true); setError(null);
    try { return (await fn()) === true; } catch (e) { setError({ title, message: msg(e) }); return false; } finally { setBusy(false); }
  }, []);

  const show = useCallback((loaded: LoadedProject) => {
    store.reset(loaded.project);
    adopt(loaded.location, loaded.manifest);
    loadTarget(loaded.project.id, null);
    setAutosaves((r) => r.filter((x) => x.id !== loaded.project.id));
  }, [store, adopt, loadTarget]);

  const showFile = useCallback(async (ref: ProjectFileRef, bytes?: Uint8Array) => {
    const opened = await loadProjectFile(ref, bytes);
    store.reset(opened.project);
    adopt(opened.location, emptyManifest(opened.project.id), opened.savedAt);
    loadTarget(opened.project.id, opened.target);
    setAutosaves((r) => r.filter((x) => x.id !== opened.project.id));
  }, [store, adopt, loadTarget]);

  const replace = useCallback((project: WeaponPackProject) => {
    bindProjectSource(null);
    store.reset(project);
    adopt(MEMORY, emptyManifest(project.id));
    setSaveState('dirty');
    setLastExport(null);
    loadTarget(project.id, null);
    setAutosaves((r) => r.filter((x) => x.id !== project.id));
  }, [store, adopt, loadTarget]);

  const writeFile = useCallback(async (ref: ProjectFileRef) => {
    const version = store.version();
    setSaveState('saving');
    const t = targetRef.current;
    const missing = await saveProjectFile(ref, store.get(), t ? targetInfo(t) : null);
    savedVersion.current = version;
    const at = Date.now();
    setSavedAt(at);
    setSaveState(store.version() === version ? 'clean' : 'dirty');
    setRecents(await rememberProjectFile(ref, store.get(), at, false));
    if (missing.length) {
      setError({
        title: 'Saved, but some files were missing',
        message: `Not included: ${missing.join(', ')}. Bring them in again before you share the project.`,
      });
    }
  }, [store]);

  const saveAs = useCallback(() => guard("Couldn't save the project", async () => {
    const ref = await pickProjectToSave(projectFileName(store.get().meta.name));
    if (!ref) return false;
    await writeFile(ref);
    const loc: ProjectLocation = { kind: 'file', label: ref.kind === 'native' ? ref.path : ref.name, file: ref };
    setLocation(loc);
    locRef.current = loc;
    bindProjectSource(null);
    const list = await recentPacks();
    setLastExport(list.find((r) => r.label === loc.label)?.lastExport ?? null);
    return true;
  }), [guard, store, writeFile]);

  const openProject = useCallback(() => guard("Couldn't open that project", async () => {
    const picked = await pickProjectToOpen();
    if (!picked) return false;
    await showFile(picked.ref, picked.bytes);
    return true;
  }), [guard, showFile]);

  const openFolder = useCallback(() => guard("Couldn't open that project", async () => {
    const loaded = await openProjectFolder();
    if (!loaded) return false;
    show(loaded);
    return true;
  }), [guard, show]);

  const openRecent = useCallback((rec: RecentPack) => guard(`Couldn't open ${rec.name}`, async () => {
    if (rec.kind === 'file') await showFile(await recentFileRef(rec));
    else show(await loadProjectFolder(await recentHandle(rec)));
    return true;
  }), [guard, show, showFile]);

  const startNew = useCallback((project: WeaponPackProject, newTarget: TargetMod | null = null) => guard("Couldn't create the project", async () => {
    const ref = await pickProjectToSave(projectFileName(project.meta.name));
    if (!ref) return false;
    resetAssetCache();
    bindProjectSource(null);
    store.reset(project);
    setLastExport(null);
    setTargetState(newTarget);
    targetRef.current = newTarget;
    if (newTarget) void rememberTarget(project.id, newTarget);
    await writeFile(ref);
    adopt({ kind: 'file', label: ref.kind === 'native' ? ref.path : ref.name, file: ref }, emptyManifest(project.id), Date.now());
    return true;
  }), [guard, store, adopt, writeFile]);

  const newFolder = useCallback(async () => {
    await guard("Couldn't save a copy", async () => {
      const loc = await createProjectFolder(store.get());
      if (!loc) return;
      adopt(loc, emptyManifest(store.get().id));
    });
  }, [guard, store, adopt]);

  const saveNow = useCallback(async (): Promise<boolean> => {
    const loc = locRef.current;
    if (loc.kind === 'file' && loc.file) {
      return guard("Couldn't save the project", async () => { await writeFile(loc.file!); return true; });
    }
    if (loc.kind !== 'folder') { await saveAs(); return locRef.current.kind !== loc.kind; }
    return guard("Couldn't save the project", async () => {
      savedVersion.current = -1;
      await flush();
      return savedVersion.current !== -1;

    });
  }, [guard, flush, writeFile, saveAs]);

  const markTargetChanged = useCallback(() => {
    if (locRef.current.kind === 'file') { savedVersion.current = -1; setSaveState('dirty'); }
  }, []);

  const chooseTarget = useCallback(() => guard("Couldn't use that mod folder", async () => {
    const picked = await pickTargetMod();
    if (!picked) return false;
    const project = store.get();
    if (picked.layout && Object.entries(picked.layout).some(([k, v]) => (project.layout as unknown as Record<string, unknown>)[k] !== v)) {
      store.dispatch({ label: `Export to ${picked.target.handle.name}`, ops: [{ op: 'set', path: ['layout'], value: { ...project.layout, ...picked.layout } }] });
    }
    setTargetState(picked.target);
    targetRef.current = picked.target;
    void rememberTarget(project.id, picked.target);
    markTargetChanged();
    return true;
  }), [guard, store, markTargetChanged]);

  const clearTarget = useCallback(() => {
    setTargetState(null);
    targetRef.current = null;
    void rememberTarget(store.get().id, null);
    markTargetChanged();
  }, [store, markTargetChanged]);

  const recover = useCallback((rec: AutosaveRecord) => guard(`Couldn't open ${rec.name}`, async () => {
    const project = parseProject(rec.json);
    const home = recents.filter((r) => r.kind === 'file' && r.id === project.id).sort((a, b) => b.openedAt - a.openedAt)[0];
    if (!home) { replace(project); return true; }
    const ref = await recentFileRef(home);
    bindProjectSource(null);
    store.reset(project);
    adopt({ kind: 'file', label: home.label, file: ref }, emptyManifest(project.id), home.savedAt ?? 0);
    savedVersion.current = -1;
    setSaveState('dirty');
    setSavedAt(home.savedAt ?? null);
    loadTarget(project.id, null);
    setAutosaves((r) => r.filter((x) => x.id !== project.id));
    return true;
  }), [guard, recents, replace, store, adopt, loadTarget]);

  const discardRecovery = useCallback((id: string) => {
    void clearAutosave(id);
    setAutosaves((r) => r.filter((x) => x.id !== id));
  }, []);

  const forgetRecent = useCallback((label: string) => {
    void forgetPack(label).then(setRecents);
  }, []);

  const noteExported = useCallback((label: string) => {
    setLastExport({ label, at: Date.now() });
    const loc = locRef.current;
    if (loc.kind === 'folder' || loc.kind === 'file') void noteExport(loc.label, label).then(setRecents);
  }, []);

  const savedAtById = new Map<string, number>();
  for (const r of recents) savedAtById.set(r.id, r.kind === 'file' ? (r.savedAt ?? 0) : Number.POSITIVE_INFINITY);
  const recovery = autosaves.filter((a) => !(savedAtById.has(a.id) && a.savedAt <= savedAtById.get(a.id)! + 2000));

  return {
    location, manifest, setManifest, saveState, savedAt, error, busy, recovery, recents, lastExport, target,
    openProject, openFolder, openRecent, startNew, recover, newFolder, saveNow, saveAs, chooseTarget, clearTarget,
    replace, discardRecovery, forgetRecent, noteExported, refresh,
    clearError: () => setError(null),
  };
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
