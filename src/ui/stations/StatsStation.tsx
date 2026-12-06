import { useMagazineRefs } from '../use-gun-refs';
import { Fragment, useCallback, useMemo, useState } from 'react';
import { useProjectApi, useProjectSelector } from '../../state/project-context';
import { applyPatch, editPath, setPath } from '@core/model/patch';
import { RoundFinder } from '../RoundFinder';
import { isWeapon, type ScriptValue, type WeaponItemDef } from '@core/model/project';
import { isNonMagArchetype } from '@core/gunworks/stat-registry';
import { GUNWORKS_AMMO_TYPES, VANILLA_AMMO_TYPES, vanillaAmmo, vanillaRound } from '@core/gunworks/vanilla-ammo';
import { gunFamily, gunMagazines, setGunFamilyPatch, setGunMagazinesPatch, setGunRoundPatch, setMagazineRoundsPatch } from '@core/model/ammo';
import { fitMagazinePatch, newItemPatch, showsMagazine } from '@core/model/items';
import { Chips, Field, Muted, NumField, Section, Toggle } from '../controls';
import { Icon, IconBtn } from '../icons';
import { BaseItOn } from '../BaseItOn';
import { useGunRefs } from '../use-gun-refs';
import { COPYABLE_STATS, type CopyableStat } from '@core/browse/gun-catalogue';
import type { Workspace } from '../../platform/install';
import { ReloadType } from './ReloadType';

interface StatSpec { key: string; label: string; hint?: string; step?: number; suffix?: string }

const CORE_STATS: StatSpec[] = [
  { key: 'MaxDamage', label: 'Damage', hint: 'Per hit on a zombie', step: 0.05 },
  { key: 'MaxRange', label: 'Range', step: 1, suffix: 'tiles' },
  { key: 'AimingTime', label: 'Aim speed', hint: 'Lower is faster', step: 1 },
  { key: 'RecoilDelay', label: 'Kick', hint: 'Recovery time after a shot', step: 1 },
  { key: 'MinAngle', label: 'Accuracy', hint: 'Closer to 1 is tighter', step: 0.01 },
  { key: 'ConditionMax', label: 'Toughness', hint: 'How much wear it takes before it breaks', step: 1 },
];

const MORE_STATS: StatSpec[] = [
  { key: 'MinDamage', label: 'Lowest damage', step: 0.05 },
  { key: 'MinRange', label: 'Minimum range', step: 0.1 },
  { key: 'MaxSightRange', label: 'Sight range', step: 1 },
  { key: 'MinSightRange', label: 'Minimum sight range', step: 1 },
  { key: 'SwingTime', label: 'Time per shot', step: 0.05 },
  { key: 'ReloadTime', label: 'Reload time', step: 1 },
  { key: 'HitChance', label: 'Hit chance', step: 1, suffix: '%' },
  { key: 'CriticalChance', label: 'Critical chance', step: 1, suffix: '%' },
  { key: 'MaxHitCount', label: 'Targets per shot', step: 1 },
  { key: 'ProjectileCount', label: 'Projectiles per shot', hint: 'Above 1 makes it a shotgun', step: 1 },
  { key: 'JamGunChance', label: 'Jam chance', step: 0.5 },
  { key: 'ConditionLowerChanceOneIn', label: 'Wear resistance', hint: 'Higher wears more slowly', step: 1 },
  { key: 'KnockdownMod', label: 'Knockdown', step: 0.5 },
  { key: 'PushBackMod', label: 'Push back', step: 0.05 },
  { key: 'SoundRadius', label: 'Heard from', step: 5, suffix: 'tiles' },
  { key: 'SoundVolume', label: 'Loudness', step: 5 },
];

function useGun(fullType: string) {
  const { store, dispatch } = useProjectApi();
  const gun = useProjectSelector(
    ['scripts', 'items'],
    useCallback((p) => {
      const it = p.scripts.items[fullType];
      return it && isWeapon(it) ? (it as WeaponItemDef) : null;
    }, [fullType]),
  );
  const recipe = useProjectSelector(
    ['recipeDefaults'],
    useCallback((p) => p.recipeDefaults[fullType]?.values ?? {}, [fullType]),
  );
  const write = (path: string[], value: unknown, label: string) =>
    dispatch(editPath(label, ['scripts', 'items', fullType, ...path], value));
  return { gun, recipe, write, store, dispatch };
}

