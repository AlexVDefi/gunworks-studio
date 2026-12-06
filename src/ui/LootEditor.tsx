import { useCallback, useMemo, useState } from 'react';
import { useProjectApi, useProjectSelector } from '../state/project-context';
import { useGameItemKinds, useGameLoot } from '../state/game-loot';
import { Field, Muted, NumField, SelectField, SuggestField } from './controls';
import { Icon, IconBtn } from './icons';
import { Info } from './Info';
import {
  RARITY, containerSummary, lootModels, lootOf, lootTable, luaSpawnText, rankLootModels, setLoot, spotsLike, suggestTwin,
} from '@core/world/loot';
import type { ItemKind, LootSpot } from '@core/model/project';
import { isCompanionItem } from '@core/model/folding';
import { lootFullType } from '@core/lua/distribution-sandbox';

const CAP = 60;
const GUNNY = /gun|ammo|army|police|hunting|military|crate|garage|tool/i;

const bare = (it: string) => it.replace(/^Base\./, '');
const PLACEHOLDER: Partial<Record<ItemKind, string>> = { magazine: '9mmClip', ammo: 'Bullets9mmBox' };

const GROUPS: Array<{ label: string; kinds: string[] }> = [
  { label: 'Guns', kinds: ['weapon'] },
  { label: 'Ammunition and magazines', kinds: ['ammo', 'magazine'] },
  { label: 'Parts', kinds: ['weaponPart'] },
  { label: 'Everything else', kinds: ['generic'] },
];

function useLootItems() {
  const ops = useProjectSelector(['world'], useCallback((p) => p.world.distribution, []));
  const items = useProjectSelector(['scripts', 'items'], useCallback((p) => Object.values(p.scripts.items)
    .filter((i) => !i.raw.Hidden?.some((v) => String(v).toLowerCase() === 'true') && !isCompanionItem(p, i.id))
    .map((i) => ({ id: i.id, name: i.displayName || i.name, kind: i.kind })), []));
  const byLua = useProjectSelector(['world'], useCallback((p) => p.world.luaSpawns, []));
  const count = useCallback((id: string) => lootOf(ops, id).length, [ops]);
  const spawns = useCallback((id: string) => count(id) > 0 || !!byLua?.[id], [count, byLua]);
  return { items, count, spawns, placed: items.filter((i) => spawns(i.id)).length };
}

export function useLootCoverage(): { placed: number; total: number } {
  const { items, placed } = useLootItems();
  return { placed, total: items.length };
}

