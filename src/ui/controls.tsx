import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Info } from './Info';
import { Icon, IconBtn } from './icons';

export function Section({ label, what, effect, field, summary, children, defaultOpen = true }: {
  label: string; what?: string; effect?: string; field?: string;
  summary?: string | number | null;
  children: ReactNode; defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const badge = typeof summary === 'number' ? (summary > 0 ? String(summary) : null) : summary || null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
        <button
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          style={{ all: 'unset', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}
        >
          <span className="chev" style={{ color: 'var(--muted)', transform: open ? 'rotate(90deg)' : undefined }}>
            &#8250;
          </span>
          <span className="seclabel" style={{ margin: 0 }}>{label}</span>
        </button>
        {what ? <Info what={what} effect={effect} field={field} /> : null}
        {badge ? (
          <span className="pill" style={{ fontSize: 10, padding: '1px 7px', marginLeft: 'auto' }}>{badge}</span>
        ) : null}
      </div>
      {open ? <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>{children}</div> : null}
    </div>
  );
}

const FieldCtx = createContext<{ labelledBy: string; describedBy?: string } | null>(null);

export function useFieldLabel(): { 'aria-labelledby'?: string; 'aria-describedby'?: string } {
  const c = useContext(FieldCtx);
  return c ? { 'aria-labelledby': c.labelledBy, 'aria-describedby': c.describedBy } : {};
}

function useNamed(label?: string): { 'aria-label'?: string; 'aria-labelledby'?: string; 'aria-describedby'?: string } {
  const ctx = useFieldLabel();
  return label ? { 'aria-label': label, 'aria-describedby': ctx['aria-describedby'] } : ctx;
}

export function Field({ label, hint, note, info, warn, edited, onReset, children }: {
  label: string; hint?: string;
  note?: string;
  info?: { what: string; effect?: string; field?: string };
  warn?: string | null;
  edited?: boolean; onReset?: () => void; children: ReactNode;
}) {
  const id = useId();
  const labelId = `${id}l`;
  const warnId = [warn ? `${id}w` : null, note ? `${id}n` : null].filter(Boolean).join(' ') || undefined;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelectorAll('input, select, textarea').forEach((el) => {
      if (!el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby')) el.setAttribute('aria-labelledby', labelId);
    });
  });
  const tip = info
    ? { what: info.what, effect: [hint, info.effect].filter(Boolean).join('. ') || undefined, field: info.field }
    : hint ? { what: hint } : null;
  return (
    <div ref={box} className={edited ? 'edited' : undefined}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3, minHeight: 16 }}>
        <span id={labelId} style={{
          fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em',
          color: edited ? 'var(--ok-text)' : 'var(--muted)',
        }}>{label}</span>
        {tip ? <Info what={tip.what} effect={tip.effect} field={tip.field} /> : null}
        {edited && onReset ? (
          <IconBtn icon="reset" title="Reset to the gun type's value" onClick={onReset} size={16} iconSize={10}
            style={{ border: 0, background: 'transparent', color: 'var(--muted)' }} />
        ) : null}
      </div>
      <FieldCtx.Provider value={{ labelledBy: labelId, describedBy: warnId }}>{children}</FieldCtx.Provider>
      {note ? <div id={`${id}n`} style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3, lineHeight: 1.5 }}>{note}</div> : null}
      {warn ? <div id={`${id}w`} style={{ fontSize: 11, color: 'var(--warn)', marginTop: 3, lineHeight: 1.5 }}>{warn}</div> : null}
    </div>
  );
}

export function NumField({ value, onChange, step = 1, min, max, suffix, label }: {
  value: number; onChange: (n: number) => void; step?: number; min?: number; max?: number; suffix?: string;
  label?: string;
}) {
  const named = useNamed(label);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <input
        {...named}
        type="number"
        value={value}
        step={step}
        min={min}
        max={max}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === '') return;
          const n = Number(raw);
          if (Number.isFinite(n)) onChange(n);
        }}
        style={{ width: '100%', fontFamily: 'var(--mono)', fontSize: 12, padding: '5px 7px' }}
      />
      {suffix ? <span style={{ fontSize: 11, color: 'var(--muted)', flexShrink: 0 }}>{suffix}</span> : null}
    </div>
  );
}

export const TextField = ({ value, onChange, placeholder, mono, label }: {
  value: string; onChange: (s: string) => void; placeholder?: string; mono?: boolean; label?: string;
}) => (
  <input
    {...useNamed(label)}
    value={value}
    placeholder={placeholder}
    onChange={(e) => onChange(e.target.value)}
    style={{ width: '100%', fontSize: 12.5, padding: '5px 7px', ...(mono ? { fontFamily: 'var(--mono)' } : {}) }}
  />
);

