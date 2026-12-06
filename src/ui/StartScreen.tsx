import { useId, type ReactNode } from 'react';
import type { ProjectFile } from '../state/project-file';
import type { RecentPack } from '../platform/recent-packs';
import type { AutosaveRecord } from '../platform/idb';
import { IconBtn } from './icons';

export interface OpenPackSummary { name: string; modId: string; guns: number; where: string | null }

export function StartScreen({ file, current, onBack, onNew, onImportModels, onImportMod, onAnimateMod, onOpened, game }: {
  file: ProjectFile;
  current: OpenPackSummary | null;
  onBack: () => void;
  onNew: () => void;
  onImportModels: () => void;
  onImportMod: () => void;
  onAnimateMod: () => void;
  onOpened: () => void;
  game: ReactNode;
}) {
  const open = async (go: Promise<boolean> | boolean) => { if (await go) onOpened(); };

  return (
    <div className="overview-enter" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ padding: '4px 2px 2px' }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>Projects</h1>
      </div>

      {current ? (
        <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', borderColor: '#3d6fe699' }}>
          <PackTile name={current.name} />
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: 15, fontWeight: 700 }}>{current.name}</div>
            <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 1 }}>
              <span style={{ fontFamily: 'var(--mono)' }}>{current.modId}</span>
              {' '}&middot; {plural(current.guns, 'gun')} &middot;{' '}
              {current.where ? `saved in ${current.where}` : <span style={{ color: 'var(--warn)' }}>not saved yet</span>}
            </div>
          </div>
          <button onClick={onBack}>Back to it</button>
        </div>
      ) : null}

      <div className="start-grid">
        <div className="card">
          <div className="seclabel" style={{ marginBottom: 10 }}>Start a project</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Action primary icon={<PlusIcon />} title="New project" onClick={onNew}
              tip="Start with an empty project and add guns from the built-in gun types." />
            <Action icon={<BoxIcon />} title="Import models" onClick={onImportModels}
              tip="Choose a folder with models and textures." />
            <Action icon={<ImportIcon />} title="Import a mod" onClick={onImportMod}
              tip="Import an existing weapon mod to use Gunworks. The original mod is not changed." />
            <Action icon={<FilmIcon />} title="Animate a mod's guns" onClick={onAnimateMod}
              tip="Add animations made in Survivor Studio to an existing mod. Its guns, ammo and stats aren't changed." />
          </div>
        </div>

        <div className="card" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="seclabel" style={{ marginBottom: 10 }}>Open a project</div>
          {file.recents.length ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
              {file.recents.map((r) => (
                <RecentRow key={r.label} rec={r} busy={file.busy}
                  onOpen={() => void open(file.openRecent(r))}
                  onForget={() => file.forgetRecent(r.label)} />
              ))}
            </div>
          ) : null}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button style={{ display: 'flex', alignItems: 'center', gap: 7 }} disabled={file.busy} onClick={() => void open(file.openProject())}>
              <FileIcon /> Open
            </button>
            <button className="secondary" style={{ display: 'flex', alignItems: 'center', gap: 7 }}
              disabled={file.busy} onClick={() => void open(file.openFolder())} title="Open an older folder project">
              <FolderIcon /> Folder
            </button>
          </div>

          {file.recovery.length ? (
            <div style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
              <div className="seclabel" style={{ marginBottom: 2 }}>Unsaved work</div>
              <div style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.5, marginBottom: 8 }}>Open and save to prevent them from getting lost.</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {file.recovery.map((r) => (
                  <UnsavedRow key={r.id} rec={r}
                    onOpen={() => void open(file.recover(r))}
                    onDiscard={() => file.discardRecovery(r.id)} />
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {game}
    </div>
  );
}

function Action({ icon, title, primary, onClick, tip }: {
  icon: ReactNode; title: string; primary?: boolean; onClick: () => void; tip: string;
}) {
  const id = useId();
  return (
    <button onClick={onClick} className="start-action" data-primary={primary ? '1' : undefined}
      aria-labelledby={`${id}t`} aria-describedby={`${id}d`} style={{ alignItems: 'center' }}>
      <span className="start-action-icon">{icon}</span>
      <span style={{ minWidth: 0 }}>
        <span id={`${id}t`} style={{ display: 'block', fontSize: 13.5, fontWeight: 700 }}>{title}</span>
        <span id={`${id}d`} style={{ display: 'block', fontSize: 12, color: 'var(--muted)', lineHeight: 1.45, marginTop: 1 }}>{tip}</span>
      </span>
    </button>
  );
}

function RecentRow({ rec, busy, onOpen, onForget }: { rec: RecentPack; busy: boolean; onOpen: () => void; onForget: () => void }) {
  return (
    <div className="recent-row">
      <button className="recent-open" disabled={busy} onClick={onOpen} title={`Open ${rec.name} from ${rec.label}`}>
        <PackTile name={rec.name} small />
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: 'flex', alignItems: 'baseline', gap: 7 }}>
            <span style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{rec.name}</span>
            <span style={{ fontSize: 11, color: 'var(--muted)', flexShrink: 0 }}>{plural(rec.guns, 'gun')}{rec.kind === 'file' ? '' : ', folder'}</span>
          </span>
          <span style={{ display: 'block', fontSize: 11.5, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {rec.label}
          </span>
        </span>
        <span className="recent-ago" style={{ fontSize: 11, color: 'var(--muted)', flexShrink: 0 }}>{ago(rec.openedAt)}</span>
      </button>
      <button className="iconbtn" title="Remove from the list. The file isn't deleted." onClick={onForget}>
        <XIcon />
      </button>
    </div>
  );
}

function UnsavedRow({ rec, onOpen, onDiscard }: { rec: AutosaveRecord; onOpen: () => void; onDiscard: () => void }) {
  return (
    <div className="modrow">
      <span className="stationdot warn" />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{rec.name}</div>
        <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>{plural(rec.guns, 'gun')}, {ago(rec.savedAt)}</div>
      </div>
      <IconBtn icon="trash" danger title="Discard" onClick={() => { if (window.confirm(`Discard "${rec.name}"? This can't be undone.`)) onDiscard(); }} />
      <button style={{ fontSize: 12, padding: '4px 10px' }} onClick={onOpen}>Open</button>
    </div>
  );
}

export function PackTile({ name, small }: { name: string; small?: boolean }) {
  const s = small ? 32 : 44;
  return (
    <span style={{
      width: s, height: s, borderRadius: small ? 7 : 9, background: 'var(--inset)',
      display: 'grid', placeItems: 'center', color: 'var(--muted)', fontWeight: 700, fontSize: small ? 13 : 17, flexShrink: 0,
    }}>{(name.trim()[0] ?? '?').toUpperCase()}</span>
  );
}

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

export function ago(t: number): string {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const Svg = ({ children, size = 18 }: { children: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round">{children}</svg>
);
const PlusIcon = () => <Svg><path d="M12 5v14" /><path d="M5 12h14" /></Svg>;
const BoxIcon = () => (
  <Svg>
    <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
    <path d="m3.3 7 8.7 5 8.7-5" /><path d="M12 22V12" />
  </Svg>
);
const ImportIcon = () => (
  <Svg><path d="M12 3v12" /><path d="m8 11 4 4 4-4" /><path d="M8 5H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-4" /></Svg>
);
export const FolderIcon = () => (
  <Svg size={14}>
    <path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" />
  </Svg>
);
const FileIcon = () => (
  <Svg size={14}><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" /></Svg>
);
const FilmIcon = () => (
  <Svg><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M7 3v18" /><path d="M17 3v18" /><path d="M3 8h4" /><path d="M3 16h4" /><path d="M17 8h4" /><path d="M17 16h4" /></Svg>
);
const XIcon = () => <Svg size={12}><path d="M18 6 6 18" /><path d="m6 6 12 12" /></Svg>;