export function StatsStation({ fullType, ws }: { fullType: string; ws?: Workspace | null }) {
  const { gun, recipe, dispatch } = useGun(fullType);
  const refs = useGunRefs(ws);
  const write = (path: string[], value: unknown, label: string) =>
    dispatch(editPath(label, ['scripts', 'items', fullType, ...path], value));

  const current = useMemo<Partial<Record<CopyableStat, number>>>(() => {
    const out: Partial<Record<CopyableStat, number>> = {};
    if (!gun) return out;
    for (const k of COPYABLE_STATS) {
      const v = (gun.stats as Record<string, unknown>)[k];
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    }
    return out;
  }, [gun]);

  if (!gun) return <Muted>Couldn't find this gun.</Muted>;

  const row =(spec: StatSpec) => {
    const current = gun.stats[spec.key as keyof typeof gun.stats];
    const original = recipe[`stats.${spec.key}`];
    const value = typeof current === 'number' ? current : 0;
    const edited = original !== undefined && current !== original;

    return (
      <Field
        key={spec.key}
        label={spec.label}
        hint={spec.hint}
        edited={edited}
        onReset={() => write(['stats', spec.key], original as ScriptValue, `Reset ${spec.label}`)}
      >
        <NumField
          value={value}
          step={spec.step}
          suffix={spec.suffix}
          onChange={(n) => write(['stats', spec.key], n, `Change ${spec.label}`)}
        />
      </Field>
    );
  };

  return (
    <>
      <BaseItOn
        refs={refs}
        selfType={fullType}
        current={current}
        onApply={(stats, from) => {
          dispatch({
            label: `Base it on ${from}`,
            ops: Object.entries(stats).map(([k, v]) => ({
              op: 'set' as const, path: ['scripts', 'items', fullType, 'stats', k], value: v as ScriptValue,
            })),
          });
        }}
      />

      {CORE_STATS.map(row)}
      <Section label="More settings" defaultOpen={false}>{MORE_STATS.map(row)}</Section>
    </>
  );
}

