import { useMemo, useState } from 'react';
import { Icon, IconBtn } from './icons';
import { Info } from './Info';
import { COPYABLE_STATS, searchGuns, statsToCopy, type CopyableStat, type GunRef } from '@core/browse/gun-catalogue';

const NEVER_COPY: readonly CopyableStat[] = ['ClipSize', 'Weight', 'WeaponWeight'];

const LABELS: Partial<Record<CopyableStat, string>> = {
  MaxDamage: 'Damage', MinDamage: 'Lowest damage', MaxRange: 'Range', MinRange: 'Minimum range',
  AimingTime: 'Aim speed', RecoilDelay: 'Kick', MinAngle: 'Accuracy', ConditionMax: 'Toughness',
  ConditionLowerChanceOneIn: 'Wear resistance', MaxSightRange: 'Sight range',
  MinSightRange: 'Minimum sight range', SwingTime: 'Time per shot', ReloadTime: 'Reload time',
  HitChance: 'Hit chance', CriticalChance: 'Critical chance', MaxHitCount: 'Targets per shot',
  ProjectileCount: 'Projectiles per shot', JamGunChance: 'Jam chance', KnockdownMod: 'Knockdown',
  PushBackMod: 'Push back', SoundRadius: 'Heard from', SoundVolume: 'Loudness',
};

const labelOf = (k: CopyableStat): string => LABELS[k] ?? k;
const fmt = (n: number | undefined): string => (n === undefined ? '-' : String(Math.round(n * 1000) / 1000));

export interface BaseItOnProps {
  refs: GunRef[];
  selfType: string;
  current: Partial<Record<CopyableStat, number>>;
  onApply: (stats: Partial<Record<CopyableStat, number>>, fromLabel: string) => void;
}

export function BaseItOn({ refs, selfType, current, onApply }: BaseItOnProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [pickedKey, setPickedKey] = useState<string | null>(null);

  const usable = useMemo(() => refs.filter((r) => r.fullType !== selfType), [refs, selfType]);
  const found = useMemo(() => searchGuns(usable, query), [usable, query]);
  const picked = useMemo(() => usable.find((r) => r.key === pickedKey) ?? null, [usable, pickedKey]);

  const groups = useMemo(() => {
    const by = new Map<string, GunRef[]>();
    for (const r of found) {
      const g = r.source;
      const list = by.get(g) ?? [];
      list.push(r);
      by.set(g, list);
    }
    return [...by.entries()];
  }, [found]);

  const changes = useMemo(() => {
    if (!picked) return [];
    const next = statsToCopy(picked, NEVER_COPY);
    return COPYABLE_STATS
      .filter((k) => next[k] !== undefined && next[k] !== current[k])
      .map((k) => ({ key: k, from: current[k], to: next[k]! }));
  }, [picked, current]);

  if (!open) {
    return (
      <button
        className="secondary ibtn"
        style={{ fontSize: 12.5, padding: '6px 11px', alignSelf: 'flex-start' }}
        onClick={() => setOpen(true)}
        disabled={!usable.length}
        title={usable.length ? 'Base it on another gun' : 'Connect your game folder first'}
      >
        <Icon name="copy" />Base on...
      </button>
    );
  }

  return (
    <div style={{
      background: 'var(--inset)', borderRadius: 7,
      padding: '11px 12px', display: 'flex', flexDirection: 'column', gap: 9,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className="seclabel" style={{ margin: 0, flex: 1 }}>Base it on</span>
        <IconBtn icon="x" title="Close" size={22} iconSize={12}
          onClick={() => { setOpen(false); setPickedKey(null); setQuery(''); }} />
      </div>

      <input
        value={query}
        placeholder="Search guns"
        aria-label="Search guns"
        onChange={(e) => setQuery(e.target.value)}
        style={{ fontSize: 12.5, padding: '5px 8px' }}
      />

      <select
        value={pickedKey ?? ''}
        aria-label="Gun to base it on"
        onChange={(e) => setPickedKey(e.target.value || null)}
        size={Math.min(9, Math.max(4, found.length + groups.length))}
        style={{ fontSize: 12.5, padding: 0 }}
      >
        {groups.map(([source, list]) => (
          <optgroup key={source} label={source}>
            {list.map((r) => (
              <option key={r.key} value={r.key}>
                {r.label}{r.magFed ? '' : ' (single rounds)'}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {!found.length ? <Muted>No matches.</Muted> : null}

      {picked ? (
        changes.length ? (
          <>
            <div style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
              {changes.length} change{changes.length === 1 ? '' : 's'}
              <Info what="Preview of the changes" effect="Nothing changes until you click Apply. Your gun keeps its capacity, weight and ammo." />
            </div>
            <div style={{ maxHeight: 190, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 1 }}>
              {changes.map((c) => (
                <div key={c.key} style={{
                  display: 'flex', alignItems: 'center', gap: 8, fontSize: 12,
                  padding: '3px 6px', borderRadius: 4, background: 'rgba(255,255,255,0.025)',
                }}>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {labelOf(c.key)}
                  </span>
                  <span style={{ color: 'var(--muted)', fontFamily: 'var(--mono)', fontSize: 11.5 }}>{fmt(c.from)}</span>
                  <Icon name="arrowRight" size={11} style={{ color: '#3a3a44' }} />
                  <span style={{ color: 'var(--accent)', fontFamily: 'var(--mono)', fontSize: 11.5, minWidth: 42, textAlign: 'right' }}>
                    {fmt(c.to)}
                  </span>
                </div>
              ))}
            </div>
            <button
              className="ibtn"
              title="Use these numbers"
              style={{ fontSize: 12.5, padding: '6px 12px', alignSelf: 'flex-start' }}
              onClick={() => {
                onApply(statsToCopy(picked, NEVER_COPY), picked.label);
                setOpen(false);
                setPickedKey(null);
                setQuery('');
              }}
            ><Icon name="check" />Apply</button>
          </>
        ) : (
          <Muted>Already matches {picked.label}.</Muted>
        )
      ) : null}
    </div>
  );
}

function Muted({ children }: { children: React.ReactNode }) {
  return <div style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.6 }}>{children}</div>;
}
