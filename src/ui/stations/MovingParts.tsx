import { useCallback } from 'react';
import { useProjectApi, useProjectSelector } from '../../state/project-context';
import { foldPartPatch, foldableParts, removeFoldPatch } from '@core/model/folding';
import { isWeapon, type FoldingEntry, type IntegratedBayonetEntry, type StatModifier } from '@core/model/project';
import {
  AddRow, Chips, Field, Muted, RemoveButton, RemoveRow, Suggestions, SelectField,
  SuggestField,
} from '../controls';
import { StatModifiers } from '../StatModifiers';
import { useGunParts } from '../use-gun-parts';
import { humanName } from './spot-names';

const L_ITEMS = 'moving-items';
const L_MOUNTS = 'moving-mounts';
const L_MODELS = 'moving-models';
const WHOLE_GUN = '*gun';

export function MovingPartLists({ fullType }: { fullType: string }) {
  const parts = useGunParts(fullType);
  const items = useProjectSelector(['scripts', 'items'], useCallback((p) => Object.keys(p.scripts.items).sort(), []));
  const models = useProjectSelector(['scripts', 'models'], useCallback((p) => Object.keys(p.scripts.models).sort(), []));
  return (
    <>
      <Suggestions id={L_ITEMS} options={[...new Set([...items, ...parts.allItems])].sort()} />
      <Suggestions id={L_MOUNTS} options={parts.partTypes} />
      <Suggestions id={L_MODELS} options={models} />
    </>
  );
}