export function AmmoStation({ fullType, ws }: { fullType: string; ws?: Workspace | null }) {
  const { gun, write, dispatch } = useGun(fullType);
  const known = useMagazineRefs(ws);
  const [finding, setFinding] = useState(false);
  const rounds = useProjectSelector(
    ['scripts'],
    useCallback((p) => p.scripts.registries.ammoTypes.map((a) => ({
      id: a.id,
      label: p.scripts.items[a.item]?.displayName || a.item || a.id,
    })), []),
  );
  const archetype = useProjectSelector(
    ['gunworks', 'weapons'],
    useCallback((p) => p.gunworks.weapons[fullType]?.reload?.[0]?.archetype, [fullType]),
  );
  const { store } = useProjectApi();
  const mags = useProjectSelector([], useCallback((p) => {
    const accepted = gunMagazines(p, fullType);
    const first = accepted[0] ? p.scripts.items[accepted[0]] : undefined;
    return {
      accepted,
      capacity: first ? Number(first.raw.MaxAmmo?.[0] ?? 0) : null,
      inPack: Object.values(p.scripts.items).filter((i) => i.kind === 'magazine')
        .map((i) => ({ value: i.id, label: i.displayName || i.name })).sort((a, b) => a.label.localeCompare(b.label)),
    };
  }, [fullType]));
  const speedLoaders = useProjectSelector(
    ['gunworks', 'speedLoaders'],
    useCallback((p) => p.gunworks.speedLoaders[fullType] ?? [], [fullType]),
  );

  const magazinesPatch = (next: string[], label: string) => {
    const p = store.get();
    const patch = setGunMagazinesPatch(p, fullType, next, label);
    const fit = patch && showsMagazine(p, fullType) ? fitMagazinePatch(p, fullType, next) : null;
    return patch && fit ? { ...patch, ops: [...patch.ops, ...fit.ops] } : patch;
  };

  if (!gun) return <Muted>Couldn't find this gun.</Muted>;
  const feedsFromMag = archetype ? !isNonMagArchetype(archetype) : false;
  const round = (gun.ammoType ?? '').toLowerCase();
  const fits = round ? known.filter((m) => m.ammoType?.toLowerCase() === round && !mags.inPack.some((x) => x.value === m.fullType)) : [];
  const fitOpt = (m: (typeof fits)[number]) => ({ value: m.fullType, label: m.maxAmmo ? `${m.label} (${m.maxAmmo})` : m.label });

  return (
    <>
      <ReloadType fullType={fullType} />

      <Field label="Round" info={{ what: 'The round it fires', field: 'AmmoType' }}>
        <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <GroupedSelect
              value={gun.ammoType ?? ''}
              groups={roundGroups(rounds, gun.ammoType)}
              onChange={(v) => dispatch(setGunRoundPatch(store.get(), fullType, v || undefined))}
            />
          </div>
          <IconBtn
            icon="plus"
            title="Find or make a round"
            size={28}
            primary={finding}
            onClick={() => setFinding((f) => !f)}
          />
        </div>
        {finding ? (
          <RoundFinder
            onClose={() => setFinding(false)}
            onUse={(id) => { dispatch(setGunRoundPatch(store.get(), fullType, id)); setFinding(false); }}
            onMake={(displayName) => {
              const made = newItemPatch(store.get(), { kind: 'ammo', displayName });
              const id = `${made.fullType.split('.')[0].toLowerCase()}:${made.fullType.split('.')[1].toLowerCase()}`;
              const next = applyPatch(store.get(), made.patch).next;
              dispatch({ label: 'Make a new round for this gun', ops: [...made.patch.ops, ...setGunRoundPatch(next, fullType, id).ops] });
              setFinding(false);
            }}
          />
        ) : null}
      </Field>

      <RoundFamily fullType={fullType} ws={ws} />

      {feedsFromMag ? (
        <>
          <Field
            label="Magazine"
            hint="The one it comes with"
            info={{ what: 'The magazine it loads from', effect: "Without one it won't reload", field: 'MagazineType' }}
          >
            <GroupedSelect
              value={mags.accepted[0] ?? ''}
              groups={[
                { options: [{ value: '', label: 'None' }, ...mags.inPack] },
                { label: 'From the game', options: fits.filter((m) => !m.isMod).map(fitOpt) },
                { label: 'From installed mods', options: fits.filter((m) => m.isMod).map(fitOpt) },
                {
                  label: 'Other mods',
                  options: mags.accepted[0] && !mags.inPack.some((m) => m.value === mags.accepted[0]) && !fits.some((m) => m.fullType === mags.accepted[0])
                    ? [{ value: mags.accepted[0], label: mags.accepted[0] }] : [],
                },
              ]}
              onChange={(v) => {
                const next = v ? [v, ...mags.accepted.slice(1).filter((m) => m !== v)] : [];
                const patch = magazinesPatch(next, 'Change the magazine');
                if (patch) dispatch(patch);
              }}
            />
          </Field>
          {mags.capacity != null ? (
            <Field label="Rounds per magazine">
              <NumField
                value={mags.capacity}
                step={1}
                min={1}
                onChange={(n) => dispatch(setMagazineRoundsPatch(store.get(), mags.accepted[0], n))}
              />
            </Field>
          ) : null}
          {mags.accepted.length ? (
            <Field label="Also takes" hint="Other magazines that fit">
              <Chips
                items={mags.accepted.slice(1)}
                name={`mags-${fullType}`}
                suggestions={[...mags.inPack.map((m) => m.value), ...fits.map((m) => m.fullType)].filter((m) => !mags.accepted.includes(m))}
                placeholder="MyPack.ExtendedMagazine"
                onAdd={(v) => { const patch = magazinesPatch([...mags.accepted, v], 'Add a magazine'); if (patch) dispatch(patch); }}
                onRemove={(v) => { const patch = magazinesPatch(mags.accepted.filter((m) => m !== v), 'Remove a magazine'); if (patch) dispatch(patch); }}
              />
            </Field>
          ) : null}
        </>
      ) : (
        <Field label="Rounds it holds" hint="Loaded one round at a time">
          <NumField
            value={gun.maxAmmo ?? 0}
            step={1}
            min={1}
            onChange={(n) => write(['maxAmmo'], n, 'Change capacity')}
          />
        </Field>
      )}

      <Field
        label="Speed loaders"
        hint="Items that load it in one go"
      >
        <Chips
          items={speedLoaders}
          placeholder="MyPack.SpeedLoader38"
          onAdd={(v) => dispatch(setPath(
            'Add a speed loader', ['gunworks', 'speedLoaders', fullType], [...speedLoaders, v],
          ))}
          onRemove={(v) => dispatch(setPath(
            'Remove a speed loader', ['gunworks', 'speedLoaders', fullType],
            speedLoaders.filter((x) => x !== v),
          ))}
        />
      </Field>
    </>
  );
}

