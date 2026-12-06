import { resolveBody } from '@core/scripts/character-core.js';
import type { PackTabId, StationId } from '@core/validate/stations-shared';
import { Icon, IconBtn } from './ui/icons';
import { UpdateButton } from './ui/UpdateButton';
import { converter } from './render/converter';
import type { BodyInput } from './viewport/rig-engine';
import { useCallback, useEffect, useState } from 'react';
import { ProjectProvider, useHistory, useProjectApi, useProjectSelector } from './state/project-context';
import { useProjectFile, type ProjectFile } from './state/project-file';
import { devFsHandle, devFsRoots } from './platform/http-fs';
import { PackView } from './ui/PackView';
import { Bench } from './ui/Bench';
import { useShortcuts } from './ui/use-shortcuts';
import { ScanOverlay } from './ui/ScanOverlay';
import { ExportModal } from './ui/ExportModal';
import { AnimExportModal } from './ui/AnimExportModal';
import { AnimProjectView } from './ui/AnimProjectView';
import { ImportModal } from './ui/ImportModal';
import { LooseImportModal } from './ui/LooseImportModal';
import { ReplaceConfirm } from './ui/ReplaceConfirm';
import { Info } from './ui/Info';
import { ProblemsButton, ProblemsPanel } from './ui/Problems';
import { NewPackModal } from './ui/NewPackModal';
import { FolderIcon, PackTile, StartScreen, plural } from './ui/StartScreen';
import { useDismiss } from './ui/use-dismiss';
import { emptyProject } from '@core/model/defaults';
import { targetOf, type Finding } from '@core/validate/findings';
import { isWeapon, type WeaponPackProject } from '@core/model/project';
import { ensurePermission, fileAccessSupported, hasReadPermission } from './platform/platform';
import {
  buildWorkspace, externalAssetReader, gameLookup, pickInstall, pickModsFolder, rememberedInstall,
  rememberedMods, type ScanProgress, type Workspace,
} from './platform/install';
import { bindExternalSource, bindGameLookup } from './platform/asset-store';
import { setGameIcons } from './state/game-icons';
import { setGameLoot } from './state/game-loot';
import { scriptItemKinds } from '@core/world/loot';
import { useLinkHost } from './platform/survivor-link';
import { LinkJobsPill } from './ui/LinkStatus';

export function App() {
  const [initial] = useState<WeaponPackProject>(() => emptyProject({ modId: 'MyGuns', name: 'My Guns' }));
  return (
    <ProjectProvider initial={initial}>
      <Shell />
    </ProjectProvider>
  );
}

type View = { kind: 'home' } | { kind: 'pack'; tab?: PackTabId; focusItem?: string; at?: number } | { kind: 'bench'; fullType: string; station?: StationId; at?: number };

const sameView = (a: View, b: View): boolean =>
  a.kind === b.kind && (a.kind !== 'bench' || b.kind !== 'bench' || (a.fullType === b.fullType && (a.station ?? 'model') === (b.station ?? 'model')))
  && (a.kind !== 'pack' || b.kind !== 'pack' || a.tab === b.tab);

function useNavHistory() {
  const [hist, setHist] = useState<{ stack: View[]; i: number }>({ stack: [{ kind: 'home' }], i: 0 });
  const go = useCallback((v: View) => setHist((h) => {
    if (sameView(h.stack[h.i], v)) return { stack: [...h.stack.slice(0, h.i), v, ...h.stack.slice(h.i + 1)], i: h.i };
    const stack = [...h.stack.slice(0, h.i + 1), v].slice(-50);
    return { stack, i: stack.length - 1 };
  }), []);
  const step = useCallback((by: -1 | 1) => setHist((h) => {
    const i = h.i + by;
    if (i < 0 || i >= h.stack.length) return h;
    const v = h.stack[i];
    const stamped: View = v.kind === 'bench' ? { ...v, station: v.station ?? 'model', at: Date.now() } : v.kind === 'pack' ? { ...v, at: Date.now() } : v;
    return { stack: h.stack.map((x, j) => (j === i ? stamped : x)), i };
  }), []);
  const back = useCallback(() => step(-1), [step]);
  const forward = useCallback(() => step(1), [step]);
  return { view: hist.stack[hist.i], go, back, forward, canBack: hist.i > 0, canForward: hist.i < hist.stack.length - 1 };
}

