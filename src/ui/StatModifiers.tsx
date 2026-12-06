import {
  MODIFIER_STATS, isBooleanStat, isListStat, isStringStat, supportsArithmetic, type StatName,
} from '@core/gunworks/stat-registry';
import type { StatModifier } from '@core/model/project';
import { AddRow, Empty, RemoveRow } from './controls';
import { Info } from './Info';

const opsFor = (stat: StatName): Array<StatModifier['op']> =>
  (supportsArithmetic(stat) ? ['multiply', 'adjust', 'set'] : ['set']);

const OP_LABEL: Record<StatModifier['op'], string> = {
  multiply: 'x',
  adjust: '+',
  set: '=',
};

const OP_WORDS: Record<StatModifier['op'], string> = {
  multiply: 'multiplied by',
  adjust: 'changed by',
  set: 'set to',
};

export function describeModifier(m: StatModifier): string {
  const stat = m.stat;
  if (m.op === 'multiply') {
    const pc = Math.round(Math.abs(m.factor - 1) * 100);
    if (m.factor === 1) return `${stat} unchanged.`;
    return `${stat} ${m.factor > 1 ? 'up' : 'down'} ${pc}% while this is on.`;
  }
  if (m.op === 'adjust') {
    if (m.offset === 0) return `${stat} unchanged.`;
    return `${stat} ${m.offset > 0 ? 'up' : 'down'} ${Math.abs(m.offset)} while this is on.`;
  }
  const v = Array.isArray(m.value) ? m.value.join(', ') : String(m.value);
  return `${stat} ${OP_WORDS.set} ${v || 'nothing'} while this is on.`;
}

export function retype(prev: StatModifier, op: StatModifier['op'], stat: StatName): StatModifier {
  const num = prev.op === 'multiply' ? prev.factor : prev.op === 'adjust' ? prev.offset : Number(prev.value) || 0;
  if (op === 'multiply') return { op, stat, factor: Number.isFinite(num) && num !== 0 ? num : 1 };
  if (op === 'adjust') return { op, stat, offset: Number.isFinite(num) ? num : 0 };
  if (prev.op === 'set') return { op, stat, value: prev.value };
  return { op, stat, value: isBooleanStat(stat) ? true : num };
}

export const newModifier = (stat: StatName): StatModifier =>
  (supportsArithmetic(stat)
    ? { op: 'multiply', stat, factor: 1 }
    : { op: 'set', stat, value: isBooleanStat(stat) ? true : '' });

export function StatModifiers({ mods, onChange, note }: {
  mods: StatModifier[];
  onChange: (next: StatModifier[], label: string) => void;
  note?: string;
}) {
  const put = (i: number, m: StatModifier, label: string) =>
    onChange(mods.map((x, j) => (j === i ? m : x)), label);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
      {mods.length === 0 ? (
        <Empty reassure={false}>No stat changes</Empty>
      ) : null}

      {mods.map((m, i) => {
        const ops = opsFor(m.stat);
        return (
          <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <select
                value={m.stat}
                aria-label="Which stat changes"
                onChange={(e) => {
                  const stat = e.target.value as StatName;
                  put(i, opsFor(stat).includes(m.op) ? { ...m, stat } as StatModifier : newModifier(stat), 'Change the stat');
                }}
                style={{ flex: 1, minWidth: 0, fontSize: 12, padding: '4px 5px' }}
              >
                {(MODIFIER_STATS.includes(m.stat) ? MODIFIER_STATS : [m.stat, ...MODIFIER_STATS])
                  .map((s) => <option key={s} value={s}>{s}</option>)}
              </select>

              {ops.length > 1 ? (
                <select
                  value={m.op}
                  aria-label="How it changes"
                  title="x multiplies, + adds, = replaces"
                  onChange={(e) => put(i, retype(m, e.target.value as StatModifier['op'], m.stat), 'Change what it does')}
                  style={{ width: 52, flexShrink: 0, fontSize: 13, padding: '4px 5px', textAlign: 'center' }}
                >
                  {ops.map((o) => <option key={o} value={o}>{OP_LABEL[o]}</option>)}
                </select>
              ) : (
                <span
                  title="Can only be set"
                  style={{
                    width: 52, flexShrink: 0, fontSize: 13, textAlign: 'center',
                    color: 'var(--muted)', cursor: 'help',
                  }}
                >=</span>
              )}

              <ModifierValue m={m} onChange={(next) => put(i, next, 'Change the amount')} />

              <RemoveRow what="this change" onClick={() => onChange(mods.filter((_, j) => j !== i), 'Remove a change')} />
            </div>

            <div style={{ fontSize: 11, color: 'var(--muted)', paddingLeft: 2 }}>{describeModifier(m)}</div>
          </div>
        );
      })}

      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <AddRow label="Add a change" onClick={() => onChange([...mods, newModifier('MaxDamage' as StatName)], 'Add a change')} />
        {mods.length ? (
          <Info
            what="Every change is reversed when the part comes off"
            field="RegisterRestoreStats"
          />
        ) : null}
        {note ? <Info what={note} /> : null}
      </div>
    </div>
  );
}

function ModifierValue({ m, onChange }: { m: StatModifier; onChange: (m: StatModifier) => void }) {
  const box = { width: 110, flexShrink: 0, fontSize: 12, padding: '4px 6px', fontFamily: 'var(--mono)' } as const;

  if (m.op === 'multiply' || m.op === 'adjust') {
    const v = m.op === 'multiply' ? m.factor : m.offset;
    return (
      <input
        aria-label={m.op === 'multiply' ? 'Multiply by' : 'Add'}
        type="number"
        step={m.op === 'multiply' ? 0.05 : 0.1}
        value={v}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === '') return;
          const n = Number(raw);
          if (!Number.isFinite(n)) return;
          onChange(m.op === 'multiply' ? { ...m, factor: n } : { ...m, offset: n });
        }}
        style={box}
      />
    );
  }

  if (isBooleanStat(m.stat)) {
    return (
      <select
        aria-label="New value"
        value={m.value === true || m.value === 'true' ? 'yes' : 'no'}
        onChange={(e) => onChange({ ...m, value: e.target.value === 'yes' })}
        style={{ ...box, fontFamily: undefined }}
      >
        <option value="yes">yes</option>
        <option value="no">no</option>
      </select>
    );
  }

  if (isListStat(m.stat)) {
    const list = Array.isArray(m.value) ? m.value : String(m.value ?? '').split('/').filter(Boolean);
    return (
      <input
        aria-label="New value"
        value={list.join(', ')}
        placeholder="Single, Auto"
        onChange={(e) => onChange({ ...m, value: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })}
        style={box}
      />
    );
  }

  if (isStringStat(m.stat)) {
    return (
      <input
        aria-label="New value"
        value={String(m.value ?? '')}
        onChange={(e) => onChange({ ...m, value: e.target.value })}
        style={box}
      />
    );
  }

  return (
    <input
      aria-label="New value"
      type="number"
      step={0.1}
      value={typeof m.value === 'number' ? m.value : Number(m.value) || 0}
      onChange={(e) => {
        const raw = e.target.value;
        if (raw === '') return;
        const n = Number(raw);
        if (Number.isFinite(n)) onChange({ ...m, value: n });
      }}
      style={box}
    />
  );
}