function RoundFamily({ fullType, ws }: { fullType: string; ws?: Workspace | null }) {
  const { store, dispatch } = useProjectApi();
  const key = useProjectSelector(['gunworks', 'ammo'], useCallback((p) => JSON.stringify({
    current: gunFamily(p, fullType) ?? '',
    own: Object.entries(p.gunworks.ammo.families).filter(([, b]) => b.length).map(([k, b]) => ({ name: k, rounds: b.map((x) => x.type) })),
    source: p.gunworks.ammo.familySources?.[gunFamily(p, fullType) ?? ''] ?? null,
  }), [fullType]));
  const required = useProjectSelector(['meta'], useCallback((p) => p.meta.require.join(','), []));
  const { current, own, source } = JSON.parse(key) as { current: string; own: Array<{ name: string; rounds: string[] }>; source: string | null };
  const mods = Object.entries(ws?.families ?? {}).filter(([k]) => !own.some((o) => o.name === k))
    .sort((a, b) => a[0].localeCompare(b[0]));
  const known = own.some((o) => o.name === current) || mods.some(([k]) => k === current);
  const fromMod = ws?.families[current];
  const rounds = own.find((o) => o.name === current)?.rounds ?? fromMod?.bullets.map((b) => b.type) ?? [];
  const needs = source && !required.split(',').includes(source) ? source : null;
  const roundKey = useProjectSelector(['scripts'], useCallback((p) => {
    const g = p.scripts.items[fullType];
    const id = g && isWeapon(g) ? g.ammoType ?? '' : '';
    const reg = p.scripts.registries.ammoTypes;
    return JSON.stringify({ item: reg.find((a) => a.id === id)?.item ?? vanillaAmmo(id)?.item ?? '', reg });
  }, [fullType]));
  const { item: roundItem, reg } = JSON.parse(roundKey) as { item: string; reg: Array<{ id: string; item: string }> };
  const mismatch = Boolean(roundItem && rounds.length && !rounds.includes(roundItem));
  const swap = mismatch
    ? rounds.map((r) => ({ r, tag: reg.find((a) => a.item === r)?.id ?? vanillaRound(r)?.id })).find((x) => x.tag)
    : undefined;

  const pick = (v: string) => {
    const mod = ws?.families[v] && !own.some((o) => o.name === v) ? ws.families[v].mods[0] : undefined;
    dispatch(setGunFamilyPatch(store.get(), fullType, v || null, mod));
  };
  const requireMod = (id: string) => {
    const meta = store.get().meta;
    dispatch({
      label: `Require ${id}`,
      ops: [
        { op: 'set', path: ['meta', 'require'], value: [...meta.require, id] },
        { op: 'set', path: ['meta', 'loadModAfter'], value: meta.loadModAfter.includes(id) ? meta.loadModAfter : [...meta.loadModAfter, id] },
      ],
    });
  };

  return (
    <Field
      label="Round family"
      hint={current ? undefined : 'Optional. Lets it load several kinds of the same round'}
      info={{
        what: 'A Gunworks list of rounds for one caliber',
        effect: 'Players can pick which kind to load, and each kind can change the stats. A family with no rounds makes right-click throw an error.',
        field: 'Ammo.RegisterItemWithFamily',
      }}
    >
      <GroupedSelect
        value={current}
        groups={[
          { options: [{ value: '', label: 'None' }] },
          { label: 'This pack', options: own.map((o) => ({ value: o.name, label: `${o.name} (${o.rounds.length} rounds)` })) },
          { label: 'From installed mods', options: mods.map(([k, f]) => ({ value: k, label: `${k} (${f.modNames[0]})` })) },
          { label: 'Not found', options: current && !known ? [{ value: current, label: `${current} (no rounds found)` }] : [] },
        ]}
        onChange={pick}
      />
      {rounds.length ? (
        <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 5, lineHeight: 1.5 }}>
          Loads {rounds.slice(0, 4).map((r) => r.split('.').pop()).join(', ')}{rounds.length > 4 ? ` and ${rounds.length - 4} more` : ''}
        </div>
      ) : null}
      {mismatch ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, fontSize: 12, color: 'var(--warn)' }}>
          <span style={{ flex: 1 }}>This gun fires {roundItem.split('.').pop()}, which isn't in this family.</span>
          {swap ? (
            <button className="secondary" style={{ fontSize: 11.5, padding: '3px 9px' }}
              onClick={() => dispatch(setGunRoundPatch(store.get(), fullType, swap.tag))}>
              Use {swap.r.split('.').pop()}
            </button>
          ) : null}
        </div>
      ) : null}
      {needs ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, fontSize: 12, color: 'var(--warn)' }}>
          <span style={{ flex: 1 }}>Its rounds come from {fromMod?.modNames[0] ?? needs}, which this pack doesn't require.</span>
          <button className="secondary" style={{ fontSize: 11.5, padding: '3px 9px' }} onClick={() => requireMod(needs)}>Require it</button>
        </div>
      ) : null}
      {current && !known && !ws ? (
        <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 5 }}>Connect your game folder to see families from installed mods.</div>
      ) : null}
    </Field>
  );
}

