import { useEffect, useRef, useState } from 'react';
import { LINK_STATE_ICON, linkStateText, type LinkState } from '@core/link/contract';
import { jobState, useLinkJobs, type JobStatus } from '../platform/survivor-link';
import { useProjectApi } from '../state/project-context';
import { Icon } from './icons';

const TONE: Record<LinkState, { color: string; border: string }> = {
  out: { color: 'var(--accent-text)', border: 'var(--accent)' },
  unsent: { color: 'var(--warn)', border: '#7a682088' },
  sent: { color: 'var(--muted)', border: 'var(--line)' },
  applied: { color: 'var(--ok-text)', border: '#2e7d3288' },
  attention: { color: 'var(--danger-soft)', border: '#7a2a2a88' },
};

export function LinkStateIcon({ state, size = 12 }: { state: LinkState; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
      <path d={LINK_STATE_ICON[state]} />
    </svg>
  );
}

export function LinkStateBadge({ state, reason }: { state: LinkState; reason?: string }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'flex-start', gap: 5, fontSize: 11.5, lineHeight: 1.45, color: TONE[state].color }}>
      <span style={{ display: 'inline-flex', paddingTop: 2 }}><LinkStateIcon state={state} /></span>
      <span>{linkStateText(state, reason)}</span>
    </span>
  );
}

export function LinkLock({ onTakeBack, what }: { onTakeBack: () => void; what?: string }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap', fontSize: 12, lineHeight: 1.5,
      padding: '6px 9px', borderRadius: 7, border: '1px dashed var(--accent)', background: 'var(--inset)', color: 'var(--muted)',
    }}>
      <Icon name="lock" size={12} />
      <span style={{ flex: 1, minWidth: 140 }}>{what ? `${what}: being` : 'Being'} edited in Survivor Studio</span>
      <button className="secondary" style={{ fontSize: 11.5, padding: '2px 9px' }} onClick={onTakeBack} aria-label="Take back"
        title="Edit it here again. If Survivor Studio sends it back later, you'll be asked first.">Take back</button>
    </div>
  );
}

export function LinkJobsPill({ onOpenGun }: { onOpenGun: (fullType: string) => void }) {
  const s = useLinkJobs();
  const { store } = useProjectApi();
  const projectId = store.get().id;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', off); window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('mousedown', off); window.removeEventListener('keydown', esc); };
  }, [open]);

  const jobs = [...s.jobs.values()].filter((j) => j.projectId === projectId && (j.out || jobState(j).state === 'attention'));
  const inbox = s.inbox;
  if (!jobs.length && !inbox.length) return null;
  const attention = inbox.length > 0 || jobs.some((j) => jobState(j).state === 'attention');
  const head: LinkState = attention ? 'attention' : 'out';
  const count = jobs.length + inbox.length;
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className="secondary" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, padding: '4px 10px', borderRadius: 999, color: TONE[head].color, borderColor: TONE[head].border }}>
        <LinkStateIcon state={head} />
        {attention ? `${count} Survivor job${count === 1 ? '' : 's'} to check` : `${count} in Survivor Studio`}
      </button>
      {open ? (
        <div role="dialog" aria-label="Jobs in Survivor Studio" style={{
          position: 'absolute', right: 0, top: 'calc(100% + 6px)', zIndex: 60, width: 340, maxHeight: '60vh', overflow: 'auto',
          background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 9, padding: 8, boxShadow: '0 10px 30px #0008',
          display: 'flex', flexDirection: 'column', gap: 6,
        }}>
          {inbox.map((i) => (
            <div key={`in-${i.jobId}`} style={rowStyle}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>{i.title}</span>
              <LinkStateBadge state="attention" reason="sent while Gunworks was closed" />
              <div style={{ display: 'flex', gap: 6 }}>
                <button className="ibtn" style={smallBtn} onClick={() => void s.bringIn(i.jobId)}>Bring in</button>
                <button className="secondary" style={smallBtn} onClick={() => s.dismissInbox(i.jobId)}>Set aside</button>
              </div>
            </div>
          ))}
          {jobs.map((j) => <JobRow key={j.jobId} job={j} onOpenGun={() => { setOpen(false); onOpenGun(j.fullType); }} />)}
        </div>
      ) : null}
    </div>
  );
}

const rowStyle = { display: 'flex', flexDirection: 'column', gap: 5, padding: '7px 8px', borderRadius: 7, background: 'var(--inset)' } as const;
const smallBtn = { fontSize: 11.5, padding: '3px 10px' } as const;

function JobRow({ job, onOpenGun }: { job: JobStatus; onOpenGun: () => void }) {
  const s = useLinkJobs();
  const st = jobState(job);
  return (
    <div style={rowStyle}>
      <span style={{ fontSize: 12.5, fontWeight: 600 }}>{job.title}</span>
      <LinkStateBadge state={st.state} reason={st.reason} />
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button className="secondary" style={smallBtn} onClick={onOpenGun}>Show gun</button>
        {job.held ? <button className="ibtn" style={smallBtn} onClick={() => void s.applyAnyway(job.jobId)}>Apply anyway</button> : null}
        {job.out ? <button className="secondary" style={smallBtn} onClick={() => s.takeBack(job.jobId)}>Take back</button> : null}
        {!job.out && !job.held ? <button className="secondary" style={smallBtn} onClick={() => s.forget(job.jobId)}>Dismiss</button> : null}
      </div>
    </div>
  );
}
