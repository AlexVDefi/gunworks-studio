import { useCallback } from 'react';
import { useProjectApi, useProjectSelector } from '../../state/project-context';
import { editPath } from '@core/model/patch';
import {
  isWeapon, type StatModifier, type UnderbarrelEntry, type WeaponItemDef, type WeaponSoundKey,
} from '@core/model/project';
import { useMemo, useRef, useState } from 'react';
import {
  AddRow, Chips, Empty, Field, Muted, RemoveRow, Section, SelectField, Suggestions, SuggestField,
  TextField, Toggle,
} from '../controls';
import { buildSoundCatalogue, soundsForSlot, type SoundRef } from '@core/browse/sound-catalogue';
import type { Workspace } from '../../platform/install';
import { IconBtn } from '../icons';
import { LootEditor } from '../LootEditor';
import { AssetImportError, importAssetFile } from '../../platform/asset-import';
import { rememberImported } from '../../platform/asset-store';
import { StatModifiers } from '../StatModifiers';
import { useGunList, useGunParts } from '../use-gun-parts';
import { LibraryLink } from './LibraryLink';
import { renameItemPatch } from '@core/model/items';
import type { PackTabId } from '@core/validate/stations-shared';

const L_PART_ITEMS = 'parts-items';

const useGun = (fullType: string) => useProjectSelector(
  ['scripts', 'items'],
  useCallback((p) => {
    const it = p.scripts.items[fullType];
    return it && isWeapon(it) ? (it as WeaponItemDef) : null;
  }, [fullType]),
);

export function PartsLibraryBody() {
  const { dispatch } = useProjectApi();
  const parts = useGunParts('');
  const guns = useGunList();
  const gw = useProjectSelector(['gunworks'], useCallback((p) => ({
    partStats: p.gunworks.partStats,
    railings: p.gunworks.railing.railings,
    underbarrels: p.gunworks.underbarrels,
    universal: p.gunworks.universal.outcomes,
  }), []));
  const writeGw = (path: Array<string | number>, value: unknown, label: string) =>
    dispatch(editPath(label, ['gunworks', ...path], value));

  return (
    <>
      <Suggestions id={L_PART_ITEMS} options={parts.allItems} />
      <PartEffects
        parts={{ items: parts.allItems }}
        partStats={gw.partStats}
        onChange={(next, label) => writeGw(['partStats'], next, label)}
      />
      <Rails
        railings={gw.railings}
        parts={parts}
        onRailings={(next, label) => writeGw(['railing', 'railings'], next, label)}
      />
      <Underbarrels
        entries={gw.underbarrels}
        onChange={(next, label) => writeGw(['underbarrels'], next, label)}
      />
      <UniversalOutcomes
        guns={guns}
        outcomes={gw.universal}
        parts={parts}
        onChange={(next, label) => writeGw(['universal', 'outcomes'], next, label)}
      />
    </>
  );
}

function PartEffects({ parts, partStats, onChange }: {
  parts: { items: string[] };
  partStats: Record<string, StatModifier[]>;
  onChange: (next: Record<string, StatModifier[]>, label: string) => void;
}) {
  const rows = [...new Set([...parts.items, ...Object.keys(partStats)])].sort();

  const put = (part: string, mods: StatModifier[], label: string) => {
    const next = { ...partStats };
    if (mods.length) next[part] = mods; else delete next[part];
    onChange(next, label);
  };

  const withChanges = rows.filter((r) => partStats[r]?.length).length;

  return (
    <Section
      label="Part stats"
      summary={withChanges}
      defaultOpen={false}
      what="How a part changes the gun's stats"
      effect="This applies to every gun that uses the part, and stops when the part is taken off."
      field="CustomStatsAttachments.RegisterPart"
    >
      {rows.length === 0 ? (
        <Empty>No parts yet. Add some to a mount.</Empty>
      ) : rows.map((part) => (
        <Field
          key={part}
          label={part.split('.').pop() ?? part}
        >
          <StatModifiers
            mods={partStats[part] ?? []}
            onChange={(mods, label) => put(part, mods, label)}
          />
        </Field>
      ))}
    </Section>
  );
}