const FIRE_MODES = ['Auto', 'Single', 'Burst'] as const;
type FireMode = (typeof FIRE_MODES)[number];

const MODE_HINT: Record<FireMode, string> = {
  Auto: 'Hold to keep firing',
  Single: 'One shot per pull',
  Burst: 'Fixed shots per pull',
};

export function FireStation({ fullType }: { fullType: string }) {
  const { gun, recipe } = useGun(fullType);
  const { dispatch } = useProjectApi();
  const rof = useProjectSelector(
    ['gunworks', 'rateOfFire'],
    useCallback((p) => p.gunworks.rateOfFire.weapons[fullType], [fullType]),
  );

  if (!gun) return <Muted>Couldn't find this gun.</Muted>;
  const setRof = (patch: Partial<NonNullable<typeof rof>>, label: string) =>
    dispatch(editPath(label, ['gunworks', 'rateOfFire', 'weapons', fullType], { ...rof, ...patch }));

  const modes = gun.fireModePossibilities ?? [];

  return (
    <>
      <FireModes
        modes={modes}
        startsOn={gun.fireMode}
        onModes={(next, startsOn, label) => dispatch({
          label,
          ops: [
            { op: 'set', path: ['scripts', 'items', fullType, 'fireModePossibilities'], value: next },
            { op: 'set', path: ['scripts', 'items', fullType, 'fireMode'], value: startsOn },
          ],
        })}
      />

      {rof ? (
        <>
          <Field
            label="Rounds per minute"
            hint="900 is a fast assault rifle. 60 is a bolt-action."
            info={{ what: 'Fire rate', effect: 'Gunworks applies it on top of vanilla timing', field: 'RateOfFire rpm' }}
            edited={recipe['rof.rpm'] !== undefined && rof.rpm !== recipe['rof.rpm']}
            onReset={() => setRof({ rpm: recipe['rof.rpm'] as number }, 'Reset rate of fire')}
          >
            <NumField value={rof.rpm} step={10} min={1} onChange={(n) => setRof({ rpm: n }, 'Change rate of fire')} />
          </Field>

          {modes.includes('Burst') ? (
            <Field label="Rounds per burst">
              <NumField value={rof.burstCount ?? 3} step={1} min={2}
                onChange={(n) => setRof({ burstCount: n }, 'Change the burst length')} />
            </Field>
          ) : null}

          <Toggle
            checked={rof.enableSpread}
            label="Spread when held"
            onChange={(b) => setRof({ enableSpread: b }, b ? 'Turn on spread' : 'Turn off spread')}
          />

          {rof.enableSpread ? (
            <Section label="Spread amount" defaultOpen={false}>
              <Field label="After sustained fire" hint="How far shots drift while the trigger is held">
                <NumField value={rof.sustainedSpread ?? 0} step={0.01}
                  onChange={(n) => setRof({ sustainedSpread: n }, 'Change spread')} />
              </Field>
              <Field label="Maximum spread">
                <NumField value={rof.maxSpread ?? 0} step={0.1}
                  onChange={(n) => setRof({ maxSpread: n }, 'Change maximum spread')} />
              </Field>
            </Section>
          ) : null}
        </>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Muted>Using the game's fire rate</Muted>
          <button
            className="ibtn"
            title="Set fire rate and spread"
            style={{ fontSize: 12.5, padding: '6px 12px' }}
            onClick={() => setRof(
              { rpm: 700, enableSpread: false },
              'Add a rate-of-fire profile',
            )}
          ><Icon name="gauge" />Set a fire rate</button>
        </div>
      )}
    </>
  );
}

