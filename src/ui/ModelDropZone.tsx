import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span style={{
      padding: '2.5px 8px', borderRadius: 5, fontSize: 11, fontFamily: 'var(--mono)',
      background: 'rgba(255,255,255,0.05)', color: 'var(--muted)', letterSpacing: '0.02em',
    }}>{children}</span>
  );
}

export function ModelDropZone({ onFiles, onBrowse, hasMesh }: {
  onFiles: (files: File[]) => void;
  onBrowse: () => void;
  hasMesh: boolean;
  hasTexture: boolean;
}) {
  const input = useRef<HTMLInputElement | null>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    setStuck(false);
    if (!hasMesh) return;
    const t = setTimeout(() => setStuck(true), 10000);
    return () => clearTimeout(t);
  }, [hasMesh]);
  const loading = hasMesh && !stuck;

  const title = loading ? 'Opening model' : hasMesh ? "Can't open this model" : 'Drop a gun model';

  return (
    <div style={{ textAlign: 'center', maxWidth: 430, pointerEvents: 'auto' }}>
      <div
        title="Drop a model and its texture anywhere in the window"
        style={{
          border: '1.5px dashed var(--line)', borderRadius: 14, padding: '30px 26px 26px',
          background: 'rgba(255,255,255,0.012)',
          transition: 'border-color 160ms ease, background 160ms ease',
        }}
        onMouseEnter={(e) => { e.currentTarget.style.borderColor = 'color-mix(in srgb, var(--accent) 55%, var(--line))'; }}
        onMouseLeave={(e) => { e.currentTarget.style.borderColor = 'var(--line)'; }}
      >
        <div style={{ color: 'var(--muted)', display: 'flex', justifyContent: 'center', marginBottom: 13 }}>
          {loading ? <span className="spinner" style={{ width: 30, height: 30 }} /> : stuck ? <Icon name="alert" size={34} style={{ color: 'var(--warn)' }} /> : <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 2.6 21 7.4v9.2L12 21.4 3 16.6V7.4z" />
            <path d="M3 7.4 12 12l9-4.6M12 12v9.4" opacity=".45" />
          </svg>}
        </div>

        <div style={{ fontSize: 16.5, fontWeight: 640, letterSpacing: '-0.01em' }}>{title}</div>

        <div style={{ display: 'flex', gap: 5, justifyContent: 'center', flexWrap: 'wrap', marginTop: 13 }}>
          <Chip>.x</Chip><Chip>.fbx</Chip><Chip>.glb</Chip>
          <span style={{ color: '#3a3a44', alignSelf: 'center', fontSize: 11 }}>+</span>
          <Chip>.png</Chip><Chip>.jpg</Chip>
        </div>

        <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 18, flexWrap: 'wrap' }}>
          <button className="ibtn" style={{ fontSize: 12.5, padding: '7px 14px' }} title="Choose model and texture"
            onClick={() => input.current?.click()}>
            <Icon name="upload" />Choose files
          </button>
          <button className="secondary ibtn" style={{ fontSize: 12.5, padding: '7px 14px' }} title="Use a model from the game or a mod"
            onClick={onBrowse}>
            <Icon name="library" />From the game
          </button>
        </div>
      </div>

      <input
        ref={input}
        type="file"
        multiple
        accept=".x,.fbx,.glb,.gltf,.png,.jpg,.jpeg"
        style={{ display: 'none' }}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
    </div>
  );
}
