import { useEffect, useId, useRef, useState } from 'react';
import { useProjectApi } from '../state/project-context';
import { useFindings } from './Problems';
import { pickExportTarget, type ExportTarget } from '../platform/sinks';
import { ExportBlocked, assetReader, baseClipReader, previewExport, writeExport, type ExportPreview } from '../platform/export';
import { bytesMap, ensureAllAssets } from '../platform/asset-store';
import { gripCandidates } from '../platform/grip-nodes';
import { gripSources } from '../platform/install';
import type { GripCandidate } from '@core/anim/wireset';
import type { OwnershipManifest } from '@core/model/persist';
import type { Finding } from '@core/validate/findings';
import { OWNED_FILE, emptyManifest, parseManifest } from '@core/model/persist';
import { targetSink, type TargetMod } from '../platform/project-target';
import type { PlanOptions } from '@core/emit/plan';
import { setPath } from '@core/model/patch';
import type { WeaponPackProject } from '@core/model/project';
import type { OutputSink } from '@core/io/sink';
import { Info } from './Info';
import { Icon, IconBtn } from './icons';
import { Dialog } from './Dialog';
import { ProblemRow } from './Problems';

type Phase =
  | { kind: 'choosing' }
  | { kind: 'previewing'; target: ExportTarget }
  | { kind: 'preview'; target: ExportTarget; preview: ExportPreview }
  | { kind: 'writing'; target: ExportTarget }
  | { kind: 'done'; target: ExportTarget; written: number; skipped: number; removed: string[]; orphans: string[]; archive?: Blob }
  | { kind: 'error'; message: string };

async function exportOptions(
  project: WeaponPackProject,
  install: FileSystemDirectoryHandle | null,
  modsRoot: FileSystemDirectoryHandle | null,
): Promise<PlanOptions> {
  let nodes: GripCandidate[] | null = null;
  const needsGrips = Object.values(project.anims.gripSets).some((g) => g.clipIds.length);
  if (needsGrips) nodes = await gripCandidates(await gripSources(install, modsRoot));

  return {
    assets: assetReader(project, bytesMap()),
    baseClips: baseClipReader(project, bytesMap()),
    gripNodes: nodes ? () => nodes! : undefined,
  };
}