function Shell() {
  useShortcuts();
  const { store, dispatch } = useProjectApi();
  const nav = useNavHistory();
  const { view, go: setView } = nav;
  useEffect(() => {
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3) { e.preventDefault(); nav.back(); } else if (e.button === 4) { e.preventDefault(); nav.forward(); }
    };
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      e.preventDefault();
      if (e.key === 'ArrowLeft') nav.back(); else nav.forward();
    };
    window.addEventListener('mouseup', onMouse);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mouseup', onMouse); window.removeEventListener('keydown', onKey); };
  }, [nav.back, nav.forward]);
  const [packOpen, setPackOpen] = useState(false);
  const [newPack, setNewPack] = useState(false);
  const [install, setInstall] = useState<FileSystemDirectoryHandle | null>(null);
  const [modsRoot, setModsRoot] = useState<FileSystemDirectoryHandle | null>(null);
  const [ws, setWs] = useState<Workspace | null>(null);
  const [scan, setScan] = useState<ScanProgress | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState<false | 'mod' | 'animations'>(false);
  const [confirmReplace, setConfirmReplace] = useState<false | 'mod' | 'animations' | 'models-new'>(false);
  const [importingLoose, setImportingLoose] = useState<'new' | 'into' | null>(null);
  const [problems, setProblems] = useState(false);
  const [imported, setImported] = useState<{ name: string; notes: string[] } | null>(null);
  const file = useProjectFile(store);
  useLinkHost({ store, dispatch, install }, useProjectSelector(['id'], useCallback((p) => p.id, [])));

  const gunCount = useProjectSelector(
    ['scripts', 'items'],
    useCallback((p) => Object.values(p.scripts.items).filter((i) => i.kind === 'weapon').length, []),
  );

  const packName = useProjectSelector(['meta', 'name'], useCallback((p) => p.meta.name, []));
  const animOnly = useAnimOnly();
  const modId = useProjectSelector(['meta', 'modId'], useCallback((p) => p.meta.modId, []));
  const gunName = useProjectSelector(
    ['scripts', 'items'],
    useCallback((p) => {
      if (view.kind !== 'bench') return null;
      const it = p.scripts.items[view.fullType];
      return it && isWeapon(it) ? it.displayName : view.fullType;
    }, [view]),
  );

  const [needsGrant, setNeedsGrant] = useState(false);

  useEffect(() => {
    void (async () => {
      const dev = await devFsRoots();
      if (dev.length) {
        const pick = (k: string) => {
          const r = dev.find((x) => x.key === k);
          return r ? devFsHandle(r.key, r.name) : null;
        };
        const di = pick('game');
        const dm = pick('mods');
        setInstall(di);
        setModsRoot(dm);
        setNeedsGrant(false);
        if (di || dm) await rescan(di, dm);
        return;
      }

      const inst = (await rememberedInstall()) ?? null;
      const mods = (await rememberedMods()) ?? null;
      setInstall(inst);
      setModsRoot(mods);
      if (!inst && !mods) return;
      const ok = await Promise.all([
        inst ? hasReadPermission(inst) : Promise.resolve(true),
        mods ? hasReadPermission(mods) : Promise.resolve(true),
      ]);
      const lapsed = ok.some((granted) => !granted);
      setNeedsGrant(lapsed);
      if (!lapsed) await rescan(inst, mods);
    })();
  }, []);

  const openFolders = async (inst = install, mods = modsRoot) => {
    const refused: string[] = [];
    if (inst && !(await ensurePermission(inst, 'read'))) refused.push('game install');
    if (mods && !(await ensurePermission(mods, 'read'))) refused.push('mods folder');
    if (refused.length) {
      setNeedsGrant(true);
      setError(`Can't read the ${refused.join(' or the ')}. Press Reconnect, or choose the folder again.`);
      return;
    }
    setNeedsGrant(false);
    await rescan(inst, mods);
  };

  const reconnect = () => openFolders();

  useEffect(() => {
    bindExternalSource(externalAssetReader(ws));
    setGameIcons(ws?.gameIcons);
    setGameLoot(ws?.loot, ws ? scriptItemKinds(ws.index.scriptFiles as Array<{ rel: string; text: string }>) : {});
    return () => bindExternalSource(null);
  }, [ws]);

  useEffect(() => {
    bindGameLookup(gameLookup(install));
    return () => bindGameLookup(null);
  }, [install]);

  const [rigBody, setRigBody] = useState<BodyInput | null>(null);
  useEffect(() => {
    let live = true;
    const resolver = ws?.index?.resolver;
    if (!resolver) { setRigBody(null); return; }
    void (async () => {
      try {
        const b = await resolveBody({ resolver, converter }, { gender: 'male' });
        if (live) setRigBody({ glb: b.meshGlb, skinTexture: b.skinTexture });
      } catch {
        if (live) setRigBody(null);
      }
    })();
    return () => { live = false; };
  }, [ws]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const index = ws?.index;
    const resolver = ws?.index?.resolver;
    const w = window as unknown as { __charProbe?: unknown; __closeCharProbe?: unknown };
    w.__charProbe = async (clip: string, item?: string) => {
      if (!resolver) return 'no resolver: connect the game folder first';
      const { runCharProbe } = await import('./viewport/char-probe');
      return runCharProbe({ resolver, converter }, { clip, item, index });
    };
    w.__closeCharProbe = async () => (await import('./viewport/char-probe')).closeCharProbe();
  }, [ws]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as unknown as { __openProject?: unknown }).__openProject = async (json: string) => {
      file.replace((await import('@core/model/persist')).parseProject(json));
      setPackOpen(true);
      setView({ kind: 'pack' });
    };
  }, [file]);

  const connectInstall = async () => {
    const h = await pickInstall();
    if (!h) return;
    setInstall(h);
    await openFolders(h, modsRoot);
  };

  const rescan = useCallback(async (inst = install, mods = modsRoot) => {
    if (!inst && !mods) return;
    setScanning(true); setError(null);
    try {
      setWs(await buildWorkspace(inst, mods, setScan));
      setNeedsGrant(false);
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      const denied = e instanceof DOMException
        ? e.name === 'NotAllowedError' || e.name === 'SecurityError'
        : /not allowed|permission/i.test(raw);
      if (denied) {
        setNeedsGrant(true);
        const which = mods && !(await hasReadPermission(mods)) ? 'mods folder'
          : inst && !(await hasReadPermission(inst)) ? 'game install'
            : 'folder';
        setError(`Lost access to the ${which}. Press Reconnect.`);
      } else {
        setError(`${raw.replace(/\.?\s*$/, '.')} Check the folders, then rescan.`);
      }
    } finally { setScanning(false); setScan(null); }
  }, [install, modsRoot]);

  const inFolder = file.location.kind === 'folder';
  const saved = inFolder || file.location.kind === 'file';
  const where = saved ? file.location.label : null;
  const goHome = () => { file.refresh(); setView({ kind: 'home' }); };
  const showFinding = (f: Finding) => {
    const t = targetOf(f);
    if (t?.kind === 'gun') setView({ kind: 'bench', fullType: t.gun, station: t.station, at: Date.now() });
    else if (t) setView({ kind: 'pack', tab: t.tab, focusItem: t.item, at: Date.now() });
  };
  const opened = () => { setPackOpen(true); setView({ kind: 'pack' }); };
  const beginImport = (kind: 'mod' | 'animations' | 'models-new') => {
    if (kind === 'models-new') setImportingLoose('new'); else setImporting(kind);
  };
  const startImport = (kind: 'mod' | 'animations' | 'models' | 'models-new') => {
    if (kind === 'models' && packOpen) { setImportingLoose('into'); return; }
    const k = kind === 'models' ? 'models-new' : kind;
    if (packOpen && (view.kind !== 'home' || file.saveState !== 'clean')) setConfirmReplace(k); else beginImport(k);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 's') return;
      e.preventDefault();
      if (packOpen && !file.busy) void (e.shiftKey ? file.saveAs() : file.saveNow());
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [packOpen, file]);

  const gameCard = (
    <GameFolders
      install={install}
      modsRoot={modsRoot}
      ws={ws}
      scanning={scanning}
      needsGrant={needsGrant}
      onPickInstall={connectInstall}
      onPickMods={async () => {
        const h = await pickModsFolder();
        if (!h) return;
        setModsRoot(h);
        await openFolders(install, h);
      }}
      onRescan={() => void rescan()}
      onReconnect={() => void reconnect()}
    />
  );
  const gameReady = !!ws && !needsGrant;

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <Header
        view={view.kind}
        packOpen={packOpen}
        packName={packName}
        modId={modId}
        gunName={gunName}
        canExport={gunCount > 0}
        onExport={() => setExporting(true)}
        onHome={goHome}
        onPack={() => setView({ kind: 'pack' })}
        onNew={() => setNewPack(true)}
        onOpened={opened}
        onProblems={() => setProblems(true)}
        onOpenGun={(fullType) => setView({ kind: 'bench', fullType, station: 'animation', at: Date.now() })}
        file={file}
        nav={nav}
      />

      <main style={{
        flex: 1, minHeight: 0, width: '100%', margin: '0 auto',
        maxWidth: view.kind === 'bench' ? undefined : 1000,
        padding: view.kind === 'bench' ? 0 : '26px 24px 48px',
        display: view.kind === 'bench' ? 'flex' : undefined,
        flexDirection: view.kind === 'bench' ? 'column' : undefined,
        overflowY: view.kind === 'bench' ? 'hidden' : 'auto',
      }}>
        {view.kind !== 'bench' && !fileAccessSupported() ? <UnsupportedBrowser /> : null}
        {view.kind === 'pack' && imported ? (
          <ImportedCard name={imported.name} notes={imported.notes} onDismiss={() => setImported(null)} />
        ) : null}
        {error ? <ErrorCard message={error} /> : null}
        {file.error && !newPack ? <ErrorCard title={file.error.title} message={file.error.message} onDismiss={file.clearError} /> : null}

        {view.kind === 'home' ? (
          <StartScreen
            file={file}
            current={packOpen ? { name: packName, modId, guns: gunCount, where } : null}
            onBack={() => setView({ kind: 'pack' })}
            onNew={() => setNewPack(true)}
            onImportModels={() => startImport('models-new')}
            onImportMod={() => startImport('mod')}
            onAnimateMod={() => startImport('animations')}
            onOpened={opened}
            game={gameCard}
          />
        ) : view.kind === 'pack' ? (
          <>
            {gameReady ? null : <>{gameCard}<div style={{ height: 14 }} /></>}
            {animOnly ? (
              <AnimProjectView onOpenGun={(fullType) => setView({ kind: 'bench', fullType, station: 'animation', at: Date.now() })} onExport={() => setExporting(true)} />
            ) : <PackView
              onOpenGun={(fullType) => setView({ kind: 'bench', fullType })}
              onImportMod={() => startImport('mod')}
              onImportModels={() => startImport('models')}
              onExport={() => setExporting(true)}
              file={file}
              ws={ws}
              focusTab={view.kind === 'pack' ? view.tab : undefined}
              focusItem={view.kind === 'pack' ? view.focusItem : undefined}
              focusAt={view.kind === 'pack' ? view.at : undefined}
            />}
            {gameReady && ws ? <GameStrip ws={ws} scanning={scanning} onRescan={() => void rescan()} onChange={goHome} /> : null}
          </>
        ) : (
          <Bench fullType={view.fullType} onOpenStation={(station) => setView({ kind: 'bench', fullType: view.fullType, station })} onOpenTab={(tab) => setView({ kind: 'pack', tab, at: Date.now() })} station={view.station} stationAt={view.at} install={install} ws={ws} onConnectInstall={connectInstall} rigBody={rigBody} />
        )}
      </main>

      {scanning ? <ScanOverlay progress={scan} detail={scan ? `${scan.count} files` : undefined} /> : null}
      {problems ? (
        <ProblemsPanel
          onClose={() => setProblems(false)}
          onGo={(f) => { showFinding(f); setProblems(false); }}
        />
      ) : null}
      {newPack ? (
        <NewPackModal
          busy={file.busy}
          error={file.error?.message ?? null}
          leaving={packOpen && !saved && gunCount > 0 ? packName : null}
          onClose={() => { setNewPack(false); file.clearError(); }}
          onCreate={async (project, target) => {
            const ok = await file.startNew(project, target);
            if (ok) { setImported(null); opened(); }
            return ok;
          }}
        />
      ) : null}
      {exporting && animOnly ? <AnimExportModal onClose={() => setExporting(false)} /> : null}
      {exporting && !animOnly ? (
        <ExportModal
          manifest={file.manifest}
          onManifest={file.setManifest}
          install={install}
          modsRoot={modsRoot}
          packFolder={inFolder && file.location.sink ? file.location.sink : null}
          targetMod={file.target}
          onExported={file.noteExported}
          onGo={(f) => { showFinding(f); setExporting(false); }}
          onChooseProjectMod={file.chooseTarget}
          onClose={() => setExporting(false)}
        />
      ) : null}
      {confirmReplace ? (
        <ReplaceConfirm
          name={packName}
          where={where}
          unsaved={file.saveState !== 'clean'}
          canSave={saved}
          models={confirmReplace === 'models-new'}
          onCancel={() => setConfirmReplace(false)}
          onReplace={() => { setConfirmReplace(false); beginImport(confirmReplace); }}
          onSaveThen={() => { setConfirmReplace(false); void file.saveNow().then((ok) => { if (ok) beginImport(confirmReplace); }); }}
        />
      ) : null}
      {importing ? (
        <ImportModal
          animations={importing === 'animations'}
          onClose={() => setImporting(false)}
          onImported={(project, notes) => {
            file.replace(project);
            opened();
            setImporting(false);
            setImported({ name: project.meta.name, notes });
            void file.saveAs();
          }}
        />
      ) : null}
      {importingLoose ? (
        <LooseImportModal
          into={importingLoose === 'into' ? store.get() : undefined}
          onClose={() => setImportingLoose(null)}
          onImported={(project, notes) => {
            if (importingLoose === 'into') {
              dispatch({
                label: 'Import more models',
                ops: (['assets', 'scripts', 'gunworks', 'recipeDefaults', 'i18n'] as const).map((k) => ({ op: 'set' as const, path: [k], value: project[k] })),
              });
            } else {
              file.replace(project);
              void file.saveAs();
            }
            opened();
            setImportingLoose(null);
            setImported({ name: project.meta.name, notes });
          }}
        />
      ) : null}
    </div>
  );
}

