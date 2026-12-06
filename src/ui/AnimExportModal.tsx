import { useCallback, useEffect, useState } from 'react';
import { useProjectApi, useProjectSelector } from '../state/project-context';
import { setPath } from '@core/model/patch';
import type { AnimOnly } from '@core/model/project';
import {
  animSubdir, pickAnimFolder, previewAnimExport, rememberAnimDir, restoreAnimDir, writeAnimExport,
  type AnimDest, type AnimFileState, type AnimPreview,
} from '../platform/anim-out';
import { Dialog } from './Dialog';
import { Icon, IconBtn } from './icons';

const STATE_TEXT: Record<AnimFileState, string> = { new: 'New', replaces: 'Replaces existing file', same: 'Unchanged' };

export function AnimExportModal({ onClose }: { onClose: () => void }) {
  const { store, dispatch } = useProjectApi();
  const settings = useProjectSelector(['animOnly'], useCallback((p) => p.animOnly, []));
  const projectId = store.get().id;
  const dest: AnimDest = settings?.out ?? 'mod';
  const [dirs, setDirs] = useState<Partial<Record<AnimDest, FileSystemDirectoryHandle | null>>>({});
  const [preview, setPreview] = useState<AnimPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wrote, setWrote] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const mod = await restoreAnimDir(projectId, 'mod', settings?.mod);
      const folder = await restoreAnimDir(projectId, 'folder', settings?.folder);
      if (live) setDirs({ mod, folder });
    })();
    return () => { live = false; };
  }, [projectId]);

  const dir = dirs[dest] ?? null;
  const look = useCallback(async (d: AnimDest, h: FileSystemDirectoryHandle | null) => {
    setPreview(null); setWrote(null); setError(null);
    if (!h) return;
    setBusy(true);
    try {
      setPreview(await previewAnimExport(store.get(), d, h));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [store]);
  useEffect(() => { if (dirs[dest] !== undefined) void look(dest, dirs[dest] ?? null); }, [dest, dirs, look]);

  const save = (label: string, next: AnimOnly) => dispatch(setPath(label, ['animOnly'], next));
  const choose = (d: AnimDest) => {
    if (d === dest || !settings) return;
    save(d === 'mod' ? "Export to the mod's animation folder" : 'Export to a folder you choose', { ...settings, out: d });
  };
  const pickFolder = async () => {
    const h = await pickAnimFolder();
    if (!h || !settings) return;
    const info = await rememberAnimDir(projectId, 'folder', h);
    setDirs((x) => ({ ...x, folder: h }));
    save('Choose where the animations export', { ...settings, out: 'folder', folder: info });
  };
  const write = async () => {
    if (!preview) return;
    setBusy(true); setError(null);
    try {
      const n = await writeAnimExport(preview, dest);
      setWrote(n);
      if (dir) setPreview(await previewAnimExport(store.get(), dest, dir));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const changed = preview ? preview.files.filter((f) => f.state !== 'same').length : 0;
  const where = (d: AnimDest) => {
    const info = d === 'mod' ? settings?.mod : settings?.folder;
    return info ? `${info.label}${animSubdir(d) ? `/${animSubdir(d).replace(/\/$/, '')}` : ''}` : null;
  };

  return (
    <Dialog onClose={onClose} label="Export animations" style={{
      width: 600, maxWidth: 'calc(100vw - 40px)', maxHeight: 'calc(100vh - 40px)',
      display: 'flex', flexDirection: 'column', textAlign: 'left', padding: 22, gap: 12,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ flex: 1, fontSize: 17, fontWeight: 700 }}>Export animations</span>
        <IconBtn icon="x" title="Close" onClick={onClose} style={{ border: 0, background: 'transparent', color: 'var(--muted)' }} />
      </div>
      <div style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.5 }}>
        Only the animation files are written. Nothing else in the mod changes.
      </div>

      <div role="radiogroup" aria-label="Where they go" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {(['mod', 'folder'] as const).map((d) => {
          const on = dest === d;
          const off = d === 'mod' && !settings?.mod;
          return (
            <div key={d} role="radio" aria-checked={on} aria-disabled={off} tabIndex={off ? -1 : 0}
              onClick={() => { if (!off) choose(d); }}
              onKeyDown={(e) => { if (!off && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); choose(d); } }}
              style={{
                display: 'flex', alignItems: 'center', gap: 10, padding: '9px 11px', borderRadius: 7,
                cursor: off ? 'default' : 'pointer', opacity: off ? 0.5 : 1,
                background: on ? 'var(--accent-fill)' : 'var(--inset)', border: `1px solid ${on ? 'var(--accent)' : 'transparent'}`,
              }}>
              <Icon name="folder" size={15} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13 }}>{d === 'mod' ? "The mod's animation folder" : 'A folder you choose'}</div>
                <div style={{ fontSize: 11.5, color: 'var(--muted)', fontFamily: 'var(--mono)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {where(d) ?? (d === 'mod' ? 'No mod loaded' : 'Not chosen yet')}
                </div>
              </div>
              {d === 'folder' ? (
                <button className="secondary" style={{ fontSize: 12, padding: '4px 10px' }}
                  onClick={(e) => { e.stopPropagation(); void pickFolder(); }}>{settings?.folder ? 'Change' : 'Choose'}</button>
              ) : null}
            </div>
          );
        })}
      </div>

      <div style={{ flex: 1, minHeight: 60, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 3 }}>
        {busy && !preview ? <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5, color: 'var(--muted)' }}><span className="spinner" />Getting the files ready</div> : null}
        {!busy && !dir && dirs[dest] !== undefined ? (
          <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
            {dest === 'folder' ? 'Choose a folder first.' : "Gunworks can't find the mod folder any more. Load the mod again, or choose a folder."}
          </div>
        ) : null}
        {preview && !preview.files.length ? (
          <div style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.5 }}>
            No animations yet. Set one up for a gun in Gunworks, then animate it in Survivor Studio.
          </div>
        ) : null}
        {preview?.files.map((f) => (
          <div key={f.name} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, padding: '3px 2px' }}>
            <span className={`stationdot ${f.state === 'same' ? 'done' : ''}`} />
            <span style={{ flex: 1, minWidth: 0, fontFamily: 'var(--mono)', fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
            <span style={{ fontSize: 11.5, color: f.state === 'replaces' ? 'var(--warn)' : 'var(--muted)' }}>{STATE_TEXT[f.state]}</span>
          </div>
        ))}
        {preview?.notes.map((n) => <div key={n} style={{ fontSize: 12, color: 'var(--warn)', lineHeight: 1.5 }}>{n}</div>)}
      </div>

      {error ? <div style={{ fontSize: 12.5, color: 'var(--danger-soft)', lineHeight: 1.5 }}>{error}</div> : null}
      {wrote !== null ? <div role="status" style={{ fontSize: 12.5, color: 'var(--ok-text)' }}>Wrote {wrote} file{wrote === 1 ? '' : 's'}.</div> : null}

      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        {error && dir ? <button className="secondary" disabled={busy} onClick={() => void look(dest, dir)}>Try again</button> : null}
        <button className="secondary" onClick={onClose}>{wrote !== null ? 'Done' : 'Cancel'}</button>
        <button className="ibtn" disabled={busy || !preview || !changed} onClick={() => void write()}>
          {busy && preview ? <span className="spinner" /> : <Icon name="package" size={14} />}
          {!preview ? 'Export' : changed ? `Export ${changed} file${changed === 1 ? '' : 's'}` : 'Nothing new to export'}
        </button>
      </div>
    </Dialog>
  );
}
