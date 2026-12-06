import { useCallback, useState } from 'react';
import { useProjectApi, useProjectSelector } from '../../state/project-context';
import type { ReloadArchetype, ReloadProfile, ReloadStage } from '@core/model/project';
import { changeStylePatch, STAGE_LABEL, stylesFor, type ReloadStyleDef } from '@core/model/reload-style';
import { changeReloadTypePatch, RELOAD_TYPES, type ReloadTypeChange } from '@core/model/reload-type';
import { Info } from '../Info';

export function ReloadType({ fullType }: { fullType: string }) {
  const { store, dispatch } = useProjectApi();
  const profile = useProjectSelector(
    ['gunworks', 'weapons'],
    useCallback((p) => p.gunworks.weapons[fullType]?.reload?.[0] as ReloadProfile | undefined, [fullType]),
  );
  const [typeChange, setTypeChange] = useState<{ archetype: ReloadArchetype; change: ReloadTypeChange } | null>(null);
  if (!profile) return null;
  return (
    <ReloadTypeRow
      archetype={profile.archetype}
      change={typeChange?.archetype === profile.archetype ? typeChange.change : null}
      onChange={(archetype) => {
        const change = changeReloadTypePatch(store.get(), fullType, archetype);
        if (!change) return;
        dispatch(change.patch);
        setTypeChange({ archetype, change });
      }}
      styles={stylesFor(profile.archetype)}
      style={profile.rules}
      onStyle={(st) => {
        const patch = changeStylePatch(store.get(), fullType, st);
        if (patch) dispatch(patch);
      }}
    />
  );
}

function ReloadTypeRow({ archetype, change, onChange, styles, style, onStyle }: {
  archetype: ReloadArchetype;
  change: ReloadTypeChange | null;
  onChange: (a: ReloadArchetype) => void;
  styles: ReloadStyleDef[];
  style: ReloadProfile['rules'];
  onStyle: (s: ReloadProfile['rules']) => void;
}) {
  const names = (ss: ReloadStage[]) => ss.map((s) => STAGE_LABEL[s]).join(' and ');
  const lines = change ? [
    change.dropped.length ? `Removed ${names(change.dropped)}` : null,
    change.kept.length ? `${names(change.kept)} still start${change.kept.length > 1 ? '' : 's'} from the old animation` : null,
    change.magazineUnlinked ? 'Magazine taken off the gun, but still in the project' : null,
    change.openCleared ? 'Open-action model cleared' : null,
    change.magazine ? `Now takes ${change.magazine.split('.').pop()}` : null,
  ].filter((l): l is string => !!l) : [];
  return (
    <div className="statrow" style={{
      display: 'flex', flexDirection: 'column', gap: 7,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div className="seclabel" style={{ margin: 0, flex: 1 }}>
          How it reloads
          <Info
            what="Magazine, single rounds or break-open"
            effect="Switching keeps any reload steps the new type shares with the old one. You can undo it."
            field="WeaponReloadType"
          />
        </div>
        <select value={archetype} aria-label="How it reloads" onChange={(e) => onChange(e.target.value as ReloadArchetype)} style={{ fontSize: 12.5, padding: '4px 7px' }}>
          {RELOAD_TYPES.map((t) => <option key={t.archetype} value={t.archetype}>{t.label}</option>)}
        </select>
      </div>
      {styles.length ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div className="seclabel" style={{ margin: 0, flex: 1 }}>
            How it racks
            <Info
              what="One stroke, or open and close as separate moves"
              effect="Each one has its own reload steps."
              field="rules"
            />
          </div>
          <select value={style && styles.some((x) => x.id === style) ? style : ''} aria-label="How it racks" onChange={(e) => onStyle((e.target.value || undefined) as ReloadProfile['rules'])} style={{ fontSize: 12.5, padding: '4px 7px' }}>
            <option value="">One stroke</option>
            {styles.map((x) => <option key={x.id} value={x.id} title={x.tip}>{x.label}</option>)}
          </select>
        </div>
      ) : null}
      {lines.length ? (
        <div style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.6 }} title="You can undo this">
          {lines.map((l) => <div key={l}>{l}</div>)}
        </div>
      ) : null}
    </div>
  );
}