export function LootList() {
  const { items, count, spawns, placed } = useLootItems();
  const [open, setOpen] = useState<string | null>(null);
  const [onlyMissing, setOnlyMissing] = useState(false);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12.5 }}>
        <span style={{ flex: 1, color: 'var(--muted)' }}>{placed} of {items.length} items spawn.</span>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />
          Only items that don't spawn
        </label>
      </div>
      {GROUPS.map((g) => {
        const rows = items
          .filter((i) => (g.kinds.includes(i.kind) || (g.label === 'Everything else' && !GROUPS.some((x) => x.kinds.includes(i.kind)))))
          .filter((i) => !onlyMissing || !spawns(i.id))
          .sort((a, b) => a.name.localeCompare(b.name));
        if (!rows.length) return null;
        return (
          <div key={g.label}>
            <div className="seclabel" style={{ margin: '4px 0 6px' }}>{g.label}</div>
            {rows.map((r) => {
              const n = count(r.id);
              const isOpen = open === r.id;
              return (
                <div key={r.id} style={{ borderTop: '1px solid var(--line)' }}>
                  <button
                    onClick={() => setOpen(isOpen ? null : r.id)}
                    style={{
                      all: 'unset', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8,
                      width: '100%', padding: '7px 2px', fontSize: 12.5, boxSizing: 'border-box',
                    }}
                  >
                    <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {r.name} <span style={{ color: 'var(--muted)', fontFamily: 'var(--mono)', fontSize: 11 }}>{r.id}</span>
                    </span>
                    <span style={{ fontSize: 11.5, color: spawns(r.id) ? 'var(--muted)' : 'var(--warn)' }}>
                      {n ? `${n} container${n === 1 ? '' : 's'}` : spawns(r.id) ? 'from Lua' : "doesn't spawn"}
                    </span>
                    <Icon name={isOpen ? 'down' : 'right'} size={13} style={{ color: 'var(--muted)' }} />
                  </button>
                  {isOpen ? <div style={{ padding: '4px 2px 12px' }}><LootEditor item={r.id} /></div> : null}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

export function LootEditor({ item }: { item: string }) {
  const { store, dispatch } = useProjectApi();
  const containers = useGameLoot();
  const ops = useProjectSelector(['world'], useCallback((p) => p.world.distribution, []));
  const spots = useMemo(() => lootOf(ops, item), [ops, item]);
  const byLua = luaSpawnText(useProjectSelector(['world'], useCallback((p) => p.world.luaSpawns?.[item], [item])));
  const twin = useMemo(
    () => (containers ? suggestTwin(store.get(), containers, item) : null),
    [containers, store, item],
  );
  const [model, setModel] = useState('');
  const [rarity, setRarity] = useState('0.5');
  const [adding, setAdding] = useState('');

  const write = (next: LootSpot[], label: string) => dispatch(setLoot(store.get(), item, next, label));
  const placedHere = useMemo(
    () => [...new Set([...lootTable(ops).values()].flatMap((m) => [...m.keys()]))].filter((i) => i !== item).sort(),
    [ops, item],
  );
  const typed = model.trim();
  const like = !typed ? twin ?? ''
    : placedHere.find((i) => i === typed || i.split('.').pop() === typed) ?? lootFullType(typed);
  const copied = like ? spotsLike(containers ?? {}, ops, like, Number(rarity)) : [];

  const names = useMemo(() => Object.keys(containers ?? {}).sort(), [containers]);
  const containerOptions = (typed: string) => {
    const t = typed.trim().toLowerCase();
    const pool = t ? names.filter((n) => n.toLowerCase().includes(t)) : names.filter((n) => GUNNY.test(n));
    return pool.slice(0, CAP);
  };
  const models = useMemo(() => (containers ? lootModels(containers) : []), [containers]);
  const gameKinds = useGameItemKinds();
  const kinds = useProjectSelector(['scripts', 'items'], useCallback((p) => {
    const out: Record<string, ItemKind> = {};
    for (const i of Object.values(p.scripts.items)) out[i.id] = i.kind;
    return out;
  }, []));
  const ranked = useMemo(
    () => rankLootModels(kinds[item], [...placedHere, ...models], (id) => kinds[id] ?? gameKinds[id]),
    [kinds, gameKinds, item, placedHere, models],
  );
  const modelOptions = useMemo(() => {
    const t = model.trim().toLowerCase();
    const all = ranked;
    return (t ? all.filter((m) => m.toLowerCase().includes(t)) : all).slice(0, CAP);
  }, [ranked, model]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {byLua ? <Muted>{byLua} Containers you add here spawn it too.</Muted> : null}
      {containers || placedHere.length ? (
        <div style={{
          background: 'var(--inset)', borderRadius: 7,
          padding: '10px 11px', display: 'flex', flexDirection: 'column', gap: 8,
        }}>
          <div className="seclabel" style={{ margin: 0 }}>
            Copy spawns
            <Info what="Spawn in the same containers as another item" effect="Pick an item from the game or this project" />
          </div>
          <SuggestField
            value={model}
            onChange={setModel}
            label="Item to copy spawns from"
            placeholder={twin ? bare(twin) : PLACEHOLDER[kinds[item]] ?? 'Shotgun'}
            options={modelOptions}
            listId={`loot-models-${item}`}
          />
          <SelectField
            value={rarity}
            label="How often, compared with it"
            options={RARITY.map((r) => ({ value: String(r.scale), label: r.label }))}
            onChange={setRarity}
          />
          {like ? (
            <Muted>
              {copied.length
                ? `${bare(like)} spawns in ${copied.length} container${copied.length === 1 ? '' : 's'}.`
                : `${bare(like)} doesn't spawn anywhere.`}
            </Muted>
          ) : null}
          <button
            className="ibtn"
            style={{ fontSize: 12, padding: '5px 11px', alignSelf: 'flex-start' }}
            disabled={!copied.length}
            title={spots.length ? 'Replace current spawns' : undefined}
            onClick={() => write(copied, `Spawn it like the ${bare(like)}`)}
          ><Icon name={spots.length ? 'refresh' : 'copy'} />{spots.length ? 'Replace with these' : 'Use these containers'}</button>
        </div>
      ) : (
        <Muted>Connect your game folder to copy spawns.</Muted>
      )}

      {spots.length ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {spots.map((s, i) => {
            const known = !containers || Boolean(containers[s.container]);
            const summary = known && containers ? containerSummary(containers, s.container, like || undefined) : null;
            return (
              <div key={s.container} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 74px 22px', gap: 6, alignItems: 'center' }}>
                  <span title={summary ?? undefined} style={{
                    fontFamily: 'var(--mono)', fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis',
                    color: known ? undefined : 'var(--warn)',
                  }}>{s.container}</span>
                  <NumField
                    label={`How often it spawns in ${s.container}`}
                    value={s.weight}
                    step={0.5}
                    min={0}
                    onChange={(n) => write(spots.map((x, j) => (j === i ? { ...x, weight: n } : x)), 'Change how often it spawns')}
                  />
                  <IconBtn
                    icon="x"
                    danger
                    title="Remove container"
                    size={20}
                    iconSize={11}
                    onClick={() => write(spots.filter((_, j) => j !== i), 'Remove a container')}
                  />
                </div>
                {known ? null : (
                  <div style={{ fontSize: 11, color: 'var(--warn)', lineHeight: 1.5 }}>There's no container with this name, so it won't spawn here.</div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        byLua ? null : <Muted>It isn't in any container yet, so it won't spawn.</Muted>
      )}

      <Field label="Add container" hint="Higher means more often. It isn't a percentage.">
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 6 }}>
          <SuggestField
            value={adding}
            onChange={setAdding}
            placeholder="GunStoreShotguns"
            options={containerOptions(adding)}
            listId={`loot-add-${item}`}
          />
          <IconBtn
            icon="plus"
            primary
            title={spots.some((s) => s.container === adding.trim()) ? 'Already listed' : 'Add container'}
            size={29}
            disabled={!adding.trim() || spots.some((s) => s.container === adding.trim())}
            onClick={() => {
              write([...spots, { container: adding.trim(), weight: 1 }], 'Add a container');
              setAdding('');
            }}
          />
        </div>
      </Field>

      {spots.length ? (
        <button
          className="secondary ibtn"
          style={{ fontSize: 12, padding: '5px 11px', alignSelf: 'flex-start' }}
          onClick={() => write([], 'Stop it spawning')}
        ><Icon name="trash" size={13} />Remove all containers</button>
      ) : null}
    </div>
  );
}
