import { planDrop, type DropPlan } from '@core/model/asset-routing';

const SLOT_LABEL = { mesh: 'Model', texture: 'Texture' } as const;

function IconMesh() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 2.6 21 7.4v9.2L12 21.4 3 16.6V7.4z" />
      <path d="M3 7.4 12 12l9-4.6M12 12v9.4" opacity=".5" />
    </svg>
  );
}
function IconTexture() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4.5" width="18" height="15" rx="2" />
      <path d="m3 15.5 4.8-4.3a2 2 0 0 1 2.7 0L21 20" opacity=".5" />
      <circle cx="15.6" cy="9.4" r="1.7" />
    </svg>
  );
}
function IconSkip() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <circle cx="12" cy="12" r="8.6" />
      <path d="m6.6 6.6 10.8 10.8" />
    </svg>
  );
}

const baseName = (n: string) => n.split(/[\\/]/).pop() || n;

export function DropOverlay({ active, names, stem }: { active: boolean; names: string[]; stem?: string }) {
  if (!active) return null;

  const plan: DropPlan | null = names.length ? planDrop(names, stem) : null;

  const rowFor = (i: number) => {
    if (!plan) return null;
    if (i === plan.mesh) return { icon: <IconMesh />, label: SLOT_LABEL.mesh, tone: 'take' as const };
    if (i === plan.texture) return { icon: <IconTexture />, label: SLOT_LABEL.texture, tone: 'take' as const };
    if (plan.extra.includes(i)) return { icon: <IconSkip />, label: 'Skipped, extra file', tone: 'skip' as const };
    return { icon: <IconSkip />, label: "Can't use this file", tone: 'skip' as const };
  };

  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 90, pointerEvents: 'none',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'rgba(8,8,12,0.72)', backdropFilter: 'blur(3px)',
        animation: 'gwDropIn 120ms ease-out',
      }}
    >
      <style>{`
        @keyframes gwDropIn { from { opacity: 0 } to { opacity: 1 } }
        @keyframes gwDropPulse {
          0%,100% { border-color: var(--accent); }
          50%     { border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
        }
        @media (prefers-reduced-motion: reduce) {
          .gw-drop, .gw-drop * { animation: none !important; }
        }
      `}</style>

      <div
        className="gw-drop"
        style={{
          width: 'min(560px, 82vw)', padding: '30px 30px 26px',
          border: '2px dashed var(--accent)', borderRadius: 16,
          background: 'color-mix(in srgb, var(--accent) 7%, rgba(18,18,24,0.96))',
          animation: 'gwDropPulse 1.6s ease-in-out infinite',
          textAlign: 'center',
        }}
      >
        <div style={{ color: 'var(--accent)', marginBottom: 12, display: 'flex', justifyContent: 'center' }}>
          <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 15.5V3.8" />
            <path d="m7.6 8.2 4.4-4.4 4.4 4.4" />
            <path d="M3.5 14.5v3.2a2.8 2.8 0 0 0 2.8 2.8h11.4a2.8 2.8 0 0 0 2.8-2.8v-3.2" />
          </svg>
        </div>

        <div style={{ fontSize: 17, fontWeight: 650, letterSpacing: '-0.01em' }}>
          Drop to add {names.length === 1 ? 'it' : 'them'}
        </div>
        {plan ? null : (
          <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 5, fontFamily: 'var(--mono)' }}>
            .x .fbx .glb .png .jpg
          </div>
        )}

        {plan ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 16, textAlign: 'left' }}>
            {names.map((n, i) => {
              const r = rowFor(i);
              if (!r) return null;
              const take = r.tone === 'take';
              return (
                <div
                  key={`${n}-${i}`}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 9,
                    padding: '7px 11px', borderRadius: 8, fontSize: 12.5,
                    background: take ? 'color-mix(in srgb, var(--accent) 14%, transparent)' : 'rgba(255,255,255,0.035)',
                    color: take ? 'var(--text)' : 'var(--muted)',
                    opacity: take ? 1 : 0.65,
                  }}
                >
                  <span style={{ color: take ? 'var(--accent)' : 'var(--muted)', display: 'flex', flexShrink: 0 }}>{r.icon}</span>
                  <span style={{
                    flex: 1, minWidth: 0, fontFamily: 'var(--mono)', fontSize: 12,
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>{baseName(n)}</span>
                  <span style={{ fontSize: 11, letterSpacing: '0.04em', textTransform: 'uppercase', flexShrink: 0 }}>
                    {r.label}
                  </span>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}