function Rails({ railings, parts, onRailings }: {
  railings: Record<string, string[]>;
  parts: { items: string[]; partTypes: string[]; allItems: string[] };
  onRailings: (next: Record<string, string[]>, label: string) => void;
}) {
  const types = Object.keys(railings).sort();

  const putRail = (type: string, accessories: string[], label: string) =>
    onRailings({ ...railings, [type]: accessories }, label);

  return (
    <Section
      label="Rails"
      summary={types.length}
      defaultOpen={false}
      what="A mount that takes a set of accessories"
      effect="Every gun with this rail takes these accessories, unless the gun blocks one. An accessory that isn't on any list won't fit anything, and the game won't say why."
      field="Railing.RegisterRailing"
    >
      {types.length === 0 ? <Empty>No rails yet.</Empty> : null}

      {types.map((type) => (
        <Field
          key={type}
          label={type}
          hint="What fits this rail, on any gun"
        >
          <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <Chips
                items={railings[type]}
                name={`rail-${type}`}
                placeholder="MyMod.Scope4x"
                suggestions={parts.allItems}
                onAdd={(v) => putRail(type, [...railings[type], v], 'Add a rail accessory')}
                onRemove={(v) => putRail(type, railings[type].filter((x) => x !== v), 'Remove a rail accessory')}
              />
            </div>
            <RemoveRow
              what={`the ${type} rail`}
              onClick={() => {
                const next = { ...railings };
                delete next[type];
                onRailings(next, 'Remove a rail');
              }}
            />
          </div>
        </Field>
      ))}

      <AddNamed
        label="Add a rail"
        placeholder="PicatinnyTop"
        suggestions={parts.partTypes}
        listId="parts-add-rail"
        disabledWhen={(v) => Object.prototype.hasOwnProperty.call(railings, v)}
        onAdd={(v) => onRailings({ ...railings, [v]: [] }, 'Add a rail')}
      />
    </Section>
  );
}

function Underbarrels({ entries, onChange }: {
  entries: UnderbarrelEntry[];
  onChange: (next: UnderbarrelEntry[], label: string) => void;
}) {
  const put = (i: number, patch: Partial<UnderbarrelEntry>, label: string) =>
    onChange(entries.map((e, j) => (j === i ? { ...e, ...patch } : e)), label);

  return (
    <Section
      label="Underbarrel weapons"
      summary={entries.length}
      defaultOpen={Boolean(entries.length)}
      what="A second weapon under the barrel, like a grenade launcher"
      effect="Its item script has to mark it as an underbarrel part, or it won't fit anything"
      field="Underbarrel.Register, PartType = Underbarrel"
    >
      {entries.length === 0 ? (
        <Empty>No underbarrel weapons yet.</Empty>
      ) : null}

      {entries.map((e, i) => (
        <div
          key={i}
          style={{
            background: 'var(--inset)', borderRadius: 7,
            padding: '9px 10px', display: 'flex', flexDirection: 'column', gap: 9,
          }}
        >
          <Field
            label="Fitted part"
            hint="The launcher part fitted to the gun"
            info={{
              what: 'The attachment the player fits',
              effect: 'Its item script has to mark it as an underbarrel part',
              field: 'attachmentType, PartType = Underbarrel or UnderbarrelIntegrated',
            }}
          >
            <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <SuggestField
                  value={e.attachmentType}
                  options={[]}
                  listId={L_PART_ITEMS}
                  placeholder="MyPack.M203"
                  invalid={!e.attachmentType.trim()}
                  onChange={(v) => put(i, { attachmentType: v }, 'Change the underbarrel part')}
                />
              </div>
              <RemoveRow what="this underbarrel" onClick={() => onChange(entries.filter((_, j) => j !== i), 'Remove an underbarrel')} />
            </div>
          </Field>

          <Field
            label="Fires as"
            hint="The weapon item used after switching"
            info={{
              what: 'What the underbarrel fires as',
              effect: 'Without it, switching does nothing.',
              field: 'underbarrelType',
            }}
          >
            <SuggestField
              value={e.underbarrelType}
              options={[]}
              listId={L_PART_ITEMS}
              placeholder="MyPack.M203Launcher"
              invalid={!e.underbarrelType.trim()}
              onChange={(v) => put(i, { underbarrelType: v }, 'Change the underbarrel weapon')}
            />
          </Field>

          <Field
            label="Look"
            info={{
              what: 'What the player holds after switching',
              effect: "Off keeps the main gun's model. On shows the underbarrel's own model.",
              field: 'model',
            }}
          >
            <Toggle
              checked={e.model === 'self'}
              label="Own model"
              onChange={(v) => put(i, { model: v ? 'self' : undefined }, 'Change what the underbarrel looks like')}
            />
          </Field>
        </div>
      ))}

      <AddRow
        label="Underbarrel"
        onClick={() => onChange([...entries, {
          attachmentType: '', underbarrelType: '',
        }], 'Add an underbarrel')}
      />
    </Section>
  );
}