function Header({ view, packOpen, packName, modId, gunName, canExport, onExport, onHome, onPack, onNew, onOpened, onProblems, onOpenGun, file, nav }: {
  view: View['kind']; packOpen: boolean; packName: string; modId: string; gunName: string | null; canExport: boolean;
  onExport: () => void; onHome: () => void; onPack: () => void; onNew: () => void; onOpened: () => void;
  onProblems: () => void; onOpenGun: (fullType: string) => void; file: ProjectFile;
  nav: { back: () => void; forward: () => void; canBack: boolean; canForward: boolean };
}) {
  const { canUndo, canRedo, undo, redo, undoLabel, redoLabel } = useHistory();
  const animOnly = useAnimOnly();
  const showPack = packOpen && view !== 'home';
  return (
    <header style={{
      display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px',
      borderBottom: '1px solid var(--line)', background: 'var(--panel)', flexShrink: 0,
    }}>
      <button onClick={onHome} title="Start screen" aria-label={showPack ? 'Start screen' : undefined} style={{
        all: 'unset', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0,
      }}>
        <span aria-hidden="true" style={{
          width: 30, height: 30, borderRadius: 9, background: 'var(--accent)', color: '#fff',
          display: 'grid', placeItems: 'center', fontWeight: 700, fontSize: 13,
        }}>GW</span>
        {showPack ? null : <span style={{ fontSize: 15, fontWeight: 700 }}>PZ Gunworks Studio</span>}
      </button>

      <div style={{ display: 'flex', gap: 2, flexShrink: 0 }}>
        <IconBtn icon="left" title="Back (Alt+Left)" disabled={!nav.canBack} onClick={nav.back} size={30} style={{ border: 0, background: 'transparent' }} />
        <IconBtn icon="right" title="Forward (Alt+Right)" disabled={!nav.canForward} onClick={nav.forward} size={30} style={{ border: 0, background: 'transparent' }} />
      </div>

      <PackMenu
        packOpen={packOpen}
        packName={packName}
        modId={modId}
        canExport={canExport}
        file={file}
        onNew={onNew}
        onOpened={onOpened}
        onExport={onExport}
        onHome={onHome}
      />

      {showPack ? (
        <nav style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: '1 1 0', overflow: 'hidden' }}>
          <span style={{ color: 'var(--muted)' }}>/</span>
          <button className="secondary" style={{ fontSize: 12.5, padding: '5px 10px', fontWeight: 600, maxWidth: 240, minWidth: 0, flexShrink: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
            onClick={onPack} title="Project page" aria-current={view === 'pack' ? 'page' : undefined}>
            {packName}
          </button>
          {gunName ? (
            <>
              <span style={{ color: 'var(--muted)' }}>/</span>
              <span style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{gunName}</span>
            </>
          ) : null}
        </nav>
      ) : null}

      {showPack ? null : <div style={{ flex: 1 }} />}
      <UpdateButton beforeInstall={async () => {
        const onDisk = file.location.kind === 'folder' || file.location.kind === 'file';
        if (onDisk && file.saveState === 'dirty') await file.saveNow();
      }} />
      {showPack ? (
        <>
          <LinkJobsPill onOpenGun={onOpenGun} />
          {animOnly ? null : <ProblemsButton onOpen={onProblems} />}
          <SaveStatus file={file} />
          <IconBtn icon="undo" title={canUndo ? `Undo ${undoLabel}` : 'Nothing to undo'} disabled={!canUndo} onClick={undo} size={30} />
          <IconBtn icon="redo" title={canRedo ? `Redo ${redoLabel}` : 'Nothing to redo'} disabled={!canRedo} onClick={redo} size={30} />
          <button
            className="ibtn"
            style={{ fontSize: 12.5, padding: '6px 12px 6px 10px' }}
            disabled={!canExport}
            title={!canExport ? 'Add a gun first' : animOnly ? 'Export animations' : 'Export mod'}
            onClick={onExport}
          ><Icon name="package" size={14} />Export</button>
        </>
      ) : null}
    </header>
  );
}

