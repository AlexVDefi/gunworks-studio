import { useCallback } from 'react';
import { useProjectApi, useProjectSelector } from '../../state/project-context';
import { editPath } from '@core/model/patch';
import type { RequiredAttachmentRule } from '@core/model/project';
import { AddRow, Chips, Empty, Field, RemoveRow, Section, Suggestions, SuggestField } from '../controls';
import { useGunParts } from '../use-gun-parts';

export function RulesStation({ fullType = '' }: { fullType?: string }) {
  const { dispatch } = useProjectApi();
  const parts = useGunParts(fullType);
  const suggest = parts.allItems.length ? parts.allItems : parts.items;

  const gw = useProjectSelector(['gunworks'], useCallback((p) => ({
    required: p.gunworks.requiredAttachments,
    exclusives: p.gunworks.upgradeExclusives,
    dynamic: p.gunworks.dynamicPairs,
    preventRemoval: p.gunworks.preventRemoval,
    railExclusives: p.gunworks.railing.exclusives,
  }), []));

  const write = (path: string[], value: unknown, label: string) =>
    dispatch(editPath(label, ['gunworks', ...path], value));

  const exclusiveCount = gw.exclusives.length + gw.railExclusives.length;

  return (
    <>
      <Suggestions id="rules-parts" options={suggest} />

      <Section
        label="Fit order"
        summary={gw.required.length}
        defaultOpen={Boolean(gw.required.length)}
        what="A part that needs another fitted first, like a sight on its rail"
        effect="This applies to every gun. If the part it needs isn't in the project, it can't be fitted at all."
        field="RequiredAttachment.RegisterRequired"
      >
        {gw.required.length === 0 ? (
          <Empty>No rules yet.</Empty>
        ) : null}
        <RequiredRules
          rules={gw.required}
          suggestions={suggest}
          onChange={(next, label) => write(['requiredAttachments'], next, label)}
        />
      </Section>

      <Section
        label="Can't fit together"
        summary={exclusiveCount}
        defaultOpen={Boolean(exclusiveCount)}
        what="Fitting one takes the other off, like two barrels"
        effect="This applies to every gun. Without the rule, both can go on and one of them overrides the other."
        field="UpgradeExclusives.SetExclusives, Railing.SetExclusives"
      >
        {exclusiveCount === 0 ? (
          <Empty>No rules yet.</Empty>
        ) : null}

        <Field
          label="Any two parts"
          hint="Pick parts, or a mount type to cover every part of that type"
          info={{
            what: "Two parts, or mount kinds, that can't both be fitted",
            effect: 'It works both ways, so you only need to add it once',
            field: 'UpgradeExclusives.SetExclusives',
          }}
        >
          <PairRows
            pairs={gw.exclusives}
            listId="rules-parts"
            middle="rules out"
            aPlaceholder="MyMod.LongBarrel"
            bPlaceholder="MyMod.ShortBarrel"
            what="this rule"
            addLabel="Pair"
            onChange={(next, label) => write(['upgradeExclusives'], next, label)}
          />
        </Field>

        <Field
          label="Rail accessories"
          hint="Same as above, for rail accessories"
          info={{
            what: "Two rail accessories that can't share a rail",
            effect: 'Rail accessories go in this separate list',
            field: 'Railing.SetExclusives',
          }}
        >
          <PairRows
            pairs={gw.railExclusives}
            listId="rules-parts"
            middle="rules out"
            aPlaceholder="MyMod.BigScope"
            bPlaceholder="MyMod.Laser"
            what="this rail rule"
            addLabel="Pair"
            onChange={(next, label) => write(['railing', 'exclusives'], next, label)}
          />
        </Field>
      </Section>

      <Section
        label="Swappable pair"
        summary={gw.dynamic.length}
        defaultOpen={Boolean(gw.dynamic.length)}
        what="Fit either and it replaces the other"
        effect="Use it for a part with two forms, like a folding stock. This applies to every gun."
        field="DynamicAttachment.RegisterPair"
      >
        {gw.dynamic.length === 0 ? (
          <Empty>Nothing swaps.</Empty>
        ) : null}
        <PairRows
          pairs={gw.dynamic}
          listId="rules-parts"
          middle="swaps with"
          aPlaceholder="MyMod.StockExtended"
          bPlaceholder="MyMod.StockFolded"
          what="this pairing"
          addLabel="Pair"
          onChange={(next, label) => write(['dynamicPairs'], next, label)}
        />
      </Section>

      <Section
        label="Not removable"
        summary={gw.preventRemoval.length}
        defaultOpen={Boolean(gw.preventRemoval.length)}
        what="The part can't be taken off"
        effect="Use it for built-in parts like an integrated scope. This applies to every gun."
        field="PreventRemoval.Register"
      >
        {gw.preventRemoval.length === 0 ? (
          <Empty>Every part can be taken off.</Empty>
        ) : null}
        <Chips
          items={gw.preventRemoval}
          label="Add a fixed part"
          name="prevent-removal"
          placeholder="MyMod.IntegratedScope"
          suggestions={suggest}
          onAdd={(v) => write(['preventRemoval'], [...gw.preventRemoval, v], 'Make a part fixed')}
          onRemove={(v) => write(['preventRemoval'], gw.preventRemoval.filter((x) => x !== v), 'Make a part removable')}
        />
      </Section>
    </>
  );
}

