import { useState } from 'react';
import { Dialog } from './Dialog';
import { emptyProject, safeName } from '@core/model/defaults';
import type { PackLayout, WeaponPackProject } from '@core/model/project';
import { pickTargetMod, type TargetMod } from '../platform/project-target';
import { Info } from './Info';
import { Icon, IconBtn } from './icons';

export function NewPackModal({ onCreate, onClose, busy, leaving, error }: {
  onCreate: (project: WeaponPackProject, target: TargetMod | null) => Promise<boolean>;
  onClose: () => void;
  busy: boolean;
  leaving?: string | null;
  error?: string | null;
}) {
  const [name, setName] = useState('');
  const [typedId, setTypedId] = useState<string | null>(null);
  const [author, setAuthor] = useState('');
  const [target, setTarget] = useState<{ mod: TargetMod; layout: Partial<PackLayout> | null } | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const modId = typedId ?? (name.trim() ? safeName(name) : '');
  const ready = !!name.trim() && !!modId;
  const typed = !!(name.trim() || typedId || author.trim() || target);

  const chooseTarget = async () => {
    setPickError(null);
    try {
      const picked = await pickTargetMod();
      if (picked) setTarget({ mod: picked.target, layout: picked.layout });
    } catch (e) { setPickError(e instanceof Error ? e.message : String(e)); }
  };

  const create = async () => {
    if (!ready || busy) return;
    const project = emptyProject({ modId, name: name.trim(), author: author.trim() || undefined });
    if (target?.layout) project.layout = { ...project.layout, ...target.layout };
    if (await onCreate(project, target?.mod ?? null)) onClose();
  };

  const folderName = target?.mod.handle.name ?? null;

  return (
    <Dialog onClose={onClose} scrimCloses={!typed} labelledBy="newproject-title" style={{ width: 580 }}>
      <h2 id="newproject-title" style={{ margin: '0 0 16px', fontSize: 17, fontWeight: 700 }}>New project</h2>

      <Label htmlFor="np-name" info={{ what: 'The name shown in the mod list', effect: 'You can change it later.' }}>Name</Label>
      <input
        id="np-name"
        autoFocus
        value={name}
        placeholder="Cold War Rifles"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') void create(); }}
        style={{ width: '100%' }}
      />

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 12 }}>
        <div>
          <Label htmlFor="np-modid" info={{ what: 'Every item id in the mod starts with this, like ColdWarRifles.AK47' }}>Mod id</Label>
          <input
            id="np-modid"
            aria-describedby="np-modid-hint"
            value={modId}
            placeholder="ColdWarRifles"
            onChange={(e) => setTypedId(e.target.value ? safeName(e.target.value) : null)}
            style={{ width: '100%', fontFamily: 'var(--mono)' }}
          />
          <Hint id="np-modid-hint">You can't change this later.</Hint>
        </div>
        <div>
          <Label htmlFor="np-author">Made by</Label>
          <input id="np-author" value={author} placeholder="Your name" onChange={(e) => setAuthor(e.target.value)}
            style={{ width: '100%' }} />
        </div>
      </div>

      <Label style={{ marginTop: 16 }} info={{
        what: 'The mod this project exports to',
        effect: 'You can pick an existing mod or an empty folder, now or later.',
      }}>Exports to</Label>
      <div className="modrow" style={{ alignItems: 'center', gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
          <div
            style={{
              fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              color: target ? undefined : 'var(--muted)',
            }}
            title={target?.mod.label}
          >
            {target ? target.mod.label : 'Not chosen yet'}
          </div>
          {target ? (
            <span className="pill" style={{ fontSize: 10, padding: '0 7px', flexShrink: 0 }}>
              {target.layout ? 'Existing mod' : 'Empty folder'}
            </span>
          ) : null}
        </div>
        {target && folderName && safeName(folderName) !== modId ? (
          <IconBtn icon="type" title={`Use ${safeName(folderName)} as the mod id`}
            onClick={() => setTypedId(safeName(folderName))} />
        ) : null}
        <IconBtn icon="folder" title={target ? 'Change where it exports' : 'Choose where it exports'} disabled={busy}
          onClick={() => void chooseTarget()} />
      </div>
      {target ? (
        <Hint>{target.layout
          ? "Exporting adds files next to the mod's own files and doesn't overwrite them."
          : 'Exporting creates a new mod in this folder.'}</Hint>
      ) : null}
      {pickError ? <div style={{ fontSize: 12, color: 'var(--danger-soft)', marginTop: 6 }}>{pickError}</div> : null}

      <div style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.6, marginTop: 16 }}>
        Saved as a .gwproject file. You pick where after clicking Create. Ctrl+S saves your changes.
      </div>

      {leaving ? (
        <div style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.6, marginTop: 12 }}>
          {leaving} isn't saved. Reopen it from Unsaved work on the start screen.
        </div>
      ) : null}

      {error ? (
        <div style={{ fontSize: 12.5, color: 'var(--danger-soft)', lineHeight: 1.6, marginTop: 12 }}>{error}</div>
      ) : null}

      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 18 }}>
        <button className="secondary" onClick={onClose}>Cancel</button>
        <button
          className="ibtn"
          disabled={!ready || busy}
          title={!ready ? 'Name the project first' : 'Choose where to save'}
          onClick={() => void create()}
        >
          {busy ? <><span className="spinner" /> Creating</> : <><Icon name="save" />Create project</>}
        </button>
      </div>
    </Dialog>
  );
}

const Label = ({ children, style, info, htmlFor }: {
  children: React.ReactNode; style?: React.CSSProperties; info?: { what: string; effect?: string }; htmlFor?: string;
}) => (
  <div style={{
    display: 'flex', alignItems: 'center', gap: 6,
    fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginBottom: 5, ...style,
  }}>
    {htmlFor ? <label htmlFor={htmlFor}>{children}</label> : children}
    {info ? <Info what={info.what} effect={info.effect} /> : null}
  </div>
);

const Hint = ({ children, id }: { children: React.ReactNode; id?: string }) => (
  <div id={id} style={{ fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.5, marginTop: 4 }}>{children}</div>
);