function SaveStatus({ file }: { file: ProjectFile }) {
  const kind = file.location.kind;
  const btn = { position: 'relative', width: 30, height: 30 } as const;
  const dot = (cls: string) => <span className={`stationdot ${cls}`} style={{ position: 'absolute', right: 3, top: 3, width: 6, height: 6 }} />;
  if (kind !== 'folder' && kind !== 'file') {
    return (
      <button className="iconbtn" disabled={file.busy} onClick={() => void file.saveNow()}
        title="Not saved yet. Save project (Ctrl+S)" aria-label="Save project"
        style={{ ...btn, color: 'var(--warn)', borderColor: '#7a682088' }}>
        <Icon name="save" size={15} />{dot('warn')}
      </button>
    );
  }
  const s = file.saveState;
  const asFile = kind === 'file';
  const text = s === 'saving' ? 'Saving' : s === 'error' ? "Couldn't save" : s === 'dirty' ? (asFile ? 'Unsaved changes' : 'Saving soon') : 'Saved';
  const title = asFile
    ? `${text}${file.savedAt ? ` (last saved ${clock(file.savedAt)})` : ''}. Ctrl+S saves to ${file.location.label}, Ctrl+Shift+S saves a copy.`
    : `${text}${file.savedAt ? ` (last saved ${clock(file.savedAt)})` : ''}. Autosaves to ${file.location.label}. Ctrl+S saves now.`;
  return (
    <button className="iconbtn" disabled={file.busy} onClick={() => void file.saveNow()} title={title} aria-label="Save"
      style={{ ...btn, color: s === 'error' ? 'var(--danger-soft)' : asFile && s === 'dirty' ? 'var(--warn)' : 'var(--muted)' }}>
      {s === 'saving' ? <span className="spinner" style={{ width: 12, height: 12, borderWidth: 2 }} /> : <Icon name="save" size={15} />}
      {s === 'saving' ? null : dot(s === 'error' ? 'bad' : s === 'dirty' ? (asFile ? 'warn' : 'doing') : 'done')}
    </button>
  );
}

