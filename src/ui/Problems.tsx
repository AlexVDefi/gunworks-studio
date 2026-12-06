import { useCallback, useState } from 'react';
import { useProjectApi, useProjectSelector } from '../state/project-context';
import { validate } from '@core/validate/rules';
import { bySeverity, targetOf, type Finding, type Severity } from '@core/validate/findings';
import type { PackTabId } from '@core/validate/stations-shared';
import { canFix, fixFor } from '@core/validate/fixes';
import { useGameIcons } from '../state/game-icons';
import { useGameLoot } from '../state/game-loot';
import { Icon, IconBtn } from './icons';
import { Dialog } from './Dialog';

const DOT: Record<Severity, string> = { blocker: 'bad', warning: 'warn', info: 'doing' };
const TAB_NAME: Record<PackTabId, string> = {
  guns: 'Project', items: 'Rounds and magazines', parts: 'Parts library', recipes: 'Recipes', loot: 'Where it spawns',
};

export function useFindings(): Finding[] {
  const gameIcons = useGameIcons();
  const lootContainers = useGameLoot();
  return useProjectSelector([], useCallback((p) => bySeverity(validate(p, { gameIcons, lootContainers })), [gameIcons, lootContainers]));
}

export function ProblemsButton({ onOpen }: { onOpen: () => void }) {
  const findings = useFindings();
  const blockers = findings.filter((f) => f.severity === 'blocker').length;
  const warnings = findings.filter((f) => f.severity === 'warning').length;

  const title = findings.length ? 'Issues' : 'No issues';
  const label = blockers ? `${blockers} to fix` : warnings ? `${warnings} to check` : 'All clear';
  const color = blockers ? 'var(--danger-soft)' : warnings ? 'var(--warn)' : 'var(--ok-text)';

  return (
    <button
      className="secondary ibtn"
      style={{ fontSize: 12.5, padding: '4px 8px', color }}
      onClick={onOpen}
      title={title}
      aria-label={`${title}: ${label}`}
    >
      <Icon name={blockers || warnings ? 'alert' : 'check'} />
      {blockers || warnings ? <span style={{ fontVariantNumeric: 'tabular-nums' }}>{blockers || warnings}</span> : null}
    </button>
  );
}

export function ProblemsPanel({ onClose, onGo }: { onClose: () => void; onGo?: (f: Finding) => void }) {
  const findings = useFindings();

  return (
    <Dialog onClose={onClose} label="Problems" style={{ width: 660, maxWidth: 'calc(100vw - 40px)', maxHeight: 'calc(100vh - 40px)', overflow: 'auto', textAlign: 'left', padding: 24 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
        <span
          style={{ flex: 1, fontSize: 17, fontWeight: 700 }}
          title={findings.length ? "The game won't warn you about these" : 'Ready to export'}
        >
          {findings.length ? 'Issues' : 'No issues'}
        </span>
        <IconBtn icon="x" title="Close" onClick={onClose} style={{ border: 0, background: 'transparent', color: 'var(--muted)' }} />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {findings.map((f) => <ProblemRow key={f.id} finding={f} onGo={onGo} />)}
      </div>
    </Dialog>
  );
}

export function ProblemRow({ finding, onGo }: { finding: Finding; onGo?: (f: Finding) => void }) {
  const { store, dispatch } = useProjectApi();
  const repairable = canFix(finding);
  const repair = () => {
    const patch = fixFor(store.get(), finding);
    if (patch) dispatch(patch);
  };
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState(false);

  return (
    <div style={{ background: 'var(--inset)', borderRadius: 8, overflow: 'hidden' }}>
      <div style={{ display: 'flex', gap: 7, alignItems: 'center', padding: '7px 9px 7px 11px' }}>
        <button
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          title={finding.howToFix}
          style={{ all: 'unset', cursor: 'pointer', display: 'flex', gap: 9, alignItems: 'flex-start', flex: 1, minWidth: 0 }}
        >
          <span className={`stationdot ${DOT[finding.severity]}`} style={{ marginTop: 6 }} />
          <span style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 1.45 }}>{finding.title}</span>
        </button>
        {finding.where.gun ?? finding.where.item ? (
          <span className="pill" style={{ fontSize: 10 }}>{(finding.where.gun ?? finding.where.item)!.split('.').pop()}</span>
        ) : finding.where.tab ? (
          <span className="pill" style={{ fontSize: 10 }}>{TAB_NAME[finding.where.tab]}</span>
        ) : null}
        {onGo && targetOf(finding) ? (
          <IconBtn icon="arrowRight" title="Show me" onClick={() => onGo(finding)} size={24} iconSize={13} />
        ) : null}
        {finding.fix && repairable ? (
          <button style={{ fontSize: 11.5, padding: '3px 9px', flexShrink: 0 }} onClick={repair}>{finding.fix.label}</button>
        ) : null}
        <IconBtn icon={open ? 'up' : 'down'} title={open ? 'Hide details' : 'Details'} onClick={() => setOpen((v) => !v)}
          size={22} iconSize={13} style={{ border: 0, background: 'transparent', color: 'var(--muted)' }} />
      </div>

      {open ? (
        <div style={{ padding: '0 11px 10px 27px', fontSize: 11.5, lineHeight: 1.6, color: 'var(--muted)' }}>
          <div>{finding.why}</div>
          <div style={{ marginTop: 4 }}>{finding.howToFix}</div>
          {finding.detail ? (
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
              <IconBtn icon="list" title="Technical details" active={details} onClick={() => setDetails((v) => !v)}
                size={22} iconSize={12} />
            </div>
          ) : null}
          {details && finding.detail ? (
            <code style={{ display: 'block', marginTop: 6, fontSize: 11, wordBreak: 'break-all' }}>
              {finding.rule}: {finding.detail}
            </code>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