function UniversalOutcomes({ guns, outcomes, parts, onChange }: {
  guns: Array<{ fullType: string; displayName: string }>;
  outcomes: Array<{ weaponType: string; genericItemType: string; outcomes: string[] }>;
  parts: { items: string[]; allItems: string[] };
  onChange: (next: Array<{ weaponType: string; genericItemType: string; outcomes: string[] }>, label: string) => void;
}) {
  const put = (row: (typeof outcomes)[number], patch: Partial<(typeof outcomes)[number]>, label: string) =>
    onChange(outcomes.map((o) => (o === row ? { ...o, ...patch } : o)), label);
  const gunOptions = (current: string) => [
    ...guns.map((g) => ({ value: g.fullType, label: g.displayName })),
    ...(current && !guns.some((g) => g.fullType === current) ? [{ value: current, label: current }] : []),
  ];

  return (
    <Section
      label="Generic parts"
      summary={outcomes.length}
      defaultOpen={Boolean(outcomes.length)}
      what="A generic part, like a universal scope, that swaps for the right part on each gun"
      effect="A gun without an entry won't take the generic part, and the game won't say why"
      field="UniversalAttachment.RegisterOutcomes"
    >
      {outcomes.length === 0 ? (
        <Empty>No generic parts yet.</Empty>
      ) : null}

      {outcomes.map((o, i) => (
        <div
          key={i}
          style={{
            background: 'var(--inset)', borderRadius: 7,
            padding: '9px 10px', display: 'flex', flexDirection: 'column', gap: 9,
          }}
        >
          <Field
            label="Carried part"
            hint="The generic item, same for every gun"
            info={{
              what: 'The item the player carries and fits',
              effect: 'Once it\'s fitted, it turns into the matching part below',
              field: 'genericItemType',
            }}
          >
            <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <SuggestField
                  value={o.genericItemType}
                  options={[]}
                  listId={L_PART_ITEMS}
                  placeholder="MyPack.AnyScope"
                  invalid={!o.genericItemType.trim()}
                  onChange={(v) => put(o, { genericItemType: v }, 'Change the generic part')}
                />
              </div>
              <RemoveRow what="this rule" onClick={() => onChange(outcomes.filter((x) => x !== o), 'Remove a fitting rule')} />
            </div>
          </Field>

          <Field label="On gun" info={{ what: 'The gun this outcome is for', effect: 'Each gun has its own list', field: 'weapon' }}>
            <SelectField
              value={o.weaponType}
              options={gunOptions(o.weaponType)}
              onChange={(v) => put(o, { weaponType: v }, 'Change which gun a generic part fits')}
            />
          </Field>

          <Field
            label="Turns into"
            hint="Usually one"
            info={{
              what: 'What the generic part swaps for on that gun',
              effect: 'Each gun has its own list',
              field: 'outcomes',
            }}
          >
            <Chips
              items={o.outcomes}
              name={`universal-outcomes-${i}`}
              placeholder="MyMod.Scope4x"
              suggestions={parts.allItems}
              onAdd={(v) => put(o, { outcomes: [...o.outcomes, v] }, 'Add an outcome')}
              onRemove={(v) => put(o, { outcomes: o.outcomes.filter((x) => x !== v) }, 'Remove an outcome')}
            />
          </Field>
        </div>
      ))}

      <AddRow
        label="Generic part"
        disabled={!guns.length}
        title={guns.length ? undefined : 'Add a gun first'}
        onClick={() => onChange(
          [...outcomes, { weaponType: guns[0].fullType, genericItemType: '', outcomes: [] }],
          'Add a fitting rule',
        )}
      />
    </Section>
  );
}