function PackMenu({ packOpen, packName, modId, canExport, file, onNew, onOpened, onExport, onHome }: {
  packOpen: boolean; packName: string; modId: string; canExport: boolean; file: ProjectFile;
  onNew: () => void; onOpened: () => void; onExport: () => void; onHome: () => void;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open ? close : null);
  const kind = file.location.kind;
  const saved = kind === 'folder' || kind === 'file';
  const act = (fn: () => void) => () => { setOpen(false); fn(); };
  const opened = (go: Promise<boolean>) => void go.then((ok) => { if (ok) onOpened(); });
  const others = file.recents.filter((r) => !(saved && r.label === file.location.label)).slice(0, 5);
  const animOnly = useAnimOnly();

  return (
    <div style={{ position: 'relative', flexShrink: 0 }}>
      <button className="iconbtn" aria-expanded={open} title="Project" aria-label="Project menu"
        onClick={() => { if (!open) file.refresh(); setOpen((v) => !v); }} style={{ width: 30, height: 30 }}>
        <Icon name="menu" size={15} />
      </button>

      {open ? (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 20 }} onMouseDown={close} />
          <div role="menu" style={{
            position: 'absolute', top: 34, left: 0, width: 330, zIndex: 21, textAlign: 'left',
            background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10,
            padding: 6, boxShadow: '0 10px 28px #00000088',
          }}>
            {packOpen ? (
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '6px 8px 8px' }}>
                <PackTile name={packName} small />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{packName}</div>
                  <div style={{ fontSize: 11.5, color: saved ? 'var(--muted)' : 'var(--warn)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <span style={{ fontFamily: 'var(--mono)', color: 'var(--muted)' }}>{modId}</span>
                    {' '}&middot; {saved ? file.location.label : 'not saved yet'}
                  </div>
                </div>
              </div>
            ) : null}
            {packOpen ? (
              <>
                <MenuItem kbd="Ctrl+S" disabled={file.busy} onClick={act(() => void file.saveNow())}>
                  <Icon name="save" size={14} /> {saved ? 'Save' : 'Save project...'}
                </MenuItem>
                <MenuItem kbd="Ctrl+Shift+S" disabled={file.busy} onClick={act(() => void file.saveAs())}>Save as...</MenuItem>
                {animOnly ? null : (
                  <MenuItem disabled={file.busy} onClick={act(() => void file.chooseTarget())}>
                    {file.target ? 'Change where it exports...' : 'Choose where it exports...'}
                  </MenuItem>
                )}
                <MenuItem disabled={!canExport} onClick={act(onExport)}><Icon name="package" size={14} /> {animOnly ? 'Export animations...' : 'Export mod...'}</MenuItem>
                <div className="menu-sep" />
              </>
            ) : null}
            <MenuItem onClick={act(onNew)}><Icon name="plus" size={14} /> New project...</MenuItem>
            <MenuItem disabled={file.busy} onClick={act(() => opened(file.openProject()))}><Icon name="file" size={14} /> Open project...</MenuItem>
            <MenuItem disabled={file.busy} onClick={act(() => opened(file.openFolder()))}>
              <FolderIcon /> Open project folder...
            </MenuItem>
            {others.length ? (
              <>
                <div className="seclabel" style={{ padding: '8px 9px 3px' }}>Recent</div>
                {others.map((r) => (
                  <MenuItem key={r.label} disabled={file.busy} title={r.label} onClick={act(() => opened(file.openRecent(r)))}>
                    <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
                    <kbd>{r.kind === 'file' ? 'project' : 'folder'}</kbd>
                  </MenuItem>
                ))}
              </>
            ) : null}
            <div className="menu-sep" />
            <MenuItem onClick={act(onHome)}><Icon name="home" size={14} /> Start screen</MenuItem>
          </div>
        </>
      ) : null}
    </div>
  );
}