export function ExportModal({ manifest, onManifest, onClose, onGo, onChooseProjectMod, install, modsRoot, packFolder, targetMod, onExported }: {
  manifest?: OwnershipManifest;
  onManifest?: (m: OwnershipManifest) => void;
  onClose: () => void;
  install?: FileSystemDirectoryHandle | null;
  modsRoot?: FileSystemDirectoryHandle | null;
  packFolder?: OutputSink | null;
  targetMod?: TargetMod | null;
  onExported?: (label: string) => void;
  onGo?: (f: Finding) => void;
  onChooseProjectMod?: () => Promise<boolean>;
}) {
  const { store, dispatch } = useProjectApi();
  const [phase, setPhase] = useState<Phase>({ kind: 'choosing' });
  const writing = phase.kind === 'writing';
  const project = store.get();
  const owned = manifest ?? emptyManifest(project.id);
  const zipName = `${project.meta.modId || 'mod'}.zip`;

  const findings = useFindings();
  const blockers = findings.filter((f) => f.severity === 'blocker');
  const warnings = findings.filter((f) => f.severity === 'warning');
  const gated = blockers.length > 0;
  const [openedGated] = useState(gated);
  const [running, setRunning] = useState(false);

  const started = useRef(false);
  const planned = useRef<PlanOptions | null>(null);
  const targetManifest = useRef<OwnershipManifest>(owned);
  const intoTarget = useRef<OutputSink | null>(null);
  const start = () => {
    if (started.current) return;
    started.current = true;
    setRunning(true);
    retry.current = () => { started.current = false; start(); };
    void (async () => {
      try {
        let target: ExportTarget | null;
        if (targetMod) { intoTarget.current = await targetSink(targetMod); target = { kind: 'folder', sink: intoTarget.current }; }
        else target = packFolder ? { kind: 'folder', sink: packFolder } : await pickExportTarget();
        if (!target) { onClose(); return; }
        await preview(target);
      } catch (e) {
        setPhase({ kind: 'error', message: msg(e) });
      }
    })();
  };
  const retry = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!gated) start();
  }, []);

  const manifestFor = async (target: ExportTarget): Promise<OwnershipManifest> => {
    if (target.kind === 'zip' || (packFolder && target.sink === packFolder)) return owned;
    const bytes = await target.sink.readFile(OWNED_FILE).catch(() => null);
    return bytes ? parseManifest(new TextDecoder().decode(bytes), project.id) : emptyManifest(project.id);
  };

  const preview = async (target: ExportTarget) => {
    retry.current = () => void preview(target).catch((e) => setPhase({ kind: 'error', message: msg(e) }));
    setPhase({ kind: 'previewing', target });
    targetManifest.current = await manifestFor(target);
    await ensureAllAssets(project);
    const opts = planned.current ?? await exportOptions(project, install ?? null, modsRoot ?? null);
    planned.current = opts;
    setPhase({ kind: 'preview', target, preview: await previewExport(project, target.sink, targetManifest.current, opts) });
  };

  const changeTarget = async () => {
    try {
      const target = await pickExportTarget();
      if (target) await preview(target);
    } catch (e) {
      setPhase({ kind: 'error', message: msg(e) });
    }
  };

  const awaitingMod = useRef(false);
  const setProjectMod = async () => {
    awaitingMod.current = true;
    if (!(await onChooseProjectMod!())) awaitingMod.current = false;
  };
  useEffect(() => {
    if (!awaitingMod.current || !targetMod) return;
    awaitingMod.current = false;
    void (async () => {
      try {
        intoTarget.current = await targetSink(targetMod);
        await preview({ kind: 'folder', sink: intoTarget.current });
      } catch (e) { setPhase({ kind: 'error', message: msg(e) }); }
    })();
  }, [targetMod]);

  const doWrite = async (target: ExportTarget) => {
    retry.current = () => void doWrite(target);
    setPhase({ kind: 'writing', target });
    const opts = planned.current ?? await exportOptions(project, install ?? null, modsRoot ?? null);
    try {
      await ensureAllAssets(project);
      const r = await writeExport(project, target.sink, targetManifest.current, opts);
      if (target.kind === 'zip' || (packFolder && target.sink === packFolder)) onManifest?.(r.manifest);
      if (project.takeover?.pending && target.kind !== 'zip') {
        dispatch(setPath('Take over the mod', ['takeover', 'pending'], false));
      }
      if (r.archive) download(r.archive, zipName);
      onExported?.(target.kind === 'zip' ? 'a zip download' : target.sink.label);
      setPhase({ kind: 'done', target, written: r.written, skipped: r.skipped, removed: r.removed, orphans: r.orphans, archive: r.archive });
    } catch (e) {
      if (e instanceof ExportBlocked) {
        setPhase({
          kind: 'preview', target,
          preview: await previewExport(project, target.sink, targetManifest.current, opts),
        });
        return;
      }
      setPhase({ kind: 'error', message: msg(e) });
    }
  };

  return (
    <Dialog onClose={writing ? null : onClose} label="Export mod" style={{ width: 640, maxWidth: 'calc(100vw - 40px)', maxHeight: 'calc(100vh - 40px)', overflow: 'auto', textAlign: 'left', padding: 24 }}>
      {!openedGated || gated || running ? null : (
        <Cleared onContinue={() => start()} onClose={onClose} />
      )}
      {gated ? (
        <Gate blockers={blockers} onClose={onClose} onGo={onGo} onCheck={() => { if (!gated) start(); }} />
      ) : (phase.kind === 'choosing' && running) || phase.kind === 'previewing' ? (
        <Busy label={phase.kind === 'choosing' ? 'Choose a folder' : 'Checking changes'} />
      ) : null}

      {phase.kind === 'writing' ? <Busy label="Writing the mod" /> : null}

      {!gated && phase.kind === 'preview' ? (
        <PreviewBody
          target={phase.target}
          zipName={zipName}
          preview={phase.preview}
          warnings={warnings}
          intoPack={!!packFolder && phase.target.sink === packFolder}
          intoTarget={!!intoTarget.current && phase.target.sink === intoTarget.current}
          onChangeTarget={() => void changeTarget()}
          projectMod={targetMod?.label ?? null}
          onSetProjectMod={onChooseProjectMod ? () => void setProjectMod() : undefined}
          onCheckAgain={() => void preview(phase.target)}
          onGo={onGo}
          onCancel={onClose}
          onWrite={() => void doWrite(phase.target)}
        />
      ) : null}

      {phase.kind === 'done' ? <DoneBody phase={phase} intoPack={!!packFolder && phase.target.sink === packFolder} onClose={onClose} /> : null}

      {phase.kind === 'error' ? (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <div style={{ flex: 1, fontSize: 17, fontWeight: 700, color: 'var(--danger-soft)' }}>Couldn't export</div>
            <IconBtn icon="x" title="Close" onClick={onClose} style={{ border: 0, background: 'transparent', color: 'var(--muted)' }} />
          </div>
          <div style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.6 }}>{phase.message}</div>
          <Row>
            <button className="secondary" onClick={onClose}>Close</button>
            {retry.current ? <button onClick={() => retry.current?.()}>Retry</button> : null}
          </Row>
        </>
      ) : null}
    </Dialog>
  );
}

