import { useCallback } from 'react';
import { useProjectSelector } from '../state/project-context';
import { isWeapon, type WeaponPackProject } from '@core/model/project';
import { stagesForProfile } from '@core/model/reload-style';
import { animSubdir } from '../platform/anim-out';
import { useGunThumb } from './use-gun-thumb';
import { Icon } from './icons';

interface GunRow { fullType: string; name: string; steps: number; made: number; grips: number }

function rows(p: WeaponPackProject): GunRow[] {
  return Object.values(p.scripts.items).filter(isWeapon).flatMap((g) => {
    const fullType = `${g.module}.${g.name}`;
    const entry = p.gunworks.weapons[fullType];
    const profile = entry?.reload?.[0];
    if (!profile) return [];
    const steps = stagesForProfile(profile, { clip: (p.gunworks.speedLoaders[fullType]?.length ?? 0) > 0 });
    const grips = (entry.grip ?? []).reduce((n, gr) => n + ((gr.setId ? p.anims.gripSets[gr.setId]?.clipIds : undefined)?.length ?? 0), 0);
    return [{ fullType, name: g.displayName || g.name, steps: steps.length, made: steps.filter((s) => profile.stages[s]?.clipId).length, grips }];
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export function AnimProjectView({ onOpenGun, onExport }: { onOpenGun: (fullType: string) => void; onExport: () => void }) {
  const guns = useProjectSelector([], useCallback(rows, []));
  const name = useProjectSelector(['meta', 'name'], useCallback((p) => p.meta.name, []));
  const dest = useProjectSelector(['animOnly'], useCallback((p) => {
    const a = p.animOnly;
    const info = a?.out === 'folder' ? a.folder : a?.mod;
    return info ? `${info.label}${a?.out === 'mod' ? `/${animSubdir('mod').replace(/\/$/, '')}` : ''}` : null;
  }, []));
  const made = guns.reduce((n, g) => n + g.made + g.grips, 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div>
        <h1 style={{ margin: 0, fontSize: 22 }}>{name}</h1>
        <div style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.6, marginTop: 4, maxWidth: 640 }}>
          Animations only. Pick a gun, set how each step starts, then animate it in Survivor Studio.
          Exporting only writes the animation files.
        </div>
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div className="seclabel" style={{ marginBottom: 6 }}>Guns</div>
        {guns.length ? guns.map((g) => <Row key={g.fullType} gun={g} onOpen={() => onOpenGun(g.fullType)} />) : (
          <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>No guns to animate</div>
        )}
      </div>

      <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <Icon name="folder" size={16} style={{ color: 'var(--muted)' }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13 }}>Exports to</div>
          <div style={{ fontSize: 11.5, color: 'var(--muted)', fontFamily: 'var(--mono)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {dest ?? 'Not chosen yet'}
          </div>
        </div>
        <button className="ibtn" disabled={!made} title={made ? 'Export animations' : 'Animate a step first'} onClick={onExport}>
          <Icon name="package" size={14} />Export animations
        </button>
      </div>
    </div>
  );
}

function Row({ gun, onOpen }: { gun: GunRow; onOpen: () => void }) {
  const thumb = useGunThumb(gun.fullType);
  const detail = [`${gun.made} of ${gun.steps} reload steps`, gun.grips ? `${gun.grips} grip poses` : null].filter(Boolean).join(', ');
  return (
    <button onClick={onOpen} title={`Animate ${gun.name}`} style={{
      all: 'unset', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 10, padding: '5px 8px', borderRadius: 6,
      background: 'var(--inset)',
    }}>
      <span className={`stationdot ${gun.made || gun.grips ? 'done' : ''}`} />
      <span style={{ width: 54, height: 30, borderRadius: 4, overflow: 'hidden', background: 'var(--inset-deep)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
        {thumb ? <img src={thumb} alt="" style={{ maxWidth: '100%', maxHeight: '100%' }} /> : null}
      </span>
      <span style={{ flex: 1, minWidth: 0, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{gun.name}</span>
      <span style={{ fontSize: 11.5, color: 'var(--muted)', flexShrink: 0 }}>{detail}</span>
      <Icon name="right" size={13} style={{ color: 'var(--muted)' }} />
    </button>
  );
}