const useAnimOnly = () => useProjectSelector(['animOnly'], useCallback((p: WeaponPackProject) => Boolean(p.animOnly), []));

function MenuItem({ children, onClick, disabled, kbd, title }: {
  children: React.ReactNode; onClick: () => void; disabled?: boolean; kbd?: string; title?: string;
}) {
  return (
    <button role="menuitem" className="menu-item" title={title} aria-disabled={disabled ? 'true' : undefined}
      onClick={disabled ? undefined : onClick}>
      {children}
      {kbd ? <kbd>{kbd}</kbd> : null}
    </button>
  );
}

function GameStrip({ ws, scanning, onRescan, onChange }: { ws: Workspace; scanning: boolean; onRescan: () => void; onChange: () => void }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, padding: '6px 4px', fontSize: 12, color: 'var(--muted)' }}>
      <span className="stationdot done" />
      <span style={{ flex: 1, minWidth: 0 }} title={`${plural(ws.mods.length, 'mod')}, ${ws.index.animClips.length} animations`}>
        {ws.installName || 'Game'} connected
      </span>
      {scanning ? <span className="spinner" /> : <IconBtn icon="refresh" title="Rescan game and mods" onClick={onRescan} />}
      <IconBtn icon="folder" title="Change game folders" onClick={onChange} />
    </div>
  );
}