function AddNamed({ label, placeholder, suggestions, listId, disabledWhen, onAdd }: {
  label: string;
  placeholder: string;
  suggestions: string[];
  listId: string;
  disabledWhen: (v: string) => boolean;
  onAdd: (v: string) => void;
}) {
  const [draft, setDraft] = useState('');
  const v = draft.trim();
  const taken = v.length > 0 && disabledWhen(v);
  return (
    <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
      <input
        aria-label={label}
        value={draft}
        list={listId}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || !v || taken) return;
          e.preventDefault();
          onAdd(v);
          setDraft('');
        }}
        style={{ flex: 1, fontSize: 12, padding: '4px 7px', fontFamily: 'var(--mono)' }}
      />
      <datalist id={listId}>{suggestions.map((o) => <option key={o} value={o} />)}</datalist>
      <IconBtn
        icon="plus"
        title={taken ? 'Already there' : label}
        disabled={!v || taken}
        onClick={() => { onAdd(v); setDraft(''); }}
        size={28}
      />
    </div>
  );
}

const SOUND_SLOTS: Array<{ key: WeaponSoundKey; label: string; vanilla: string; match: string }> = [
  { key: 'swing', label: 'Firing', vanilla: 'M16Rifle', match: 'Shoot' },
  { key: 'click', label: 'Empty click', vanilla: 'M16RifleEmpty', match: 'Empty' },
  { key: 'rack', label: 'Racking', vanilla: 'M16RifleRack', match: 'Rack' },
  { key: 'shellFall', label: 'Casing drop', vanilla: 'ShellFall', match: 'ShellFall' },
  { key: 'impact', label: 'Hitting a target', vanilla: 'BulletHitBody', match: 'HitBody' },
  { key: 'break', label: 'Breaking', vanilla: 'BreakMetalItem', match: 'Break' },
  { key: 'doorHit', label: 'Hitting a door', vanilla: 'BulletHitDoor', match: 'HitDoor' },
  { key: 'hitFloor', label: 'Hitting the ground', vanilla: 'BulletHitGround', match: 'HitGround' },
  { key: 'bulletOut', label: 'Ejecting a round', vanilla: 'BulletOutOfMagazine', match: 'Magazine' },
];

const SUGGEST_LIMIT = 60;

