import { useState } from 'react';
import { matchStockRounds } from '@core/gunworks/vanilla-ammo';

export function RoundFinder({ onUse, onMake, onClose }: {
  onUse: (ammoType: string) => void;
  onMake: (displayName: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const found = matchStockRounds(q);
  const typed = q.trim();
  const make = () => onMake(/round|bullet|shell|slug/i.test(typed) ? typed : `${typed} Rounds`);
  return (
    <div style={{
      marginTop: 6, padding: 10, background: 'var(--inset)',
      borderRadius: 8, display: 'flex', flexDirection: 'column', gap: 6,
    }}>
      <input
        autoFocus
        value={q}
        placeholder="Caliber, like 7.62x39 or 12 gauge"
        aria-label="Find a round by caliber"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
          if (e.key === 'Enter' && found[0]) onUse(found[0].id);
        }}
        style={{ width: '100%' }}
      />
      {found.map((r) => (
        <button
          key={r.id}
          className="secondary"
          onClick={() => onUse(r.id)}
          title={r.item}
          style={{ display: 'flex', alignItems: 'center', gap: 8, textAlign: 'left', fontSize: 12.5, padding: '5px 9px' }}
        >
          <span style={{ flex: 1 }}>{r.label}</span>
          <span style={{ fontSize: 11, color: 'var(--muted)' }}>{r.from === 'game' ? 'Game' : 'Gunworks'}</span>
        </button>
      ))}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--muted)' }}>
        <span style={{ flex: 1 }}>
          {!typed ? 'An existing round already spawns and fits the game\'s magazines.'
            : found.length ? 'None of these?' : 'No match in the game or Gunworks.'}
        </span>
        <button className="secondary" disabled={!typed} onClick={make}
          title={typed ? 'Make a new round for this pack' : 'Type the caliber first'}
          style={{ fontSize: 12, padding: '4px 9px' }}>Make a new round</button>
        <button className="secondary" onClick={onClose} style={{ fontSize: 12, padding: '4px 9px' }}>Cancel</button>
      </div>
    </div>
  );
}