function Gate({ blockers, onClose, onGo, onCheck }: {
  blockers: Finding[]; onClose: () => void; onGo?: (f: Finding) => void; onCheck: () => void;
}) {
  const [checked, setChecked] = useState(false);
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
        <span style={{ fontSize: 17, fontWeight: 700 }}>
          {blockers.length === 1 ? '1 issue to fix first' : `${blockers.length} issues to fix first`}
        </span>
      </div>
      <div style={{ fontSize: 12.5, color: 'var(--muted)', marginBottom: 12 }}>Nothing was written. The game won't warn you about these.</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 340, overflow: 'auto', marginBottom: 12 }}>
        {blockers.map((f) => <ProblemRow key={f.id} finding={f} onGo={onGo} />)}
      </div>
      {checked ? (
        <div role="status" style={{ fontSize: 12.5, color: 'var(--warn)', marginBottom: 12 }}>
          Still {blockers.length === 1 ? '1 issue' : `${blockers.length} issues`} to fix.
        </div>
      ) : null}
      <Row>
        <button className="secondary" onClick={onClose}>Close</button>
        <button onClick={() => { setChecked(true); onCheck(); }}>Check again</button>
      </Row>
    </>
  );
}

function Cleared({ onContinue, onClose }: { onContinue: () => void; onClose: () => void }) {
  return (
    <>
      <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 4 }}>Nothing left to fix</div>
      <div style={{ fontSize: 12.5, color: 'var(--muted)', marginBottom: 16 }}>Choose where to export.</div>
      <Row>
        <button className="secondary" onClick={onClose}>Close</button>
        <button onClick={onContinue}>Continue</button>
      </Row>
    </>
  );
}

