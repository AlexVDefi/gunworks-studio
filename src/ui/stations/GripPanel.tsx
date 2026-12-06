import { useCallback, useEffect, useMemo, useState } from 'react';
import { useProjectApi, useProjectSelector } from '../../state/project-context';
import type { Patch } from '@core/model/patch';
import {
  GRIP_CLASSES, GRIP_CLASS_LABEL, GRIP_ROLE_LABEL, gripCatalogue, gripClassOf, gripClipLabel,
  gripClips, gripRoleOf, gripRoles, type GripClass, type GripRole,
} from '@core/anim/grip-catalog';
import { gripProgress, type GripEntry } from '@core/anim/grip-edit';
import { editedBones, type Keyframes } from '@core/anim/pose-edit';
import { buildGripSet, materialiseGripClips } from '../../platform/build-grip';
import { gripProfileOf, isWeapon } from '@core/model/project';
import { qualifyPart } from '@core/anim/prop-choices';
import { stockClipReader } from '../../platform/install';
import { SurvivorLinkCard } from '../SurvivorLinkCard';
import { LinkLock } from '../LinkStatus';
import { useLinkLock } from '../../platform/survivor-link';
import { Muted } from '../controls';
import { Info } from '../Info';
import { Icon, IconBtn } from '../icons';
import { Dialog } from '../Dialog';

const linkBtn: React.CSSProperties = { fontSize: 12, padding: '4px 9px' };

interface Row extends Omit<GripEntry, 'clipId'> {
  clipId: string | null;
  lengthSeconds: number;
  role: GripRole;
}