export function SoundStation({ fullType, ws }: { fullType: string; ws?: Workspace | null }) {
  const { dispatch } = useProjectApi();
  const gun = useGun(fullType);
  const [soundError, setSoundError] = useState<string | null>(null);

  const sounds = useMemo(() => {
    if (!ws) return [];
    const sources = ws.index.sources.map((x: { id: string; isMod?: boolean; modName?: string }, index: number) => ({
      index, label: x.modName || (x.isMod ? x.id : 'Base game'), isMod: !!x.isMod,
    }));
    return buildSoundCatalogue(
      ws.index.scriptFiles as Array<{ rel: string; text: string; sourceIndex: number }>,
      sources,
    );
  }, [ws]);

  const family = gun?.name;

  if (!gun) return <Muted>Couldn't find this gun.</Muted>;

  const set = (key: WeaponSoundKey, v: string) =>
    dispatch(editPath(`Change the ${key} sound`, ['scripts', 'items', fullType, 'sounds', key], v || undefined));

  const own = async (slot: { key: WeaponSoundKey; match: string }, file: File) => {
    setSoundError(null);
    try {
      const imported = await importAssetFile(file);
      if (imported.record.kind !== 'sound') throw new AssetImportError(`"${file.name}" isn't a sound. Use an .ogg or .wav file.`);
      rememberImported(imported.record.sha256, imported.bytes);
      const id = `${gun.name}${slot.match}`;
      dispatch({
        label: 'Use my own sound',
        ops: [
          { op: 'set', path: ['assets', 'records', imported.record.id], value: imported.record },
          {
            op: 'set',
            path: ['scripts', 'sounds', id],
            value: { id, category: 'Weapon', clips: [{ assetId: imported.record.id, volume: 1, distanceMax: slot.key === 'swing' ? 100 : 20 }] },
          },
          { op: 'set', path: ['scripts', 'items', fullType, 'sounds', slot.key], value: id },
        ],
      });
    } catch (e) {
      setSoundError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <>
      {soundError ? <div style={{ fontSize: 12.5, color: 'var(--danger-soft)' }}>{soundError}</div> : null}

      {SOUND_SLOTS.slice(0, 3).map((s) => (
        <Field key={s.key} label={s.label}>
          <div style={{ display: 'flex', gap: 5, alignItems: 'flex-start' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <SoundPick slot={s} sounds={sounds} family={family} value={gun.sounds[s.key] ?? ''} onChange={(v) => set(s.key, v)} />
            </div>
            <OwnSound onFile={(f) => void own(s, f)} />
          </div>
        </Field>
      ))}

      <Section label="More sounds" defaultOpen={false}>
        {SOUND_SLOTS.slice(3).map((s) => (
          <Field key={s.key} label={s.label}>
            <SoundPick slot={s} sounds={sounds} family={family} value={gun.sounds[s.key] ?? ''} onChange={(v) => set(s.key, v)} />
          </Field>
        ))}
      </Section>
    </>
  );
}

export function TextStation({ fullType }: { fullType: string }) {
  const { dispatch, store } = useProjectApi();
  const gun = useGun(fullType);
  const languages = useProjectSelector(['i18n'], useCallback((p) => p.i18n.languages, []));
  const entries = useProjectSelector(
    ['i18n'],
    useCallback((p) => p.i18n.entries.ItemName?.[fullType] ?? {}, [fullType]),
  );

  if (!gun) return <Muted>Couldn't find this gun.</Muted>;

  const setName = (lang: string, v: string) =>
    dispatch(editPath('Change the name', ['i18n', 'entries', 'ItemName', fullType, lang], v));

  return (
    <>
      <Field
        label="Name"
        info={{
          what: 'The gun\'s name, shown everywhere in game',
          effect: 'Without one it shows its raw id, like MyMod.AK74. Add languages in Project settings.',
          field: 'ItemName.json',
        }}
      >
        <TextField
          value={gun.displayName}
          onChange={(v) => dispatch(renameItemPatch(store.get(), fullType, v))}
        />
      </Field>

      {languages.filter((l) => l !== 'EN').length ? (
        <Section label="Other languages" defaultOpen={false}>
          {languages.filter((l) => l !== 'EN').map((lang) => (
            <Field key={lang} label={lang}>
              <TextField
                value={entries[lang] ?? ''}
                placeholder={gun.displayName}
                onChange={(v) => setName(lang, v)}
              />
            </Field>
          ))}
        </Section>
      ) : null}
    </>
  );
}

export function LootStation({ fullType, onOpenTab }: { fullType: string; onOpenTab?: (tab: PackTabId) => void }) {
  return (
    <>
      <LootEditor item={fullType} />
      <LibraryLink text="You can set spawns for rounds, magazines and parts too." tab="loot" label="All loot spawns" onOpenTab={onOpenTab} />
    </>
  );
}

function OwnSound({ onFile }: { onFile: (f: File) => void }) {
  const pick = useRef<HTMLInputElement | null>(null);
  return (
    <>
      <IconBtn icon="upload" title="Use your own sound (.ogg, .wav)" onClick={() => pick.current?.click()} size={28} />
      <input ref={pick} type="file" accept=".ogg,.wav" style={{ display: 'none' }}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />
    </>
  );
}

function SoundPick({ slot, sounds, family, value, onChange }: {
  slot: { key: WeaponSoundKey; label: string; vanilla: string; match: string };
  sounds: SoundRef[];
  family?: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const options = useMemo(
    () => soundsForSlot(sounds, slot.match, family).slice(0, SUGGEST_LIMIT).map((s) => s.name),
    [sounds, slot.match, family],
  );
  return (
    <SuggestField
      value={value}
      onChange={onChange}
      placeholder={slot.vanilla}
      options={options}
      listId={`snd-${slot.key}`}
      note={sounds.length ? `Leave empty to use ${slot.vanilla}` : `Leave empty to use ${slot.vanilla}. Connect your game folder to browse sounds.`}
    />
  );
}
