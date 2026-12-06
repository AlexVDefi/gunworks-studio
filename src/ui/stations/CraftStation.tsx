import { useCallback, useState } from 'react';
import { useProjectApi, useProjectSelector } from '../../state/project-context';
import { editPath, type Patch } from '@core/model/patch';
import type { RecipeDef, RecipeInput } from '@core/model/project';
import {
  CRAFT_PERKS, CRAFT_PLACE_LABELS, TIMED_ACTIONS, craftableItems, starterRecipe,
} from '@core/model/craft';
import {
  AddRow, Chips, Empty, Field, NumField, RemoveButton, RemoveRow, Section, SelectField,
  Suggestions, SuggestField, TextField, Toggle,
} from '../controls';
import { Info } from '../Info';
import { LibraryLink } from './LibraryLink';
import type { PackTabId } from '@core/validate/stations-shared';

const recipePatch = (id: string, next: RecipeDef | undefined, label: string): Patch => (next
  ? editPath(label, ['scripts', 'recipes', id], next)
  : { label, ops: [{ op: 'delete', path: ['scripts', 'recipes', id] }] });

const L_ITEMS = 'craft-items';
const L_TAGS = 'craft-tags';

const COMMON_TAGS = [
  'base:screwdriver', 'base:hammer', 'base:clubhammer', 'base:sharpknife', 'base:saw',
  'base:wrench', 'base:pliers', 'base:file', 'base:chisel', 'base:scissors', 'base:drill',
  'base:tongs', 'base:welder', 'base:sandpaper',
];

export function CraftStation({ fullType, onOpenTab }: { fullType: string; onOpenTab?: (tab: PackTabId) => void }) {
  const { dispatch, store } = useProjectApi();

  const data = useProjectSelector(['scripts'], useCallback((p) => ({
    mine: Object.entries(p.scripts.recipes)
      .filter(([, r]) => r.outputs.some((o) => o.item === fullType))
      .sort((a, b) => a[1].name.localeCompare(b[1].name)),
    otherCount: Object.values(p.scripts.recipes)
      .filter((r) => !r.outputs.some((o) => o.item === fullType)).length,
    items: craftableItems(p),
    gunName: p.scripts.items[fullType]?.displayName || fullType,
  }), [fullType]));

  const write = (id: string, next: RecipeDef | undefined, label: string) =>
    dispatch(recipePatch(id, next, label));

  const add = () => {
    const r = starterRecipe(store.get(), fullType);
    write(r.id, r, `Add a recipe for ${data.gunName}`);
  };

  return (
    <>
      <Suggestions id={L_ITEMS} options={data.items} />
      <Suggestions id={L_TAGS} options={COMMON_TAGS} />

      {data.mine.length === 0 ? (
        <Empty>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            No recipe yet
            <Info
              what="How players build the gun"
              effect="Without one, players can only find it."
              field="craftRecipe"
            />
          </span>
        </Empty>
      ) : null}

      {data.mine.map(([id, r]) => (
        <RecipeEditor
          key={id}
          recipe={r}
          onChange={(next, label) => write(id, next, label)}
          onRemove={() => write(id, undefined, 'Remove a recipe')}
        />
      ))}

      <AddRow label={data.mine.length ? 'Add another recipe' : 'Add a recipe'} onClick={add} />

      <LibraryLink
        text={data.otherCount
          ? `Showing recipes for this gun. ${data.otherCount} more make other items.`
          : 'Showing recipes for this gun.'}
        tab="recipes"
        label="All recipes"
        onOpenTab={onOpenTab}
      />
    </>
  );
}