function PairRows({ pairs, listId, middle, aPlaceholder, bPlaceholder, what, addLabel, onChange }: {
  pairs: Array<[string, string]>;
  listId: string;
  middle: string;
  aPlaceholder: string;
  bPlaceholder: string;
  what: string;
  addLabel: string;
  onChange: (next: Array<[string, string]>, label: string) => void;
}) {
  const put = (i: number, half: 0 | 1, v: string) => onChange(
    pairs.map((p, j) => (j === i ? (half === 0 ? [v, p[1]] : [p[0], v]) as [string, string] : p)),
    'Change a rule',
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {pairs.map((p, i) => {
        const blank = !p[0].trim() || !p[1].trim();
        return (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <SuggestField
                label="This part"
                value={p[0]}
                options={[]}
                listId={listId}
                placeholder={aPlaceholder}
                invalid={blank && Boolean(p[1].trim())}
                onChange={(v) => put(i, 0, v)}
              />
            </div>
            <span style={{ fontSize: 11, color: 'var(--muted)', flexShrink: 0 }}>{middle}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <SuggestField
                label={`The part it ${middle}`}
                value={p[1]}
                options={[]}
                listId={listId}
                placeholder={bPlaceholder}
                invalid={blank && Boolean(p[0].trim())}
                onChange={(v) => put(i, 1, v)}
              />
            </div>
            <RemoveRow what={what} onClick={() => onChange(pairs.filter((_, j) => j !== i), 'Remove a rule')} />
          </div>
        );
      })}
      <AddRow label={addLabel} onClick={() => onChange([...pairs, ['', '']], 'Add a rule')} />
    </div>
  );
}

function RequiredRules({ rules, suggestions, onChange }: {
  rules: RequiredAttachmentRule[];
  suggestions: string[];
  onChange: (next: RequiredAttachmentRule[], label: string) => void;
}) {
  const put = (i: number, rule: RequiredAttachmentRule, label: string) =>
    onChange(rules.map((r, j) => (j === i ? rule : r)), label);

  const asObject = (p: RequiredAttachmentRule['parents']) =>
    (Array.isArray(p) ? { any: p, all: [] as string[] } : { any: p.any ?? [], all: p.all ?? [] });

  const narrow = (all: string[], any: string[]): RequiredAttachmentRule['parents'] =>
    (all.length ? { all, any: any.length ? any : undefined } : any);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {rules.map((r, i) => {
        const { all, any } = asObject(r.parents);
        const name = r.childType.trim().split('.').pop() || 'This part';
        return (
          <div
            key={i}
            style={{
              background: 'var(--inset)', borderRadius: 7,
              padding: '9px 10px', display: 'flex', flexDirection: 'column', gap: 8,
            }}
          >
            <Field label="Part" hint="Can't be fitted until the parts below are on">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <SuggestField
                    value={r.childType}
                    options={[]}
                    listId="rules-parts"
                    placeholder="MyMod.Scope4x"
                    invalid={!r.childType.trim()}
                    onChange={(v) => put(i, { ...r, childType: v }, 'Change the part')}
                  />
                </div>
                <RemoveRow what="this rule" onClick={() => onChange(rules.filter((_, j) => j !== i), 'Remove a rule')} />
              </div>
            </Field>

            <Field
              label="Needs any of"
              hint={`${name} fits once one of these is on`}
              info={{
                what: 'One is enough',
                effect: "If both lists are empty, it doesn't need anything",
                field: 'RegisterRequired(child, { ... })',
              }}
            >
              <Chips
                items={any}
                name={`required-any-${i}`}
                suggestions={suggestions}
                placeholder="MyMod.RailTop"
                onAdd={(v) => put(i, { ...r, parents: narrow(all, [...any, v]) }, 'Add a requirement')}
                onRemove={(v) => put(i, { ...r, parents: narrow(all, any.filter((x) => x !== v)) }, 'Remove a requirement')}
              />
            </Field>

            <Field
              label="Needs all of"
              hint="Every one must be fitted first"
              info={{
                what: 'Every part listed must be on the gun',
                effect: 'If both lists are filled in, it needs all of these plus one from the other list',
                field: 'RegisterRequired(child, { all = ..., any = ... })',
              }}
            >
              <Chips
                items={all}
                name={`required-all-${i}`}
                suggestions={suggestions}
                placeholder="MyMod.RailSide"
                onAdd={(v) => put(i, { ...r, parents: narrow([...all, v], any) }, 'Add a requirement')}
                onRemove={(v) => put(i, { ...r, parents: narrow(all.filter((x) => x !== v), any) }, 'Remove a requirement')}
              />
            </Field>
          </div>
        );
      })}

      <AddRow label="Rule" onClick={() => onChange([...rules, { childType: '', parents: [] }], 'Add a rule')} />
    </div>
  );
}