export function SuggestField({ value, onChange, placeholder, options, listId, note, invalid, label }: {
  value: string;
  label?: string;
  onChange: (s: string) => void;
  placeholder?: string;
  options: string[];
  listId: string;
  note?: string;
  invalid?: boolean;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <input
        {...useNamed(label)}
        value={value}
        placeholder={placeholder}
        list={listId}
        aria-invalid={invalid || undefined}
        title={note}
        onChange={(e) => onChange(e.target.value)}
        style={{
          width: '100%', fontSize: 12.5, padding: '5px 7px', fontFamily: 'var(--mono)',
          ...(invalid ? { borderColor: 'var(--warn)' } : {}),
        }}
      />
      {options.length ? <Suggestions id={listId} options={options} /> : null}
    </div>
  );
}

export const Suggestions = ({ id, options }: { id: string; options: string[] }) => (
  <datalist id={id}>{options.map((o) => <option key={o} value={o} />)}</datalist>
);

export function SelectField<T extends string>({ value, options, onChange, label }: {
  value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void; label?: string;
}) {
  return (
    <select
      {...useNamed(label)}
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      style={{ width: '100%', fontSize: 12.5, padding: '5px 7px' }}
    >
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export const Toggle = ({ checked, onChange, label }: {
  checked: boolean; onChange: (b: boolean) => void; label: string;
}) => (
  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    {label}
  </label>
);

export function Segmented<T extends string>({ value, options, onChange }: {
  value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void;
}) {
  return (
    <div className="seg" role="group" {...useFieldLabel()}>
      {options.map((o) => (
        <button key={o.value} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Chips({ items, onRemove, onAdd, placeholder, suggestions, name, label }: {
  items: string[]; onRemove: (s: string) => void; onAdd: (s: string) => void;
  placeholder?: string; suggestions?: string[]; name?: string; label?: string;
}) {
  const [draft, setDraft] = useState('');
  const dup = draft.trim().length > 0 && items.includes(draft.trim());
  const add = () => {
    const typed = draft.trim();
    const hits = typed && !typed.includes('.') ? (suggestions ?? []).filter((x) => x.toLowerCase().includes(typed.toLowerCase())) : [];
    const v = hits.length === 1 ? hits[0] : typed;
    if (!v || items.includes(v)) return;
    onAdd(v);
    setDraft('');
  };
  const listId = suggestions?.length ? `chips-${name ?? placeholder ?? 'x'}`.replace(/\W/g, '') : undefined;

  return (
    <div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: items.length ? 6 : 0 }}>
        {items.map((i) => (
          <span key={i} className="pill" style={{ paddingRight: 4 }}>
            {i}
            <button
              onClick={() => onRemove(i)}
              title={`Remove ${i}`}
              aria-label={`Remove ${i}`}
              style={{ all: 'unset', cursor: 'pointer', padding: '0 2px', color: 'var(--muted)', display: 'inline-grid' }}
            ><Icon name="x" size={11} /></button>
          </span>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 5 }}>
        <input
          aria-label={label}
          value={draft}
          list={listId}
          placeholder={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
          style={{ flex: 1, fontSize: 12, padding: '4px 7px' }}
        />
        <IconBtn icon="plus" title={dup ? 'Already listed' : 'Add'} disabled={!draft.trim() || dup} onClick={add} size={28} />
      </div>
      {listId ? (
        <datalist id={listId}>
          {suggestions!.map((s) => <option key={s} value={s} />)}
        </datalist>
      ) : null}
    </div>
  );
}

export const Muted = ({ children }: { children: ReactNode }) => (
  <div style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.6 }}>{children}</div>
);

export const Empty = ({ children }: { children: ReactNode; reassure?: boolean }) => (
  <div style={{
    padding: '8px 11px', background: 'var(--inset)',
    borderRadius: 6, fontSize: 12, color: 'var(--muted)', lineHeight: 1.5,
  }}>
    {children}
  </div>
);

export const AddRow = ({ label, onClick, disabled, title }: {
  label: string; onClick: () => void; disabled?: boolean; title?: string;
}) => (
  <button
    className="secondary"
    disabled={disabled}
    title={title}
    style={{ fontSize: 12, padding: '5px 10px 5px 8px', alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 5 }}
    onClick={onClick}
  ><Icon name="plus" size={13} />{label}</button>
);

export const RemoveButton = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button
    className="secondary"
    style={{ fontSize: 12, padding: '5px 10px 5px 8px', alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 5 }}
    onClick={onClick}
  ><Icon name="trash" size={13} />{label}</button>
);

export const RemoveRow = ({ what, onClick }: { what: string; onClick: () => void }) => (
  <IconBtn icon="x" danger title={`Remove ${what}`} onClick={onClick} size={22} iconSize={12} />
);