export function RecipesPanel() {
  const { dispatch, store } = useProjectApi();
  const data = useProjectSelector(['scripts'], useCallback((p) => ({
    all: Object.entries(p.scripts.recipes).sort((a, b) => a[1].name.localeCompare(b[1].name)),
    items: craftableItems(p),
    firstGun: Object.values(p.scripts.items).find((i) => i.kind === 'weapon')?.id ?? '',
  }), []));
  const write = (id: string, next: RecipeDef | undefined, label: string) =>
    dispatch(recipePatch(id, next, label));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Suggestions id={L_ITEMS} options={data.items} />
      <Suggestions id={L_TAGS} options={COMMON_TAGS} />
      {data.all.length === 0 ? <Empty>No recipes yet.</Empty> : null}
      {data.all.map(([id, r]) => (
        <RecipeEditor
          key={id}
          recipe={r}
          defaultOpen={!r.outputs.some((o) => o.item.trim())}
          onChange={(next, label) => write(id, next, label)}
          onRemove={() => write(id, undefined, 'Remove a recipe')}
        />
      ))}
      <AddRow label="Add a recipe" onClick={() => {
        const r = starterRecipe(store.get(), data.firstGun);
        write(r.id, r, 'Add a recipe');
      }} />
    </div>
  );
}