function PreviewBody({ target, zipName, preview, warnings, intoPack, intoTarget, projectMod, onChangeTarget, onSetProjectMod, onCheckAgain, onGo, onWrite, onCancel }: {
  target: ExportTarget; zipName: string; preview: ExportPreview; warnings: Finding[]; intoPack: boolean; intoTarget: boolean;
  projectMod: string | null;
  onChangeTarget: () => void; onSetProjectMod?: () => void; onCheckAgain: () => void; onGo?: (f: Finding) => void; onWrite: () => void; onCancel: () => void;
}) {
  const [choosing, setChoosing] = useState(false);
  const { plan, notes, created, updated, unchanged } = preview;
  const blocked = plan.conflicts.length > 0;
  const takingOver = plan.claimed.length + plan.replaced.length + plan.toRemove.filter((r) => r.reason === 'superseded').length > 0;
  const deletes = plan.toRemove.length > 0;
  const [confirmed, setConfirmed] = useState(false);
  const mustConfirm = !blocked && (takingOver || deletes);

  return (
    <>
      <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 3 }}>
        {blocked ? 'Some files would be overwritten' : 'Ready to export'}
      </div>
      <div className="modrow" style={{ marginBottom: 14, alignItems: 'center' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
            {target.kind === 'zip' ? 'Downloads as a zip' : intoTarget ? "Exports to the project's mod" : intoPack ? "Exports to the project's folder" : 'Exports here this time only'}
          </div>
          <div style={{ fontSize: 12.5, wordBreak: 'break-all' }}>
            {target.kind === 'zip' ? (target.reason ?? zipName) : target.sink.label}
          </div>
        </div>
        <button className="secondary ibtn" aria-expanded={choosing} style={{ fontSize: 12, padding: '5px 10px' }}
          onClick={() => setChoosing((v) => !v)}><Icon name="folder" size={13} />Change</button>
      </div>
      {choosing ? (
        <div role="group" aria-label="Where to export" style={{ display: 'grid', gridTemplateColumns: onSetProjectMod ? '1fr 1fr' : '1fr', gap: 8, margin: '-6px 0 14px' }}>
          <DestChoice title="This export only"
            text={projectMod ? `Pick a folder for this export. Later exports still go to ${projectMod}.` : "Pick a folder for this export. The project doesn't have a mod set yet."}
            onClick={() => { setChoosing(false); onChangeTarget(); }} />
          {onSetProjectMod ? (
            <DestChoice title="Make it the project's mod" text="Pick a mod folder. All future exports go there."
              onClick={() => { setChoosing(false); onSetProjectMod(); }} />
          ) : null}
        </div>
      ) : null}

      {blocked ? (
        <>
          <div
            style={{ fontSize: 13, lineHeight: 1.6, marginBottom: 10 }}
            title="These files weren't made by Gunworks, or were changed outside it. Nothing was written."
          >
            Move or rename these, then try again.
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 260, overflow: 'auto', marginBottom: 16 }}>
            {plan.conflicts.map((c) => (
              <div key={c.path} className="probrow">
                <span className="dot" style={{ background: 'var(--danger)' }} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontFamily: 'var(--mono)', fontSize: 11.5, wordBreak: 'break-all' }}>{c.path}</div>
                  <div className="sub">{c.reason}</div>
                </div>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
            <span className="pill pill-ok">{created} new</span>
            <span className="pill">{updated} updated</span>
            <span className="pill">{unchanged} unchanged</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 240, overflow: 'auto', marginBottom: 12 }}>
            {plan.toWrite.filter((w) => w.action !== 'unchanged').map((w) => (
              <div key={w.file.path} style={{
                display: 'flex', gap: 8, alignItems: 'center', padding: '3px 8px',
                background: 'var(--inset)', borderRadius: 5, fontSize: 11.5,
              }}>
                <span className={`pill ${w.action === 'create' ? 'pill-ok' : ''}`} style={{ fontSize: 9.5, padding: '0 6px' }}>
                  {w.action === 'create' ? 'new' : 'upd'}
                </span>
                <span style={{ flex: 1, minWidth: 0, fontFamily: 'var(--mono)', wordBreak: 'break-all' }}>{w.file.path}</span>
                <span style={{ color: 'var(--muted)', fontVariantNumeric: 'tabular-nums' }}>{fmtBytes(w.file.bytes.length)}</span>
              </div>
            ))}
          </div>
        </>
      )}

      {notes.length ? (
        <div style={{ marginBottom: 14 }}>
          {notes.map((n) => (
            <div key={n} style={{ display: 'flex', gap: 7, fontSize: 12, color: 'var(--warn)', padding: '2px 0' }}>
              <span className="stationdot warn" style={{ marginTop: 6 }} />{n}
            </div>
          ))}
        </div>
      ) : null}

      {mustConfirm ? (
        <TakeoverReview plan={plan} takingOver={takingOver} confirmed={confirmed} onConfirm={setConfirmed} />
      ) : null}

      {plan.orphans.length ? (
        <div
          style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 14 }}
          title={`Not used anymore, but you edited ${plan.orphans.length === 1 ? "it" : "them"} by hand, so ${plan.orphans.length === 1 ? "it's" : "they're"} kept.\n${plan.orphans.join('\n')}`}
        >
          {plan.orphans.length} hand-edited file{plan.orphans.length === 1 ? '' : 's'} kept
        </div>
      ) : null}

      {warnings.length && !blocked ? (
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 12.5, color: 'var(--muted)', marginBottom: 7 }} title="None of these stop the mod from working">
            {warnings.length === 1 ? '1 issue to check' : `${warnings.length} issues to check`}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 220, overflow: 'auto' }}>
            {warnings.map((w) => <ProblemRow key={w.id} finding={w} onGo={onGo} />)}
          </div>
        </div>
      ) : null}

      <Row>
        <button className="secondary" onClick={onCancel}>Cancel</button>
        {blocked ? <button onClick={onCheckAgain}>Check again</button> : warnings.length ? (
          <>
            <button className="secondary" disabled={mustConfirm && !confirmed} onClick={onWrite}>
              {takingOver ? 'Take over anyway' : 'Export anyway'}
            </button>
            <button onClick={onCancel}>Fix them first</button>
          </>
        ) : (
          <button disabled={mustConfirm && !confirmed} onClick={onWrite}>{takingOver ? 'Take over and export' : 'Export'}</button>
        )}
      </Row>
    </>
  );
}

