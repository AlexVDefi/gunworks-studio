import type { ScanProgress } from '../platform/install';

const STEPS: { key: string; label: string }[] = [
  { key: 'scripts', label: 'Scripts' },
  { key: 'anims', label: 'Animations' },
];

export function ScanOverlay({ progress, detail }: { progress: ScanProgress | null; detail?: string }) {
  const pct = progress ? Math.min(100, Math.round((progress.source / Math.max(1, progress.total)) * 100)) : 4;
  const stepIndex = STEPS.findIndex((s) => s.key === progress?.step);
  return (
    <div className="scan-overlay">
      <div className="scan-card">
        <div className="scan-title">Reading the game</div>
        <div className="scan-sub">{progress?.name ?? 'Looking for Project Zomboid'}</div>
        <div className="scan-bar"><div className="scan-bar-fill" style={{ width: `${pct}%` }} /></div>
        <div className="scan-steps">
          {STEPS.map((s, i) => (
            <div key={s.key} className={`scan-step${i === stepIndex ? ' active' : ''}${stepIndex > i ? ' done' : ''}`}>
              <span className="scan-step-dot" />{s.label}
            </div>
          ))}
        </div>
        {detail ? <div className="scan-detail">{detail}</div> : null}
      </div>
    </div>
  );
}