function RecipeEditor({ recipe, onChange, onRemove, defaultOpen = true }: {
  recipe: RecipeDef;
  onChange: (next: RecipeDef, label: string) => void;
  onRemove: () => void;
  defaultOpen?: boolean;
}) {
  const put = (patch: Partial<RecipeDef>, label: string) => onChange({ ...recipe, ...patch }, label);
  const out = recipe.outputs[0] ?? { item: '', count: 1 };
  const places = CRAFT_PLACE_LABELS.filter((p) => recipe.tags.includes(p.tag)).map((p) => p.label);
  const makes = out.item.trim() ? `makes ${out.item.split('.').pop()}` : 'makes nothing';

  return (
    <Section
      label={recipe.name || 'Unnamed recipe'}
      summary={`${makes}, ${places[0] ?? 'in no crafting menu yet'}`}
      defaultOpen={defaultOpen}
      what="One way to make an item"
      effect="If two recipes share a name, the game keeps only one"
      field="craftRecipe"
    >
      <Field
        label="Makes"
        hint="How many it makes, usually 1"
        info={{
          what: 'The item the craft makes',
          effect: 'Without one, the ingredients get used up and nothing is made',
          field: 'outputs',
        }}
      >
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <div style={{ width: 70, flexShrink: 0 }}>
            <NumField
              value={out.count}
              min={1}
              step={1}
              onChange={(n) => put({ outputs: [{ ...out, count: n }, ...recipe.outputs.slice(1)] }, 'Change how many it makes')}
            />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <SuggestField
              value={out.item}
              options={[]}
              listId={L_ITEMS}
              placeholder="MyMod.Rifle"
              invalid={!out.item.trim()}
              onChange={(v) => put({ outputs: [{ ...out, item: v }, ...recipe.outputs.slice(1)] }, 'Change what it makes')}
            />
          </div>
        </div>
      </Field>

      <Field
        label="Ingredients"
        hint="Players need every line. Any one item on a line will do."
        info={{
          what: 'Ingredients and tools',
          effect: "A tool that isn't marked as a tool gets used up on every craft",
          field: 'inputs',
        }}
      >
        <Inputs
          inputs={recipe.inputs}
          onChange={(inputs, label) => put({ inputs }, label)}
        />
      </Field>

      <Field
        label="Made at"
        hint="Pick at least one"
        warn={places.length ? null : "It won't show in any menu until you pick one"}
        info={{
          what: 'Which crafting menu shows it',
          effect: 'In hand works anywhere. A surface needs a table, and a workstation has to be built first.',
          field: 'Tags',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {CRAFT_PLACE_LABELS.map((p) => (
            <div key={p.tag} title={p.hint}>
              <Toggle
                checked={recipe.tags.includes(p.tag)}
                label={p.label}
                onChange={(on) => put({
                  tags: on ? [...recipe.tags, p.tag] : recipe.tags.filter((t) => t !== p.tag),
                }, on ? `Craft ${p.label.toLowerCase()}` : 'Stop crafting there')}
              />
            </div>
          ))}
        </div>
      </Field>

      <Section label="Naming and timing" defaultOpen={false}>
        <Field
          label="Recipe name"
          hint="Players don't see this"
          info={{
            what: 'The recipe\'s id in the game',
            effect: 'If another recipe has the same name, the game only keeps one',
            field: 'craftRecipe <name>',
          }}
        >
          <TextField
            mono
            value={recipe.name}
            placeholder="MyMod_MakeRifle"
            onChange={(v) => put({ name: v }, 'Rename the recipe')}
          />
        </Field>

        <Field
          label="Menu heading"
          hint="Its group in the crafting menu"
        >
          <TextField value={recipe.category ?? ''} placeholder="My Guns" onChange={(v) => put({ category: v || undefined }, 'Change the heading')} />
        </Field>

        <Field
          label="Time"
          hint="In ticks. Vanilla weapons take 150 to 550."
          info={{
            what: 'How long the craft runs',
            effect: 'A few hundred ticks is normal. Thousands is a very long wait.',
            field: 'time',
          }}
        >
          <NumField value={recipe.time ?? 500} min={1} step={50} onChange={(n) => put({ time: n }, 'Change the time')} />
        </Field>

        <Field label="Animation" hint="The Making animation works for most recipes">
          <SelectField
            value={(recipe.timedAction ?? 'Making') as (typeof TIMED_ACTIONS)[number]}
            options={TIMED_ACTIONS.map((t) => ({ value: t, label: t }))}
            onChange={(v) => put({ timedAction: v }, 'Change the animation')}
          />
        </Field>
      </Section>

      <Section label="Requirements" defaultOpen={false} summary={recipe.skill ? `${recipe.skill.perk} ${recipe.skill.level}` : 'anyone'}>
        <Field
          label="Skill needed"
          hint="Level 0 means anyone"
          info={{
            what: 'Skill level needed to craft it',
            effect: "A high level means players can't make it until late in the game",
            field: 'SkillRequired',
          }}
        >
          <PerkLevel
            perk={recipe.skill?.perk ?? ''}
            level={recipe.skill?.level ?? 0}
            onChange={(perk, level) => put({ skill: perk ? { perk, level } : undefined }, 'Change the skill needed')}
          />
        </Field>

        <Field label="Experience given" hint="Per craft">
          <PerkLevel
            perk={recipe.xpAward?.perk ?? ''}
            level={recipe.xpAward?.amount ?? 0}
            step={5}
            onChange={(perk, amount) => put({ xpAward: perk ? { perk, amount } : undefined }, 'Change the experience')}
          />
        </Field>

        <Field
          label="Learning"
          hint="Off means everyone knows it"
          info={{
            what: 'Learned from a magazine or by being taught',
            effect: "If this is on and there's no way to learn it, nobody can make it. Set an auto-learn level below to avoid that.",
            field: 'NeedToBeLearn',
          }}
        >
          <Toggle
            checked={recipe.needToBeLearn ?? false}
            label="Must be learned"
            onChange={(v) => put({ needToBeLearn: v }, 'Change whether it must be learned')}
          />
        </Field>

        {recipe.needToBeLearn ? (
          <Field label="Auto-learn at" hint="Players learn it when they reach this level. At 0 they need a magazine.">
            <PerkLevel
              perk={recipe.autoLearn?.[0]?.perk ?? ''}
              level={recipe.autoLearn?.[0]?.level ?? 0}
              onChange={(perk, level) => put({ autoLearn: perk ? [{ perk, level }] : [] }, "Change when it's learned")}
            />
          </Field>
        ) : null}
      </Section>

      <RemoveButton label="Remove this recipe" onClick={onRemove} />
    </Section>
  );
}

function PerkLevel({ perk, level, step = 1, onChange }: {
  perk: string; level: number; step?: number; onChange: (perk: string, level: number) => void;
}) {
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <SelectField
          label="Skill"
          value={perk}
          options={[{ value: '', label: 'No skill' }, ...CRAFT_PERKS.map((p) => ({ value: p as string, label: p }))]}
          onChange={(v) => onChange(v, level)}
        />
      </div>
      <div style={{ width: 74, flexShrink: 0 }}>
        <NumField label="Level" value={level} min={0} step={step} onChange={(n) => onChange(perk, n)} />
      </div>
    </div>
  );
}

function Inputs({ inputs, onChange }: {
  inputs: RecipeInput[];
  onChange: (next: RecipeInput[], label: string) => void;
}) {
  const put = (i: number, patch: Partial<RecipeInput>, label: string) =>
    onChange(inputs.map((x, j) => (j === i ? { ...x, ...patch } : x)), label);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
      {inputs.length === 0 ? (
        <Empty reassure={false}>No ingredients</Empty>
      ) : null}

      {inputs.map((input, i) => (
        <InputRow
          key={i}
          input={input}
          onChange={(patch, label) => put(i, patch, label)}
          onRemove={() => onChange(inputs.filter((_, j) => j !== i), 'Remove an ingredient')}
        />
      ))}

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <AddRow
          label="Add a material"
          onClick={() => onChange([...inputs, { count: 1, items: [] }], 'Add a material')}
        />
        <AddRow
          label="Add a tool"
          title="Players keep it after crafting"
          onClick={() => onChange(
            [...inputs, { count: 1, tags: [], keep: true, flags: ['MayDegradeLight'] }],
            'Add a tool',
          )}
        />
      </div>
    </div>
  );
}