function FireModes({ modes, startsOn, onModes }: {
  modes: string[];
  startsOn?: string;
  onModes: (next: string[], startsOn: string, label: string) => void;
}) {
  const enabled = FIRE_MODES.filter((m) => modes.includes(m));
  const starter = startsOn && enabled.includes(startsOn as FireMode) ? startsOn : enabled[0];

  const toggle = (m: FireMode) => {
    const on = enabled.includes(m);
    if (on && enabled.length === 1) return;
    const next = FIRE_MODES.filter((x) => (x === m ? !on : enabled.includes(x)));
    const nextStart = next.includes(starter as FireMode) ? starter! : next[0];
    onModes([...next], nextStart, on ? `Remove ${m} fire` : `Add ${m} fire`);
  };

  return (
    <>
      <Field label="Fire modes" hint="What the player can switch between">
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
          {FIRE_MODES.map((m) => {
            const on = enabled.includes(m);
            const last = on && enabled.length === 1;
            return (
              <button
                key={m}
                onClick={() => toggle(m)}
                disabled={last}
                title={last ? 'Needs at least one mode' : MODE_HINT[m]}
                style={{
                  all: 'unset', display: 'flex', alignItems: 'center', gap: 6,
                  cursor: last ? 'default' : 'pointer', padding: '5px 10px', borderRadius: 6,
                  fontSize: 12.5, opacity: last ? 0.7 : 1,
                  background: on ? 'var(--accent-fill)' : 'var(--inset)',
                  border: `1px solid ${on ? 'var(--accent)' : 'transparent'}`,
                  transition: 'background 140ms ease, border-color 140ms ease',
                }}
              >
                <span style={{
                  width: 13, height: 13, borderRadius: 3, flexShrink: 0,
                  display: 'grid', placeItems: 'center',
                  background: on ? 'var(--accent)' : 'transparent',
                  border: `1px solid ${on ? 'var(--accent)' : 'transparent'}`,
                }}>
                  {on ? (
                    <svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="#12121a" strokeWidth="2.2"
                      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M2.5 6.4 4.8 8.7 9.5 3.6" />
                    </svg>
                  ) : null}
                </span>
                {m}
              </button>
            );
          })}
        </div>
      </Field>

      {enabled.length > 1 ? (
        <Field label="Starts on" hint="The mode it's in when picked up">
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
            {enabled.map((m) => (
              <button
                key={m}
                onClick={() => onModes([...enabled], m, `Start on ${m}`)}
                style={{
                  all: 'unset', cursor: 'pointer', padding: '5px 12px', borderRadius: 6, fontSize: 12.5,
                  background: m === starter ? 'var(--accent-fill)' : 'var(--inset)',
                  border: `1px solid ${m === starter ? 'var(--accent)' : 'transparent'}`,
                  transition: 'background 140ms ease, border-color 140ms ease',
                }}
              >{m}</button>
            ))}
          </div>
        </Field>
      ) : null}
    </>
  );
}

type Opt = { value: string; label: string };
type OptGroup = { label?: string; options: Opt[] };

function roundGroups(rounds: Array<{ id: string; label: string }>, current: string | undefined): OptGroup[] {
  const own: Opt[] = [{ value: '', label: 'None yet' }, ...rounds.map((r) => ({ value: r.id, label: r.label }))];
  const game: Opt[] = [];
  const has = (id: string) => [...own, ...game].some((o) => o.value.toLowerCase() === id.toLowerCase());
  for (const a of VANILLA_AMMO_TYPES) if (!has(a.id)) game.push({ value: a.id, label: a.label });
  const gw: Opt[] = [];
  for (const a of GUNWORKS_AMMO_TYPES) if (!has(a.id) && !gw.some((o) => o.value === a.id)) gw.push({ value: a.id, label: a.label });
  const other: Opt[] = current && !has(current) && !gw.some((o) => o.value === current.toLowerCase()) ? [{ value: current, label: current }] : [];
  return [{ options: own }, { label: 'From the game', options: game }, { label: 'From Gunworks', options: gw }, { label: 'Other mods', options: other }];
}

function GroupedSelect({ value, groups, onChange }: { value: string; groups: OptGroup[]; onChange: (v: string) => void }) {
  const opts = (list: Opt[]) => list.map((o) => <option key={o.value} value={o.value}>{o.label}</option>);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={{ width: '100%', fontSize: 12.5, padding: '5px 7px' }}>
      {groups.filter((g) => g.options.length).map((g, i) => (
        g.label
          ? <optgroup key={g.label} label={g.label}>{opts(g.options)}</optgroup>
          : <Fragment key={`g${i}`}>{opts(g.options)}</Fragment>
      ))}
    </select>
  );
}
