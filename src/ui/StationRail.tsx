import { useId } from 'react';
import { DOT_CLASS, GROUP_LABEL, STATIONS, STATUS_LABEL, type GunStations, type StationGroup, type StationId } from './stations';
import { Icon, type IconName } from './icons';

export const STATION_ICON: Record<StationId, IconName> = {
  model: 'box', attachments: 'puzzle', stats: 'gauge', ammo: 'bullet', fire: 'flame',
  rules: 'link', animation: 'film', sound: 'sound', icon: 'image', text: 'type',
  craft: 'hammer', loot: 'pin',
};

const GROUPS = [...new Set(STATIONS.map((s) => s.group))] as StationGroup[];

const placeTip = (e: React.SyntheticEvent<HTMLButtonElement>) => {
  const r = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--tip-x', `${r.right + 6}px`);
  e.currentTarget.style.setProperty('--tip-y', `${r.top + r.height / 2}px`);
};

export function StationRail({ stations, active, onPick }: {
  stations: GunStations;
  active: StationId;
  onPick: (id: StationId) => void;
}) {
  const id = useId();
  return (
    <nav aria-label="Stations" className="rail">
      {GROUPS.map((g) => (
        <div key={g} role="group" aria-labelledby={`${id}${g}`} className="rail-group">
          <div id={`${id}${g}`} className="rail-head">{GROUP_LABEL[g]}</div>
          {STATIONS.filter((s) => s.group === g).map((s) => {
            const state = stations[s.id];
            const on = s.id === active;
            const tipId = `${id}${s.id}`;
            return (
              <button
                key={s.id}
                className="rail-btn"
                onClick={() => onPick(s.id)}
                onMouseEnter={placeTip}
                onFocus={placeTip}
                aria-label={s.label}
                aria-describedby={tipId}
                aria-current={on ? 'step' : undefined}
                style={{ opacity: state.locked && !on ? 0.4 : 1 }}
              >
                <Icon name={STATION_ICON[s.id]} size={17} />
                <span className="rail-label" aria-hidden="true">{s.label}</span>
                {on ? null : <span className={`stationdot ${DOT_CLASS[state.status]}`} style={state.status === 'empty' ? { visibility: 'hidden' } : undefined} />}
                <span className="rail-tip" id={tipId}>
                  <span className="rail-tip-name">{s.label}{state.locked ? ' (locked)' : ''}</span>
                  <small>{state.locked && s.needs ? s.needs.why : state.note ?? STATUS_LABEL[state.status]}</small>
                </span>
              </button>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
