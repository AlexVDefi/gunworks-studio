import { useState } from 'react';
import { useProjectApi } from '../state/project-context';
import { jobState, useSurvivorLink } from '../platform/survivor-link';
import type { LinkTask } from '@core/link/contract';
import { Info } from './Info';
import { Icon, IconBtn } from './icons';
import { LinkStateBadge } from './LinkStatus';

const DEV = !!(import.meta.env as { DEV?: boolean }).DEV;
const START_DEV = 'cd c:\\dev\\pz-icon-maker-physics\\web && npm run dev';
const START_DESKTOP = 'cd c:\\dev\\pz-icon-maker && npm run start:desktop';

const line = { fontSize: 11.5, lineHeight: 1.5 } as const;
const small = { fontSize: 11.5, padding: '3px 10px' } as const;

export function SurvivorLinkCard({ fullType, install, task = 'reload', variant = null }: { fullType: string; install: FileSystemDirectoryHandle | null; task?: LinkTask; variant?: string | null }) {
  const { store } = useProjectApi();
  return <SurvivorLinkView link={useSurvivorLink(fullType, store, install, task, variant)} task={task} />;
}

export type SurvivorLink = ReturnType<typeof useSurvivorLink>;

export function SurvivorLinkView({ link, task = 'reload' }: { link: SurvivorLink; task?: LinkTask }) {
  const [copied, setCopied] = useState(false);
  const [review, setReview] = useState(false);
  const unit = task === 'grip' ? 'pose' : 'step';
  const missing = link.availability === 'missing';
  const versionNote = link.availability === 'survivorOld' ? 'Survivor Studio is out of date. Update it, then check again.'
    : link.availability === 'survivorNew' ? 'Gunworks Studio is out of date. Update it.' : null;
  const start = link.route === 'desktop' ? START_DESKTOP : START_DEV;
  const status = link.status;
  const st = status ? jobState(status) : null;
  const getIt = missing && link.route === 'desktop';
  const label = link.busy ? 'Preparing' : getIt ? 'Get Survivor Studio' : link.showing ? 'Show in Survivor Studio' : 'Edit in Survivor Studio';

  return (
    <div style={{
      background: 'var(--inset)', border: `1px solid ${status?.out ? 'var(--accent)' : 'transparent'}`, borderRadius: 7,
      padding: '7px 8px 8px 10px', display: 'flex', flexDirection: 'column', gap: 6,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
        <Icon name="person" size={16} style={{ color: missing ? 'var(--muted)' : 'var(--text)' }} />
        <span style={{ fontSize: 12.5, fontWeight: 600 }}>Survivor Studio</span>
        <Info
          what={task === 'grip' ? 'Pose the grip in Survivor Studio with this gun in hand' : 'Pose and time the reload in Survivor Studio with this gun in hand'}
          effect={`When you send it back from Survivor Studio, the ${unit}s here update as one undo step. While it's out, change the pose, timing, events, open-action model, props and hand placement in Survivor Studio.`}
          field="media/anims_X/Bob/*.glb"
        />
        <div style={{ flex: 1 }} />
        {link.availability === 'checking' ? <span className="spinner" /> : null}
        {missing && DEV ? (
          <IconBtn
            icon={copied ? 'check' : 'copy'}
            title={`Copy the start command: ${start}`}
            onClick={() => { void navigator.clipboard?.writeText(start).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }}
          />
        ) : null}
        {missing || versionNote ? <IconBtn icon="refresh" title="Check again" onClick={() => void link.check()} /> : null}
        <button
          className="ibtn"
          aria-label={label}
          onClick={link.edit}
          disabled={link.busy || link.availability === 'checking'}
          title={getIt ? "Not installed. Opens its page in your browser."
            : missing ? `Survivor Studio didn't respond at ${link.url}. This opens it on the web.`
              : link.showing ? 'Bring Survivor Studio to the front' : `Open the ${task} in Survivor Studio with the gun in hand`}
          style={{ fontSize: 12, padding: '4px 10px 4px 9px' }}
        >
          {link.busy ? <span className="spinner" style={{ width: 11, height: 11 }} /> : <Icon name={getIt ? 'download' : link.showing ? 'eye' : 'pencil'} size={13} />}
          {label}
        </button>
      </div>

      <div role="status" style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        {missing ? (
          <div style={{ ...line, color: 'var(--warn)' }}>
            {link.route === 'desktop' ? "Survivor Studio hasn't been run on this PC yet." : `Survivor Studio didn't answer at ${link.url}. Edit opens it on the web.`}
          </div>
        ) : null}
        {versionNote ? <div style={{ ...line, color: 'var(--warn)' }}>{versionNote}</div> : null}
        {link.problem ? <div style={{ ...line, color: 'var(--danger-soft)' }}>{link.problem}</div> : null}

        {status && st ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <LinkStateBadge state={st.state} reason={st.reason} />
            {status.applied && st.state === 'applied' ? (
              <span style={{ ...line, color: 'var(--muted)' }}
                title={status.applied.skipped.length ? `Skipped: ${status.applied.skipped.join(', ')}` : undefined}>
                {status.applied.count} {unit}{status.applied.count === 1 ? '' : 's'}, {new Date(status.applied.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                {status.applied.skipped.length ? `, ${status.applied.skipped.length} skipped` : ''}
              </span>
            ) : null}
            <div style={{ flex: 1 }} />
            {link.canUndo ? <button className="secondary" style={small} onClick={link.undo} aria-label="Undo" title="Undo the work that came back">Undo</button> : null}
            {status.out && !status.held ? <button className="secondary" style={small} onClick={link.takeBack} aria-label="Take back" title="Edit it here again. If Survivor Studio sends more work later, you'll be asked first.">Take back</button> : null}
          </div>
        ) : null}

        {status?.held ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '7px 8px', borderRadius: 6, border: '1px solid #7a2a2a88', background: 'var(--panel)' }}>
            <span style={{ fontSize: 12, lineHeight: 1.5 }}>Survivor Studio sent work back, but you've changed things here since you sent it.</span>
            {review ? (
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 11.5, lineHeight: 1.6, color: 'var(--muted)' }}>
                {status.held.changes.map((c) => <li key={c}>{c}</li>)}
              </ul>
            ) : null}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button className="ibtn" style={small} onClick={link.applyAnyway} aria-label="Apply anyway" title="Replace your changes here. You can undo this in one step.">Apply anyway</button>
              <button className="secondary" style={small} onClick={() => setReview((v) => !v)} aria-expanded={review}>Review changes</button>
              <button className="secondary" style={small} onClick={() => { setReview(false); link.dismissHeld(); }} aria-label="Set aside" title="The work stays in Survivor Studio">Set aside</button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