export function GripPanel({ fullType, install, onConnectInstall, selectedClipId, onSelectClip }: {
  fullType: string;
  install?: FileSystemDirectoryHandle | null;
  onConnectInstall?: () => void | Promise<void>;
  selectedClipId: string | null;
  onSelectClip: (clipId: string | null) => void;
}) {
  const { store, dispatch } = useProjectApi();
  const [variant, setVariant] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  useEffect(() => { setVariant(null); setAdding(null); }, [fullType]);
  const lock = useLinkLock(store.get().id, fullType, 'grip', variant);
  const [building, setBuilding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<Array<{ clip: string; why: string }>>([]);
  const [cls, setCls] = useState<GripClass | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const say = useCallback((m: string) => setStatus(m), []);
  const data = useProjectSelector(
    ['anims', 'gunworks'],
    useCallback((p) => {
      const entry = p.gunworks.weapons[fullType];
      const setId = adding ? undefined : gripProfileOf(entry, variant)?.setId;
      const set = setId ? p.anims.gripSets[setId] : undefined;

      const gun = p.scripts.items[fullType];
      const label = (t: string) => p.scripts.items[t]?.displayName || t.split('.').pop() || t;
      const partGrips = (entry?.grip ?? []).filter((g) => g.when?.attach && g.when.present !== false)
        .map((g) => ({ id: g.id, part: g.when!.attach, label: label(g.when!.attach) }));
      const taken = new Set(partGrips.map((g) => g.part));
      const parts: Array<{ part: string; label: string; partType: string }> = [];
      for (const slot of gun && isWeapon(gun) ? gun.attachments : []) {
        for (const x of slot.parts) {
          const part = qualifyPart(x.itemFullType, gun!.module);
          if (!taken.has(part) && !parts.some((q) => q.part === part)) parts.push({ part, label: label(part), partType: p.scripts.items[part]?.partType || slot.partType });
        }
      }

      const built = new Map<string, { clipId: string; keyframes: Keyframes; done: boolean; seconds: number; linked: boolean }>();
      for (const id of set?.clipIds ?? []) {
        const c = p.anims.clips[id];
        if (!c) continue;
        built.set(c.gripClip ?? c.animName, {
          clipId: id,
          keyframes: (c.source.kind === 'baseDelta' ? c.source.keyframes : undefined) ?? {},
          done: c.done === true,
          seconds: c.lengthSeconds,
          linked: c.link?.app === 'survivor',
        });
      }

      const gripClass = (set?.gripClass as GripClass | undefined) ?? null;
      const offered = gripClass
        ? gripCatalogue(gripClass, { all: set?.allClips === true })
        : [...built.keys()];

      const rows: Row[] = offered.map((gripClip) => {
        const b = built.get(gripClip);
        return {
          gripClip,
          clipId: b?.clipId ?? null,
          keyframes: b?.keyframes ?? {},
          done: b?.done ?? false,
          lengthSeconds: b?.seconds ?? 0,
          linked: b?.linked ?? false,
          role: gripRoleOf(gripClip),
        };
      });

      return {
        set, rows, gripClass, partGrips, parts,
        variantGone: !!variant && !partGrips.some((g) => g.id === variant),
        allClips: set?.allClips === true,
        curated: gripClass ? new Set(gripClips(gripClass)) : new Set<string>(),
        guess: gripClassOf(entry?.reload?.[0]?.archetype, String(p.scripts.items[fullType]?.raw.SwingAnim?.[0] ?? '')),
      };
    }, [fullType, variant, adding]),
  );
  useEffect(() => { if (data.variantGone) setVariant(null); }, [data.variantGone]);

  const choose = (v: string | null, add: string | null = null) => { setVariant(v); setAdding(add); onSelectClip(null); };
  const addingLabel = adding ? data.parts.find((x) => x.part === adding)?.label ?? adding : null;
  const chip = (on: boolean): React.CSSProperties => ({
    all: 'unset', cursor: 'pointer', padding: '4px 9px', borderRadius: 6, fontSize: 12,
    background: on ? 'var(--accent-fill)' : 'var(--inset)', boxShadow: on ? 'inset 0 0 0 1px var(--accent)' : 'none',
  });
  const variants = data.partGrips.length || data.parts.length ? (
    <>
      <div className="seclabel" style={{ marginTop: 4 }}>
        Grip attachment
        <Info what="A grip for one part" effect="It plays only while that part is on the gun." />
      </div>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
        <button style={chip(!variant && !adding)} aria-pressed={!variant && !adding} title="Plays when no part grip applies" onClick={() => choose(null)}>None</button>
        {data.partGrips.map((g) => (
          <button key={g.id} style={chip(variant === g.id)} aria-pressed={variant === g.id} title={`Plays with the ${g.label} on`} onClick={() => choose(g.id)}>With {g.label}</button>
        ))}
        {adding ? <button style={chip(true)} aria-pressed title="Not built yet" onClick={() => undefined}>With {addingLabel}</button> : null}
        {data.parts.length ? (
          <select value="" aria-label="Add a grip for a part" title="Add a grip for a part" style={{ fontSize: 12, padding: '3px 6px' }}
            onChange={(e) => { if (e.target.value) choose(null, e.target.value); }}>
            <option value="">Add a part grip</option>
            {[...new Set(data.parts.map((x) => x.partType))].map((t) => (
              <optgroup key={t} label={t}>
                {data.parts.filter((x) => x.partType === t).map((x) => <option key={x.part} value={x.part}>{x.label}</option>)}
              </optgroup>
            ))}
          </select>
        ) : null}
      </div>
    </>
  ) : null;

  const progress = useMemo(
    () => gripProgress(data.rows.map((r) => ({ ...r, clipId: r.clipId ?? r.gripClip }))),
    [data.rows],
  );

  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [role, setRole] = useState<GripRole>('idle');
  const [search, setSearch] = useState('');
  const [reviewing, setReviewing] = useState(false);

  const selected = data.rows.find((r) => r.clipId && r.clipId === selectedClipId) ?? null;
  useEffect(() => { if (selected) setRole(selected.role); }, [selected?.role]);

  const roles = useMemo(() => gripRoles(data.rows.map((r) => r.gripClip)), [data.rows]);
  useEffect(() => { if (roles.length && !roles.includes(role)) setRole(roles[0]); }, [roles, role]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.rows.filter((r) => r.role === role
      && (!q || r.gripClip.toLowerCase().includes(q) || gripClipLabel(r.gripClip).toLowerCase().includes(q)));
  }, [data.rows, role, search]);

  const targets = useMemo(
    () => (ticked.size ? data.rows.filter((r) => ticked.has(r.gripClip)) : selected ? [selected] : []),
    [ticked, data.rows, selected],
  );

  const ensure = useCallback(async (gripClips_: string[]): Promise<Map<string, string>> => {
    const have = new Map<string, string>();
    for (const g of gripClips_) {
      const row = data.rows.find((r) => r.gripClip === g);
      if (row?.clipId) have.set(g, row.clipId);
    }
    const need = gripClips_.filter((g) => !have.has(g));
    if (!need.length || !install) return have;

    const made = await materialiseGripClips(store.get(), fullType, need, stockClipReader(install), variant);
    if (made.patch) dispatch(made.patch);
    if (made.skipped.length) setSkipped(made.skipped);
    return made.clipIds;
  }, [data.rows, install, store, dispatch, fullType, variant]);

  const open = useCallback((gripClip: string) => {
    const row = data.rows.find((r) => r.gripClip === gripClip);
    if (row?.clipId) { onSelectClip(row.clipId); return; }
    void (async () => {
      try {
        const ids = await ensure([gripClip]);
        const id = ids.get(gripClip);
        if (id) onSelectClip(id);
        else say(`Couldn't read "${gripClipLabel(gripClip)}". Check your game folder is connected.`);
      } catch (e) {
        say(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [data.rows, ensure, onSelectClip, say]);

  const pick = (gripClip: string, ev: React.MouseEvent) => {
    if (ev.ctrlKey || ev.metaKey) {
      setTicked((prev) => {
        const next = new Set(prev);
        if (next.has(gripClip)) next.delete(gripClip); else next.add(gripClip);
        return next;
      });
      setAnchor(gripClip);
      return;
    }
    if (ev.shiftKey && anchor) {
      const names = shown.map((r) => r.gripClip);
      let a = names.indexOf(anchor);
      let b = names.indexOf(gripClip);
      if (a >= 0 && b >= 0) {
        if (a > b) [a, b] = [b, a];
        setTicked((prev) => new Set([...prev, ...names.slice(a, b + 1)]));
        return;
      }
    }
    setTicked(new Set());
    setAnchor(gripClip);
    open(gripClip);
  };

  const setDone = (rows: Row[], done: boolean, label: string) => {
    void (async () => {
      const ids = await ensure(rows.map((r) => r.gripClip));
      const ops: Patch['ops'] = [];
      for (const r of rows) {
        const id = r.clipId ?? ids.get(r.gripClip);
        if (id) ops.push({ op: 'set', path: ['anims', 'clips', id, 'done'], value: done });
      }
      if (ops.length) dispatch({ label, ops });
    })();
  };

  const build = (pick_: GripClass) => void (async () => {
    if (!install) return;
    setBuilding(true); setError(null); setSkipped([]);
    try {
      const built = await buildGripSet(store.get(), fullType, pick_, stockClipReader(install), adding ?? undefined);
      dispatch(built.patch);
      setSkipped(built.skipped);
      if (adding) { setVariant(built.gripId); setAdding(null); }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBuilding(false);
    }
  })();

  const setAll = (on: boolean) => {
    if (!data.set) return;
    dispatch({
      label: on ? 'Show every held pose' : 'Show the starting poses',
      ops: [{ op: 'set', path: ['anims', 'gripSets', data.set.id, 'allClips'], value: on }],
    });
  };

  if (!data.set) {
    const pick_ = cls ?? data.guess;
    return (
      <>
        {variants}
        <div className="seclabel" style={{ marginTop: 4 }}>
          Grip type
          <Info what="How the gun sits in the hands" effect="Sets the poses for standing, aiming, firing and walking." />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {GRIP_CLASSES.map((c) => {
            const on = c === pick_;
            return (
              <button
                key={c}
                onClick={() => setCls(c)}
                style={{
                  all: 'unset', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 9,
                  height: 32, padding: '0 10px', borderRadius: 6, fontSize: 13,
                  background: on ? 'var(--accent-fill)' : 'var(--inset)',
                  borderLeft: `3px solid ${on ? 'var(--accent)' : 'transparent'}`,
                }}
              >
                <span style={{ flex: 1 }}>{GRIP_CLASS_LABEL[c]}</span>
                {c === data.guess ? (
                  <span title="Guessed from its reload" style={{ fontSize: 10.5, color: 'var(--muted)' }}>suggested</span>
                ) : null}
              </button>
            );
          })}
        </div>

        <button
          className="ibtn"
          style={{ fontSize: 12.5, padding: '7px 12px', alignSelf: 'flex-start' }}
          disabled={building || !install || !pick_}
          title="Build this grip"
          onClick={() => pick_ && build(pick_)}
        >{building ? <><span className="spinner" />Building</> : <><Icon name="hammer" />Build</>}</button>

        {!install ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--warn)' }}>
            <Icon name="alert" />
            <span style={{ flex: 1 }}>Game folder not connected</span>
            {onConnectInstall ? (
              <button className="secondary ibtn" style={{ fontSize: 12, padding: '4px 10px' }}
                title="Connect your game folder" onClick={() => void onConnectInstall()}><Icon name="folder" />Connect</button>
            ) : null}
          </div>
        ) : null}
        {error ? <div style={{ fontSize: 12.5, color: 'var(--danger-soft)', lineHeight: 1.6 }}>{error}</div> : null}
      </>
    );
  }

  return (
    <>
      {variants}
      <SurvivorLinkCard fullType={fullType} install={install ?? null} task="grip" variant={variant} />
      <div style={{
        background: 'var(--inset)', borderRadius: 7,
        padding: '9px 11px', display: 'flex', flexDirection: 'column', gap: 7,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
          <span title="Done" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
            <Icon name="check" size={12} style={{ color: 'var(--accent)' }} />
            {progress.done} / {progress.total}
          </span>
          <span title="Changed from the game's pose" style={{ color: 'var(--muted)', fontSize: 11.5, flex: 1 }}>{progress.edited} changed</span>
          {lock.locked ? null : (
            <button className="secondary ibtn" style={{ fontSize: 11.5, padding: '3px 9px' }} disabled={progress.done >= progress.total}
              title="Mark every pose done" onClick={() => setDone(data.rows.filter((r) => !r.done), true, 'Mark every pose done')}>
              <Icon name="check" size={12} />Mark all done
            </button>
          )}
          <IconBtn icon="list" title="Review all poses" size={24} iconSize={13} onClick={() => setReviewing(true)} />
        </div>
        {lock.locked ? <LinkLock what="Done" onTakeBack={lock.takeBack} /> : null}
        <div style={{ height: 5, borderRadius: 3, background: 'var(--line)', overflow: 'hidden' }}>
          <div style={{
            width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%`,
            height: '100%', background: 'var(--accent)', transition: 'width 200ms ease',
          }} />
        </div>
      </div>

      {skipped.length ? (
        <div title={skipped.map((s) => s.clip).join(', ')}
          style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--warn)' }}>
          <Icon name="alert" size={13} />
          Skipped {skipped.length} that couldn't be read
        </div>
      ) : null}

      {data.gripClass ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={data.allClips}
              onChange={(e) => setAll(e.target.checked)}
              style={{ margin: 0, cursor: 'pointer' }}
            />
            Every pose
            <span style={{ color: 'var(--muted)', fontSize: 11 }}>
              {gripCatalogue(data.gripClass, { all: true }).length}
            </span>
          </label>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search"
            aria-label="Search poses"
            title="Search poses"
            style={{ flex: 1, minWidth: 110, fontSize: 12, padding: '4px 8px' }}
          />
        </div>
      ) : null}

      <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap', alignItems: 'center' }}>
        {roles.map((r) => {
          const rows = data.rows.filter((x) => x.role === r);
          const left = rows.filter((x) => !x.done).length;
          const on = r === role;
          return (
            <button
              key={r}
              onClick={() => setRole(r)}
              title={left ? `${left} left` : 'All done'}
              style={{
                all: 'unset', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 5,
                padding: '5px 9px', borderRadius: 6, fontSize: 12,
                background: on ? 'var(--accent-fill)' : 'var(--inset)',
                border: `1px solid ${on ? 'var(--accent)' : 'transparent'}`,
                color: on ? 'var(--text)' : 'var(--muted)',
              }}
            >
              {GRIP_ROLE_LABEL[r]}
              {left ? (
                <span style={{ fontSize: 10.5, color: 'var(--muted)' }}>{left}</span>
              ) : (
                <Icon name="check" size={11} style={{ color: 'var(--accent)' }} />
              )}
            </button>
          );
        })}
      </div>

      <div style={{
        display: 'flex', gap: 4, flexWrap: 'wrap', maxHeight: 190, minHeight: 64, flexShrink: 0,
        overflowY: 'auto', paddingRight: 2, alignContent: 'flex-start',
      }}>
        {shown.map((r) => {
          const on = r.clipId != null && r.clipId === selectedClipId;
          const tick = ticked.has(r.gripClip);
          const touched = r.linked || editedBones(r.keyframes).length > 0;
          return (
            <button
              key={r.gripClip}
              onClick={(e) => pick(r.gripClip, e)}
              title={`${r.gripClip}${r.lengthSeconds ? ` - ${r.lengthSeconds.toFixed(2)}s` : ''}${r.done ? ', done' : ''}\nClick to open. Ctrl-click to tick, Shift-click for a range.`}
              style={{
                all: 'unset', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6,
                padding: '5px 10px', borderRadius: 6, fontSize: 12.5,
                background: on ? 'var(--accent-fill)' : tick ? 'var(--prop-fill, var(--inset))' : 'var(--inset)',
                border: `1px solid ${on ? 'var(--accent)' : tick ? 'var(--prop)' : 'var(--line)'}`,
                opacity: r.clipId || touched ? 1 : 0.82,
              }}
            >
              {r.done ? (
                <Icon name="check" size={10} strokeWidth={2.6} style={{ color: 'var(--accent)' }} />
              ) : (
                <span style={{
                  width: 6, height: 6, borderRadius: 3,
                  background: touched ? 'var(--accent)' : 'var(--line)',
                }} />
              )}
              {gripClipLabel(r.gripClip)}
            </button>
          );
        })}
        {!shown.length ? <Muted>No matches</Muted> : null}
      </div>

      <div style={{
        background: 'var(--inset)', borderRadius: 7,
        padding: '10px 11px', display: 'flex', flexDirection: 'column', gap: 9,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span style={{ flex: 1, minWidth: 90, fontSize: 12.5, fontWeight: 600 }}>
            {selected ? gripClipLabel(selected.gripClip) : 'No pose open'}
          </span>
          {ticked.size ? (
            <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>{ticked.size} ticked</span>
          ) : null}
        </div>

        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className="iconbtn" title="Tick all shown" aria-label="Tick all shown"
            onClick={() => { setTicked(new Set(shown.map((r) => r.gripClip))); say(`Ticked ${shown.length} poses.`); }}>
            <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m3 17 2 2 4-4" /><path d="m3 7 2 2 4-4" /><path d="M13 6h8" /><path d="M13 12h8" /><path d="M13 18h8" />
            </svg>
          </button>
          <IconBtn icon="x" title="Clear ticks" disabled={!ticked.size} onClick={() => setTicked(new Set())} />
          <span style={{ flex: 1 }} />
          {lock.locked ? null : (() => {
            const reopen = targets.length > 0 && targets.every((r) => r.done);
            const what = targets.length === 1 ? 'this pose' : `${targets.length} poses`;
            return (
              <button className="secondary ibtn" style={linkBtn}
                disabled={!targets.length}
                title={reopen ? `Reopen ${what}` : `Mark ${what} done`}
                onClick={() => setDone(targets, !reopen, reopen ? 'Reopen poses' : 'Mark poses done')}
              ><Icon name={reopen ? 'undo' : 'check'} />{reopen ? 'Reopen' : 'Mark done'}</button>
            );
          })()}
        </div>

        {status ? (
          <div style={{ fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.5 }}>{status}</div>
        ) : null}
      </div>

      {reviewing ? (
        <GripReview
          rows={data.rows}
          selectedClipId={selectedClipId}
          curated={data.curated}
          onPick={(r) => { setRole(r.role); open(r.gripClip); setReviewing(false); }}
          onDone={setDone}
          locked={lock.locked}
          onClose={() => setReviewing(false)}
        />
      ) : null}
    </>
  );
}

function GripReview({ rows, selectedClipId, curated, onPick, onDone, onClose, locked = false }: {
  rows: Row[];
  locked?: boolean;
  selectedClipId: string | null;
  curated: Set<string>;
  onPick: (r: Row) => void;
  onDone: (rows: Row[], done: boolean, label: string) => void;
  onClose: () => void;
}) {
  const groups = useMemo(() => {
    const by = new Map<GripRole, Row[]>();
    for (const r of rows) {
      const list = by.get(r.role) ?? [];
      list.push(r);
      by.set(r.role, list);
    }
    return [...by.entries()];
  }, [rows]);
  const done = rows.filter((r) => r.done).length;

  return (
    <Dialog onClose={onClose} label="Grip clips" style={{
        width: 560, maxWidth: 'calc(100vw - 40px)', maxHeight: 'calc(100vh - 60px)',
        display: 'flex', flexDirection: 'column', textAlign: 'left', padding: 22,
      }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 14 }}>
        <span style={{ fontSize: 17, fontWeight: 700, flex: 1 }}>Grip poses</span>
        <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>{done} of {rows.length} done</span>
      </div>

      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {groups.map(([r, list]) => {
          const allDone = list.every((x) => x.done);
          return (
            <div key={r}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                <span className="seclabel" style={{ margin: 0, flex: 1 }}>{GRIP_ROLE_LABEL[r]}</span>
                <IconBtn
                  icon={allDone ? 'undo' : 'check'}
                  title={allDone ? `Reopen ${GRIP_ROLE_LABEL[r]}` : `Mark all ${GRIP_ROLE_LABEL[r]} done`}
                  size={22} iconSize={12}
                  disabled={locked}
                  onClick={() => onDone(list, !allDone, allDone ? 'Reopen a group' : 'Mark a group done')}
                />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {list.map((x) => {
                  const on = x.clipId != null && x.clipId === selectedClipId;
                  const touched = x.linked || editedBones(x.keyframes).length > 0;
                  return (
                    <div
                      key={x.gripClip}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 9, padding: '5px 8px',
                        borderRadius: 6, fontSize: 12.5,
                        background: on ? 'var(--accent-fill)' : 'transparent',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={x.done}
                        disabled={locked}
                        aria-label={`${gripClipLabel(x.gripClip)} done`}
                        title={locked ? "Mark this in Survivor Studio while it's open there" : 'Done'}
                        onChange={(e) => onDone([x], e.target.checked, e.target.checked ? 'Mark a pose done' : 'Reopen a pose')}
                        style={{ margin: 0, cursor: 'pointer' }}
                      />
                      <button
                        style={{ all: 'unset', cursor: 'pointer', flex: 1, minWidth: 0 }}
                        onClick={() => onPick(x)}
                      >{gripClipLabel(x.gripClip)}</button>
                      {curated.has(x.gripClip) ? (
                        <span title="Worth doing first"
                          style={{ fontSize: 11, color: 'var(--muted)' }}>first</span>
                      ) : null}
                      <span
                        title={touched ? "Changed from the game's pose" : "The game's pose"}
                        style={{
                          width: 6, height: 6, borderRadius: 3, flexShrink: 0,
                          background: touched ? 'var(--accent)' : 'var(--line)',
                        }}
                      />
                      <span style={{ fontSize: 11, color: 'var(--muted)', width: 34, textAlign: 'right' }}>
                        {x.lengthSeconds ? `${x.lengthSeconds.toFixed(2)}s` : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
        <button onClick={onClose}>Done</button>
      </div>
    </Dialog>
  );
}
