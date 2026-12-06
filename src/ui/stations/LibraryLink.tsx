import type { PackTabId } from '@core/validate/stations-shared';
import { Icon } from '../icons';

export function LibraryLink({ text, tab, label, onOpenTab }: {
  text: string;
  tab: PackTabId;
  label: string;
  onOpenTab?: (tab: PackTabId) => void;
}) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', paddingTop: 12,
      borderTop: '1px solid var(--line)',
    }}>
      <span style={{ flex: 1, minWidth: 180, fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.5 }}>{text}</span>
      {onOpenTab ? (
        <button className="secondary ibtn" style={{ fontSize: 12, padding: '5px 10px' }} onClick={() => onOpenTab(tab)}>
          {label}<Icon name="arrowRight" size={13} />
        </button>
      ) : null}
    </div>
  );
}