export function FoldingEditor({ gun, entry, active, kind, activeWord, otherWord, addLabel, blurb, onChange }: {
  gun: string;
  entry: FoldingEntry | undefined;
  active: 'folded' | 'deployed';
  kind: 'bipod' | 'stock';
  activeWord: string;
  otherWord: string;
  addLabel: string;
  blurb: string;
  onChange: (next: FoldingEntry | undefined, label: string) => void;
}) {
  const { store, dispatch } = useProjectApi();
  const choices = useProjectSelector(['scripts', 'items'], useCallback((p) => foldableParts(p, gun), [gun]));
  const gunModel = useProjectSelector(['scripts', 'items', gun], useCallback((p) => {
    const g = p.scripts.items[gun];
    return g && isWeapon(g) ? g.modelId : '';
  }, [gun]));

  if (!entry) {
    return (
      <>
        <AddRow
          label={kind === 'stock' ? 'Folding stock' : 'Bipod'}
          title={blurb}
          onClick={() => onChange({ initialState: kind === 'stock' ? 'deployed' : 'folded', modifiers: { folded: [], deployed: [] } }, addLabel)}
        />
      </>
    );
  }

  const put = (patch: Partial<FoldingEntry>, label: string) => onChange({ ...entry, ...patch }, label);
  const moving = entry.attachments?.deployed ?? (entry.models ? WHOLE_GUN : '');
  const mount = choices.find((c) => c.item === entry.attachments?.deployed)?.mount;
  const missingModel = Boolean(entry.models) && (!entry.models?.folded?.trim() || !entry.models?.deployed?.trim());

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
      <Field
        label="What moves"
        hint={choices.length ? undefined : "Add one of the pack's own parts to a spot first"}
        info={{
          what: `A part that moves, or a second model of the whole gun`,
          effect: 'A moving part needs one model and two mounts. A whole-gun swap needs two full gun models.',
          field: 'attachments / models',
        }}
      >
        <SelectField
          value={moving}
          options={[
            ...(moving ? [] : [{ value: '', label: 'Choose what moves' }]),
            ...choices.map((c) => ({ value: c.item, label: `${c.label} (${c.mount} mount)` })),
            { value: WHOLE_GUN, label: 'The whole gun (second model)' },
          ]}
          onChange={(v) => {
            if (v === WHOLE_GUN) put({ attachments: undefined, models: { folded: '', deployed: gunModel } }, 'Fold by changing the gun model');
            else if (v) { const patch = foldPartPatch(store.get(), gun, kind, v); if (patch) dispatch(patch); }
          }}
        />
      </Field>

      {entry.attachments && mount ? (
        <Muted>The folded position uses its own spot, {humanName(`${mount}_folded`)}. Place the part there as well.</Muted>
      ) : null}

      {entry.models ? (
        <Field
          label="Gun models"
          hint="Both must be full gun models"
          warn={missingModel ? 'One position has no model, so the gun is invisible in that position.' : null}
          info={{
            what: 'The whole gun model for each position',
            effect: 'Folding swaps the whole model.',
            field: 'models.folded / models.deployed',
          }}
        >
          <div style={{ display: 'flex', gap: 6 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <SuggestField
                value={entry.models.folded}
                options={[]}
                listId={L_MODELS}
                placeholder="Folded model"
                invalid={!entry.models.folded.trim()}
                onChange={(v) => put({ models: { folded: v, deployed: entry.models?.deployed ?? '' } }, 'Change the folded model')}
              />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <SuggestField
                value={entry.models.deployed}
                options={[]}
                listId={L_MODELS}
                placeholder={kind === 'stock' ? 'Extended model' : 'Deployed model'}
                invalid={!entry.models.deployed.trim()}
                onChange={(v) => put({ models: { folded: entry.models?.folded ?? '', deployed: v } }, 'Change the deployed model')}
              />
            </div>
          </div>
        </Field>
      ) : null}

      <Field
        label="Starts folded"
        hint="When the gun spawns"
        info={{
          what: 'Starting position',
          effect: 'The player can change it in game.',
          field: 'initialState',
        }}
      >
        <SelectField
          value={entry.initialState}
          options={[{ value: 'folded', label: 'Yes, folded away' }, { value: 'deployed', label: kind === 'stock' ? 'No, extended' : 'No, deployed' }]}
          onChange={(v) => put({ initialState: v }, 'Change the starting position')}
        />
      </Field>

      <Field
        label={`While ${activeWord}`}
        hint={`These stop applying when it's ${otherWord}`}
        info={{
          what: `Stat changes while ${activeWord}`,
          field: `modifiers.${active}`,
        }}
      >
        <StatModifiers
          mods={entry.modifiers[active]}
          onChange={(mods: StatModifier[], label) => put({
            modifiers: { ...entry.modifiers, [active]: mods } as FoldingEntry['modifiers'],
          }, label)}
        />
      </Field>

      <RemoveButton
        label={`Remove ${kind}`}
        onClick={() => { const patch = removeFoldPatch(store.get(), gun, kind); if (patch) dispatch(patch); }}
      />
    </div>
  );
}

export function BayonetEditor({ fullType, bayonets, mountedHere, parts, write }: {
  fullType: string;
  bayonets: {
    mountable: Record<string, string[]>;
    knives: Array<{ knifeType: string; bayonetType: string; spearType: string }>;
    integrated: Record<string, IntegratedBayonetEntry>;
    exclusives: Array<[string, string]>;
  };
  mountedHere: string[];
  parts: { partTypes: string[] };
  write: (path: Array<string | number>, value: unknown, label: string) => void;
}) {
  const integrated = bayonets.integrated[fullType];

  const setMounted = (types: string[], label: string) => {
    const next: Record<string, string[]> = {};
    for (const [type, weapons] of Object.entries(bayonets.mountable)) {
      const keep = weapons.filter((w) => w !== fullType);
      if (keep.length) next[type] = keep;
    }
    for (const type of types) next[type] = [...(next[type] ?? []), fullType].sort();
    write(['bayonets', 'mountable'], next, label);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <Field
        label="Accepted bayonets"
        hint="Add a mount type. Every bayonet of that type will fit."
        info={{
          what: 'Bayonets that fit this gun',
          effect: "Bayonets that aren't listed here can't be fitted.",
          field: 'Bayonet.RegisterMountableWeapon',
        }}
      >
        <Chips
          items={mountedHere}
          name="bayonet-mountable"
          placeholder="MyModBayonet"
          suggestions={[...new Set([...Object.keys(bayonets.mountable), ...parts.partTypes])].sort()}
          onAdd={(v) => setMounted([...mountedHere, v], 'Let this gun take a bayonet')}
          onRemove={(v) => setMounted(mountedHere.filter((x) => x !== v), 'Stop this gun taking a bayonet')}
        />
      </Field>

      <Field
        label="Built-in blade"
        hint="A blade that folds out of the gun"
        info={{
          what: 'A bayonet the gun always has',
          effect: 'It still needs a spear item to stab with.',
          field: 'Bayonet.RegisterIntegratedBayonet',
        }}
      >
        {integrated ? (
          <IntegratedEditor
            entry={integrated}
            onChange={(next, label) => write(['bayonets', 'integrated', fullType], next, label)}
          />
        ) : (
          <AddRow
            label="Add"
            title="Add a built-in blade"
            onClick={() => write(['bayonets', 'integrated', fullType], { initialState: 'folded' }, 'Add a built-in bayonet')}
          />
        )}
      </Field>

      <Field
        label="Bayonet knives"
        hint="Shared by every gun that takes that bayonet type"
        info={{
          what: 'A knife the player can fit as a bayonet',
          effect: "It can't be fitted unless all three are set.",
          field: 'Bayonet.RegisterBayonetKnife',
        }}
      >
        <KnifeRows
          knives={bayonets.knives}
          onChange={(next, label) => write(['bayonets', 'knives'], next, label)}
        />
      </Field>
    </div>
  );
}

function IntegratedEditor({ entry, onChange }: {
  entry: IntegratedBayonetEntry;
  onChange: (next: IntegratedBayonetEntry | undefined, label: string) => void;
}) {
  const put = (patch: Partial<IntegratedBayonetEntry>, label: string) => onChange({ ...entry, ...patch }, label);
  const att = entry.attachments;
  const setAtt = (patch: Partial<NonNullable<IntegratedBayonetEntry['attachments']>>, label: string) =>
    put({ attachments: { partType: att?.partType ?? '', folded: att?.folded ?? '', deployed: att?.deployed ?? '', ...patch } }, label);

  return (
    <div style={{
      background: 'var(--inset)', borderRadius: 6,
      padding: '9px 10px', display: 'flex', flexDirection: 'column', gap: 9,
    }}>
      <Field label="Mount" hint="One of this gun's mount types">
        <SuggestField
          value={att?.partType ?? ''}
          options={[]}
          listId={L_MOUNTS}
          placeholder="Bayonet"
          onChange={(v) => setAtt({ partType: v }, 'Change the mount')}
        />
      </Field>

      <Field
        label="Part items"
        hint="One part item per position"
      >
        <div style={{ display: 'flex', gap: 6 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <SuggestField
              value={att?.folded ?? ''}
              options={[]}
              listId={L_ITEMS}
              placeholder="Folded item"
              onChange={(v) => setAtt({ folded: v }, 'Change the folded part')}
            />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <SuggestField
              value={att?.deployed ?? ''}
              options={[]}
              listId={L_ITEMS}
              placeholder="Out item"
              onChange={(v) => setAtt({ deployed: v }, 'Change the deployed part')}
            />
          </div>
        </div>
      </Field>

      <Field label="Models" note="Set both, or the blade is invisible">
        <div style={{ display: 'flex', gap: 6 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <SuggestField
              value={entry.models?.folded ?? ''}
              options={[]}
              listId={L_MODELS}
              placeholder="Folded model"
              onChange={(v) => put({ models: { folded: v, deployed: entry.models?.deployed ?? '' } }, 'Change the folded model')}
            />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <SuggestField
              value={entry.models?.deployed ?? ''}
              options={[]}
              listId={L_MODELS}
              placeholder="Out model"
              onChange={(v) => put({ models: { folded: entry.models?.folded ?? '', deployed: v } }, 'Change the deployed model')}
            />
          </div>
        </div>
      </Field>

      <Field
        label="Stabs as"
        hint="Stabbing with the bayonet uses this spear"
        info={{
          what: 'Spear item',
          effect: 'Without it the blade is only for show.',
          field: 'spearType',
        }}
      >
        <SuggestField
          value={entry.spearType ?? ''}
          options={[]}
          listId={L_ITEMS}
          placeholder="MyMod.RifleSpear"
          invalid={!entry.spearType?.trim()}
          onChange={(v) => put({ spearType: v.trim() || undefined }, 'Change the spear')}
        />
      </Field>

      <Field label="Starts folded" hint="When the gun spawns">
        <SelectField
          value={entry.initialState ?? 'folded'}
          options={[{ value: 'folded' as const, label: 'Yes, folded away' }, { value: 'deployed' as const, label: 'No, out' }]}
          onChange={(v) => put({ initialState: v }, 'Change the starting position')}
        />
      </Field>

      <RemoveButton label="Remove the blade" onClick={() => onChange(undefined, 'Remove the built-in bayonet')} />
    </div>
  );
}

function KnifeRows({ knives, onChange }: {
  knives: Array<{ knifeType: string; bayonetType: string; spearType: string }>;
  onChange: (next: Array<{ knifeType: string; bayonetType: string; spearType: string }>, label: string) => void;
}) {
  const put = (i: number, patch: Partial<(typeof knives)[number]>) =>
    onChange(knives.map((k, j) => (j === i ? { ...k, ...patch } : k)), 'Change a bayonet knife');

  const COLS: Array<{ key: keyof (typeof knives)[number]; head: string; placeholder: string }> = [
    { key: 'knifeType', head: 'Knife',placeholder: 'Base.HuntingKnife' },
    { key: 'bayonetType', head: 'Becomes', placeholder: 'MyMod.KnifeBayonet' },
    { key: 'spearType', head: 'Stabs as', placeholder: 'MyMod.KnifeSpear' },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {knives.length ? (
        <div style={{ display: 'flex', gap: 5, fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)' }}>
          {COLS.map((c) => <div key={c.key} style={{ flex: 1, minWidth: 0 }}>{c.head}</div>)}
          <div style={{ width: 22, flexShrink: 0 }} />
        </div>
      ) : null}

      {knives.map((k, i) => (
        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          {COLS.map((c) => (
            <div key={c.key} style={{ flex: 1, minWidth: 0 }}>
              <SuggestField
                label={c.head}
                value={k[c.key]}
                options={[]}
                listId={L_ITEMS}
                placeholder={c.placeholder}
                invalid={!k[c.key].trim()}
                onChange={(v) => put(i, { [c.key]: v })}
              />
            </div>
          ))}
          <RemoveRow what="this knife" onClick={() => onChange(knives.filter((_, j) => j !== i), 'Remove a bayonet knife')} />
        </div>
      ))}

      <AddRow
        label="Knife"
        onClick={() => onChange([...knives, { knifeType: '', bayonetType: '', spearType: '' }], 'Add a bayonet knife')}
      />
    </div>
  );
}