function InputRow({ input, onChange, onRemove }: {
  input: RecipeInput;
  onChange: (patch: Partial<RecipeInput>, label: string) => void;
  onRemove: () => void;
}) {
  const byTag = Boolean(input.tags);
  const list = byTag ? (input.tags ?? []) : (input.items ?? []);
  const [mode, setMode] = useState<'items' | 'tags'>(byTag ? 'tags' : 'items');

  const empty = list.length === 0;

  return (
    <div style={{
      background: 'var(--inset)', borderRadius: 7,
      padding: '9px 10px', display: 'flex', flexDirection: 'column', gap: 7,
    }}>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <div style={{ width: 62, flexShrink: 0 }}>
          <NumField label="How many" value={input.count} min={1} step={1} onChange={(n) => onChange({ count: n }, 'Change how many')} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <SelectField
            label="Match by"
            value={mode}
            options={[
              { value: 'items' as const, label: 'Specific item' },
              { value: 'tags' as const, label: 'Any with tag' },
            ]}
            onChange={(v) => {
              setMode(v);
              onChange(v === 'tags' ? { tags: [], items: undefined } : { items: [], tags: undefined }, 'Change how it matches');
            }}
          />
        </div>
        <RemoveRow what="this ingredient" onClick={onRemove} />
      </div>

      <Chips
        items={list}
        name={`craft-in-${mode}`}
        label={mode === 'tags' ? 'Add a tag' : 'Add an item'}
        placeholder={mode === 'tags' ? 'base:screwdriver' : 'MyMod.GunParts'}
        suggestions={mode === 'tags' ? COMMON_TAGS : undefined}
        onAdd={(v) => onChange(mode === 'tags' ? { tags: [...list, v] } : { items: [...list, v] }, 'Add to an ingredient')}
        onRemove={(v) => onChange(
          mode === 'tags' ? { tags: list.filter((x) => x !== v) } : { items: list.filter((x) => x !== v) },
          'Remove from an ingredient',
        )}
      />

      {empty ? (
        <div style={{ fontSize: 11, color: 'var(--warn)', lineHeight: 1.5 }}>This line is empty, so the recipe can't be made</div>
      ) : null}

      <div title="Players keep it after crafting">
        <Toggle
          checked={Boolean(input.keep)}
          label="Tool (kept)"
          onChange={(v) => onChange({ keep: v }, v ? 'Keep the tool' : 'Use it up')}
        />
      </div>

      <Field
        label="Extras"
        hint="Engine flags. MayDegradeLight wears a tool a little each craft."
        info={{
          what: 'How this ingredient is treated',
          effect: "IsNotDull won't accept a blunt knife. InheritCondition gives the result the part's condition. MayDegradeLight wears the tool down a little.",
          field: 'flags[...]',
        }}
      >
        <Chips
          items={input.flags ?? []}
          name="craft-in-flags"
          placeholder="MayDegradeLight"
          suggestions={[
            'MayDegradeLight', 'MayDegrade', 'IsNotDull', 'SharpnessCheck', 'InheritCondition',
            'AllowDestroyedItem', 'NoBrokenItems', 'IsEmpty', 'Prop1', 'Prop2',
          ]}
          onAdd={(v) => onChange({ flags: [...(input.flags ?? []), v] }, 'Add a flag')}
          onRemove={(v) => onChange({ flags: (input.flags ?? []).filter((x) => x !== v) }, 'Remove a flag')}
        />
      </Field>
    </div>
  );
}