function DestChoice({ title, text, onClick }: { title: string; text: string; onClick: () => void }) {
  const id = useId();
  return (
    <button onClick={onClick} aria-labelledby={`${id}t`} aria-describedby={`${id}d`} className="start-action" style={{ flexDirection: 'column', gap: 3 }}>
      <span id={`${id}t`} style={{ fontSize: 13, fontWeight: 700 }}>{title}</span>
      <span id={`${id}d`} style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.45 }}>{text}</span>
    </button>
  );
}

function TakeoverReview({ plan, takingOver, confirmed, onConfirm }: {
  plan: ExportPreview['plan']; takingOver: boolean; confirmed: boolean; onConfirm: (on: boolean) => void;
}) {
  const superseded = plan.toRemove.filter((r) => r.reason === 'superseded');
  const orphans = plan.toRemove.filter((r) => r.reason === 'orphan');
  const list = (paths: string[]) => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 120, overflow: 'auto', margin: '4px 0 8px' }}>
      {paths.map((p) => (
        <div key={p} style={{ fontFamily: 'var(--mono)', fontSize: 11, wordBreak: 'break-all', color: 'var(--muted)' }}>{p}</div>
      ))}
    </div>
  );
  return (
    <div style={{
      background: 'var(--inset)', borderRadius: 7,
      padding: '11px 13px', fontSize: 12.5, lineHeight: 1.6, marginBottom: 14,
    }}>
      {takingOver ? (
        <>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>Taking over this mod</div>
          {plan.claimed.length ? (
            <div style={{ color: 'var(--muted)' }} title="Gunworks takes these over as they are">
              {plan.claimed.length} file{plan.claimed.length === 1 ? '' : 's'} already match
            </div>
          ) : null}
          {plan.replaced.length ? (
            <>
              <div style={{ marginTop: 6 }}>Overwritten with the project's version</div>
              {list(plan.replaced)}
            </>
          ) : null}
          {superseded.length ? (
            <>
              <div title="What was in them is in the project now">Removed, now part of the project</div>
              {list(superseded.map((r) => r.path))}
            </>
          ) : null}
        </>
      ) : null}
      {orphans.length ? (
        <>
          <div title="Gunworks made these and nothing uses them anymore">Removed, no longer used</div>
          {list(orphans.map((r) => r.path))}
        </>
      ) : null}
      <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer', marginTop: 4 }}>
        <input type="checkbox" checked={confirmed} onChange={(e) => onConfirm(e.target.checked)} style={{ marginTop: 3 }} />
        <span>I have a backup of this mod</span>
      </label>
    </div>
  );
}

function DoneBody({ phase, intoPack, onClose }: {
  phase: { written: number; skipped: number; removed: string[]; target: ExportTarget; archive?: Blob }; intoPack: boolean; onClose: () => void;
}) {
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <Icon name="check" size={16} style={{ color: 'var(--ok-text)' }} />
        <span style={{ fontSize: 17, fontWeight: 700 }}>Mod exported</span>
        <Info
          what="Players also need the Gunworks framework"
          effect={`It's added to your mod.info as a required mod.${intoPack
            ? " Make your changes in the project. If you edit the exported files by hand, the next export won't update them."
            : ''}`}
        />
      </div>
      <div style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.6, marginBottom: 8 }}>
        {phase.written} file{phase.written === 1 ? '' : 's'} written
        {phase.skipped ? `, ${phase.skipped} already up to date` : ''}
        {phase.removed.length ? `, ${phase.removed.length} removed` : ''}
      </div>
      <code style={{ display: 'block', fontSize: 11.5, wordBreak: 'break-all', marginBottom: 16 }}>
        {phase.target.sink.label}
      </code>
      <Row><button onClick={onClose}>Done</button></Row>
    </>
  );
}

const Row = ({ children }: { children: React.ReactNode }) => (
  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>{children}</div>
);

function Busy({ label }: { label: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '18px 0' }}>
      <span className="spinner" />
      <span style={{ fontSize: 14 }}>{label}...</span>
    </div>
  );
}

const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} kB` : `${(n / 1048576).toFixed(1)} MB`);
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}