function ImportedCard({ name, notes, onDismiss }: { name: string; notes: string[]; onDismiss: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <span className={`stationdot ${notes.length ? 'warn' : 'done'}`} />
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontSize: 13.5, fontWeight: 700 }} title="The original mod wasn't changed">Imported {name}</div>
        </div>
        {notes.length ? (
          <button className="secondary" style={{ fontSize: 12.5, padding: '5px 11px' }} onClick={() => setOpen((v) => !v)}>
            {open ? 'Hide' : `${notes.length} note${notes.length === 1 ? '' : 's'}`}
          </button>
        ) : null}
        <IconBtn icon="x" title="Dismiss" onClick={onDismiss} />
      </div>
      {open ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 10, maxHeight: 220, overflow: 'auto' }}>
          {notes.map((n) => (
            <div key={n} style={{ display: 'flex', gap: 7, fontSize: 12, color: 'var(--muted)', lineHeight: 1.6 }}>
              <span className="stationdot warn" style={{ marginTop: 6, flexShrink: 0 }} />{n}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

const clock = (t: number): string => new Date(t).toLocaleString(undefined, {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

function GameFolders({ install, modsRoot, ws, scanning, needsGrant, onPickInstall, onPickMods, onRescan, onReconnect }: {
  install: FileSystemDirectoryHandle | null;
  modsRoot: FileSystemDirectoryHandle | null;
  ws: Workspace | null;
  scanning: boolean;
  needsGrant: boolean;
  onPickInstall: () => void;
  onPickMods: () => void;
  onRescan: () => void;
  onReconnect: () => void;
}) {
  return (
    <div className="card">
      <div className="seclabel" style={{ marginBottom: 10 }}>
        Your game
        <Info
          what="Where Project Zomboid is installed"
          effect="Gunworks reads the vanilla guns, parts and animations from here, and checks your names against them. It doesn't change anything in it."
        />
      </div>
      <FolderRow label="Game install" value={install?.name ?? null} onPick={onPickInstall}
        needsGrant={needsGrant && !!install}
        hint="steamapps/common/ProjectZomboid" />
      <div style={{ height: 8 }} />
      <FolderRow label="Mods folder" value={modsRoot?.name ?? null} onPick={onPickMods}
        needsGrant={needsGrant && !!modsRoot}
        hint="Zomboid/mods or Workshop" />

      {needsGrant ? (
        <div style={{
          marginTop: 10, background: 'var(--inset)', border: '1px solid #7a682088', borderRadius: 7,
          padding: '10px 11px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
        }}>
          <div style={{ flex: 1, minWidth: 160, fontSize: 12.5, color: 'var(--warn)' }}
            title="Browsers forget folder access on reload">Folder access expired</div>
          <button style={{ fontSize: 12.5, padding: '6px 12px' }} onClick={onReconnect}>Reconnect</button>
        </div>
      ) : ws ? (
        <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="pill pill-ok" title={`${ws.index.scriptFiles.length} script files, ${ws.index.animClips.length} animations`}>{ws.mods.length} mods</span>
          <div style={{ flex: 1 }} />
          {scanning ? <span className="spinner" /> : <IconBtn icon="refresh" title="Rescan game and mods" onClick={onRescan} />}
        </div>
      ) : (install || modsRoot) ? (
        <div style={{ marginTop: 10 }}>
          <button className="secondary" style={{ fontSize: 12.5, padding: '5px 11px' }} onClick={onRescan} disabled={scanning}>
            {scanning ? <><span className="spinner" /> Reading</> : 'Read my game'}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function FolderRow({ label, value, hint, needsGrant, onPick }: {
  label: string; value: string | null; hint: string; needsGrant?: boolean; onPick: () => void;
}) {
  return (
    <div className="modrow">
      <span className={`stationdot ${value ? (needsGrant ? 'warn' : 'done') : ''}`} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13 }}>{label}</div>
        <div style={{ fontSize: 11.5, color: needsGrant ? 'var(--warn)' : 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {value ? (needsGrant ? `${value} (needs access again)` : value) : hint}
        </div>
      </div>
      {value
        ? <IconBtn icon="folder" title={`Change ${label.toLowerCase()}`} onClick={onPick} size={30} />
        : <button className="secondary ibtn" style={{ fontSize: 12.5, padding: '6px 12px' }} onClick={onPick}><Icon name="folder" size={14} />Choose</button>}
    </div>
  );
}

function UnsupportedBrowser() {
  return (
    <div className="card" style={{ borderColor: '#7a2a2a88', marginBottom: 14 }}>
      <h2 style={{ margin: '0 0 6px', fontSize: 17 }}>Browser not supported</h2>
      <p style={{ margin: 0, color: 'var(--muted)', lineHeight: 1.6 }}>
        Opening folders needs Chrome, Edge or another Chromium browser, or the desktop app.
      </p>
    </div>
  );
}

function ErrorCard({ message, title, onDismiss }: { message: string; title?: string; onDismiss?: () => void }) {
  return (
    <div className="card" style={{ borderColor: '#7a2a2a88', marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ color: 'var(--danger-soft)', fontWeight: 700, marginBottom: 4 }}>
            {title ?? "Couldn't read your game folders"}
          </div>
          <div style={{ color: 'var(--muted)', fontSize: 13 }}>{message}</div>
        </div>
        {onDismiss ? <IconBtn icon="x" title="Dismiss" onClick={onDismiss} /> : null}
      </div>
    </div>
  );
}
