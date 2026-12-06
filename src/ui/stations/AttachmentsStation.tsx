import { useCallback, useEffect, useState } from 'react';
import { useProjectApi, useProjectSelector } from '../../state/project-context';
import { editPath } from '@core/model/patch';
import { isWeapon, type AttachmentTransform, type FoldingEntry, type WeaponItemDef, type WeaponPackProject } from '@core/model/project';
import { addMountPatch, removeMountPatch } from '@core/model/mounts';
import { GAME_PART_TYPES, KNOWN_MOUNTS } from '@core/model/mount-kinds';
import { foldPartPatch, foldableParts, removeFoldPatch, type FoldSystem } from '@core/model/folding';
import { partModelRef, shownParts } from '@core/model/fitted';
import { VANILLA_PARTS } from '@core/gunworks/vanilla-parts';
import type { PackTabId } from '@core/validate/stations-shared';
import { barrelAxisOf, checkSocket, gunUpOf, socketAtSurface } from '../../viewport/socket-math';
import type { ViewportHandle } from '../Viewport';
import { Chips, Field, Muted, Section, SelectField, TextField } from '../controls';
import { IconBtn } from '../icons';
import { useGunParts } from '../use-gun-parts';
import { LibraryLink } from './LibraryLink';
import { BayonetEditor, FoldingEditor, MovingPartLists } from './MovingParts';
import { humanName } from './spot-names';

type Hit = { offset: [number, number, number]; normal: [number, number, number] };
type Moves = 'none' | FoldSystem | 'bayonet';
const FOLD_KEY = { stock: 'foldingStock', bipod: 'foldingBipod' } as const;
const qualified = (ref: string, module: string): string => (ref.includes('.') ? ref : `${module}.${ref}`);
const ZERO: AttachmentTransform = { offset: [0, 0, 0], rotate: [0, 0, 0] };
const isPlaced = (t?: AttachmentTransform) => Boolean(t && (t.offset.some((n) => n !== 0) || t.rotate.some((n) => n !== 0)));

export const pendingPlace = { current: null as null | ((name: string, hit: Hit) => void) };

export interface AttachmentsProps {
  fullType: string;
  viewport: React.RefObject<ViewportHandle | null>;
  picking: string | null;
  setPicking: (name: string | null) => void;
  spot: string | null;
  setSpot: (id: string | null) => void;
  showOn: Record<string, string>;
  setShowOn: (next: Record<string, string>) => void;
  missing: string[];
  hasGameFolder: boolean;
  onOpenTab?: (tab: PackTabId) => void;
}

export function AttachmentsStation(props: AttachmentsProps) {
  const { fullType, viewport, picking, setPicking, spot, setSpot, onOpenTab } = props;
  const { store, dispatch } = useProjectApi();
  const parts = useGunParts(fullType);
  const [flash, setFlash] = useState<string | null>(null);
  const [custom, setCustom] = useState('');

  const data = useProjectSelector([], useCallback((p) => gunData(p, fullType), [fullType]));
  const modelId = data?.modelId;

  useEffect(() => {
    if (!picking || !data) return;
    if (data.slots.some((s) => s.id === spot && s.name === picking)) return;
    const id = data.slots.find((s) => s.name === picking)?.id;
    if (id) setSpot(id);
  }, [picking, setSpot, data, spot]);

  const writePoint = useCallback((model: string, name: string, t: AttachmentTransform, label: string) => {
    dispatch(editPath(label, ['scripts', 'models', model, 'attachments', name], t));
    setFlash(name);
    window.setTimeout(() => setFlash((f) => (f === name ? null : f)), 400);
  }, [dispatch]);

  const placeFromClick = useCallback((name: string, hit: Hit) => {
    if (!modelId) return;
    const size = viewport.current?.gunSize() ?? { x: 1, y: 0.2, z: 0.2 };
    const socket = socketAtSurface(hit.offset, hit.normal, barrelAxisOf(size), gunUpOf(size), !/left|right|side/i.test(name));
    writePoint(modelId, name, {
      offset: socket.offset as [number, number, number],
      rotate: socket.rotate as [number, number, number],
      ...(socket.scale !== undefined ? { scale: socket.scale } : {}),
    }, `Place ${humanName(name)}`);
    setPicking(null);
  }, [viewport, writePoint, setPicking, modelId]);

  useEffect(() => {
    pendingPlace.current = placeFromClick;
    return () => { if (pendingPlace.current === placeFromClick) pendingPlace.current = null; };
  }, [placeFromClick]);

  if (!data) return <Muted>This gun's model entry is missing. Remove the gun and add it again.</Muted>;
  if (!data.hasMesh) return <Muted>Add the gun model in Model first.</Muted>;

  const addSpot = (name: string, partType?: string) => {
    const patch = addMountPatch(store.get(), fullType, name, partType);
    if (!patch) return;
    const before = new Set(data.slots.map((x) => x.id));
    dispatch(patch);
    const gun = store.get().scripts.items[fullType] as WeaponItemDef;
    const added = gun.attachments.find((x) => !before.has(x.id));
    if (!added) return;
    setSpot(added.id);
    setPicking(added.attachmentNameParent);
  };
  const free = KNOWN_MOUNTS.filter((m) => !data.slots.some((s) => s.name === m.name));

  return (
    <>
      <MovingPartLists fullType={fullType} />

      <div>
        <div style={LABEL}>Add a spot</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {free.map((m) => (
            <button key={m.name} className="pill" style={{ cursor: 'pointer' }} title={`Takes ${m.partType}. Then click the gun to place it.`}
              onClick={() => addSpot(m.name)}>
              + {m.label}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 5, marginTop: 6 }}>
          <input aria-label="New spot name" value={custom} placeholder="Other spot, e.g. stock_2" onChange={(e) => setCustom(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && custom.trim()) { addSpot(custom); setCustom(''); } }}
            style={{ flex: 1, fontSize: 12, padding: '4px 7px', fontFamily: 'var(--mono)' }} />
          <IconBtn icon="plus" title="Add spot" size={28} disabled={!custom.trim() || data.slots.some((s) => s.name === custom.trim())}
            onClick={() => { addSpot(custom); setCustom(''); }} />
        </div>
      </div>

      {data.slots.length === 0 ? <Muted>No spots yet. Lots of guns don't need any.</Muted> : null}

      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {data.slots.map((s) => (
          <SpotRow
            key={s.id}
            slot={s}
            data={data}
            props={props}
            open={spot === s.id}
            arming={picking === s.name && spot === s.id}
            flashing={flash === s.name}
            sharers={data.slots.filter((o) => o.name === s.name && o.id !== s.id)}
            allPartItems={parts.allItems}
            onToggle={() => setSpot(spot === s.id ? null : s.id)}
            onArm={() => { setSpot(s.id); setPicking(picking === s.name && spot === s.id ? null : s.name); }}
            writePoint={writePoint}
          />
        ))}
      </div>

      <WholeGun fullType={fullType} data={data} />

      {data.railExclusionsShown ? (
        <Field label="Blocked rail accessories" hint="Usually ones that clip through this gun"
          info={{ what: 'Exceptions for this gun only', effect: 'Rails are set in the Parts library', field: 'Railing.RegisterWeaponExclusions' }}>
          <Chips
            items={data.railExclusions}
            name="rail-exclusions"
            placeholder="MyPack.BigScope"
            suggestions={parts.allItems}
            onAdd={(v) => dispatch(editPath('Block an accessory', ['gunworks', 'railing', 'weaponExclusions', fullType], [...data.railExclusions, v]))}
            onRemove={(v) => dispatch(editPath('Allow an accessory', ['gunworks', 'railing', 'weaponExclusions', fullType], data.railExclusions.filter((x) => x !== v)))}
          />
        </Field>
      ) : null}

      <LibraryLink
        text="Part stats, rails, underbarrels and part rules are set for the whole pack."
        tab="parts"
        label="Parts library"
        onOpenTab={onOpenTab}
      />
    </>
  );
}

interface Slot {
  id: string;
  name: string;
  partType: string;
  parts: Array<{ itemFullType: string; modelId: string }>;
  transform?: AttachmentTransform;
  foldedOf?: string;
  moves: Moves;
}

type GunData = NonNullable<ReturnType<typeof gunData>>;

function gunData(p: WeaponPackProject, fullType: string) {
  const gun = p.scripts.items[fullType];
  if (!gun || !isWeapon(gun)) return null;
  const model = p.scripts.models[gun.modelId];
  if (!model) return null;
  const gw = p.gunworks;
  const owns = (slot: WeaponItemDef['attachments'][number], item?: string) =>
    Boolean(item) && slot.parts.some((x) => qualified(x.itemFullType, gun.module) === qualified(item!, gun.module));
  const foldOf = (slot: WeaponItemDef['attachments'][number]): Moves => {
    for (const sys of ['bipod', 'stock'] as const) {
      if (owns(slot, gw[FOLD_KEY[sys]][fullType]?.attachments?.deployed)) return sys;
    }
    return gw.bayonets.mountable[slot.partType]?.includes(fullType) ? 'bayonet' : 'none';
  };
  const twins = new Map<string, string>();
  for (const sys of ['bipod', 'stock'] as const) {
    const e = gw[FOLD_KEY[sys]][fullType]?.attachments;
    if (!e) continue;
    const base = gun.attachments.find((s) => owns(s, e.deployed));
    const twin = gun.attachments.find((s) => s !== base && owns(s, e.folded));
    if (base && twin) twins.set(twin.id, base.attachmentNameParent);
  }
  const packTypes = new Set<string>();
  for (const it of Object.values(p.scripts.items)) {
    if (it.partType) packTypes.add(it.partType);
    if (isWeapon(it)) for (const s of it.attachments) packTypes.add(s.partType);
  }
  const partTypeOf: Record<string, string> = {};
  for (const it of Object.values(p.scripts.items)) if (it.partType) partTypeOf[it.id] = it.partType;
  const railExclusions = gw.railing.weaponExclusions[fullType] ?? [];
  return {
    module: gun.module,
    modelId: gun.modelId,
    hasMesh: Boolean(model.meshAssetId),
    slots: gun.attachments.map((a): Slot => ({
      id: a.id, name: a.attachmentNameParent, partType: a.partType, parts: a.parts,
      transform: model.attachments[a.attachmentNameParent],
      foldedOf: twins.get(a.id),
      moves: foldOf(a),
    })),
    packTypes: [...packTypes].filter((t) => !GAME_PART_TYPES.some((g) => g.type === t)).sort(),
    partTypeOf,
    fold: { bipod: gw.foldingBipod[fullType], stock: gw.foldingStock[fullType] },
    tiedFold: {
      bipod: gun.attachments.some((s) => owns(s, gw.foldingBipod[fullType]?.attachments?.deployed)),
      stock: gun.attachments.some((s) => owns(s, gw.foldingStock[fullType]?.attachments?.deployed)),
    },
    bayonets: gw.bayonets,
    railExclusions,
    railExclusionsShown: Object.keys(gw.railing.railings).length > 0 || railExclusions.length > 0,
    selfPoints: Object.fromEntries(Object.entries(p.scripts.models).map(([id, m]) => [id, m.attachments])),
  };
}

function SpotRow({ slot, data, props, open, arming, flashing, sharers, allPartItems, onToggle, onArm, writePoint }: {
  slot: Slot;
  sharers: Slot[];
  data: GunData;
  props: AttachmentsProps;
  open: boolean;
  arming: boolean;
  flashing: boolean;
  allPartItems: string[];
  onToggle: () => void;
  onArm: () => void;
  writePoint: (model: string, name: string, t: AttachmentTransform, label: string) => void;
}) {
  const { store, dispatch } = useProjectApi();
  const { fullType, showOn, setShowOn, missing, hasGameFolder } = props;
  const [moveError, setMoveError] = useState<string | null>(null);
  const placed = isPlaced(slot.transform);
  const t = slot.transform ?? ZERO;
  const checks = checkSocket({ offset: t.offset, rotate: t.rotate, scale: t.scale }, placed);
  const shown = shownParts(store.get(), fullType, showOn).find((x) => x.slotId === slot.id);

  const setParts = (next: Slot['parts'], label: string) => {
    const gun = store.get().scripts.items[fullType] as WeaponItemDef;
    dispatch(editPath(label, ['scripts', 'items', fullType, 'attachments'],
      gun.attachments.map((s) => (s.id === slot.id ? { ...s, parts: next } : s))));
  };
  const setPartType = (v: string) => {
    const gun = store.get().scripts.items[fullType] as WeaponItemDef;
    dispatch(editPath('Change what the spot takes', ['scripts', 'items', fullType, 'attachments'],
      gun.attachments.map((s) => (s.id === slot.id ? { ...s, partType: v } : s))));
  };
  const show = (item: string) => setShowOn({ ...showOn, [slot.id]: item });
  const addPart = (item: string) => {
    if (slot.parts.some((x) => x.itemFullType === item)) { show(item); return; }
    setParts([...slot.parts, { itemFullType: item, modelId: partModelRef(store.get(), item) }], 'Add an attachment');
    show(item);
  };

  const listed = new Set(slot.parts.map((x) => x.itemFullType));
  const fitting = [
    ...allPartItems.filter((i) => data.partTypeOf[i] === slot.partType),
    ...VANILLA_PARTS.filter((v) => v.partType === slot.partType).map((v) => v.item),
  ].filter((i) => !listed.has(i));
  const label = (item: string) => VANILLA_PARTS.find((v) => v.item === item)?.label ?? item.split('.').pop()!;

  const setMoves = (to: Moves) => {
    setMoveError(null);
    const p = store.get();
    if (slot.moves === 'bipod' || slot.moves === 'stock') {
      const patch = removeFoldPatch(p, fullType, slot.moves);
      if (patch) dispatch(patch);
    } else if (slot.moves === 'bayonet') {
      setMountable(false);
    }
    if (to === 'bipod' || to === 'stock') {
      const now = store.get();
      const choices = foldableParts(now, fullType).filter((c) => c.mount === slot.name);
      const pick = choices.find((c) => c.item === qualified(shown?.item ?? '', data.module)) ?? choices[0];
      if (!pick) { setMoveError("Add one of your pack's parts here first. Vanilla parts can't fold."); return; }
      const patch = foldPartPatch(now, fullType, to, pick.item);
      if (patch) dispatch(patch);
    } else if (to === 'bayonet') {
      setMountable(true);
    }
  };
  const setMountable = (on: boolean) => {
    const mountable = store.get().gunworks.bayonets.mountable;
    const weapons = (mountable[slot.partType] ?? []).filter((w) => w !== fullType);
    const next = { ...mountable, [slot.partType]: on ? [...weapons, fullType].sort() : weapons };
    if (!next[slot.partType].length) delete next[slot.partType];
    dispatch(editPath(on ? 'Let this spot take a bayonet' : 'Stop this spot taking a bayonet', ['gunworks', 'bayonets', 'mountable'], next));
  };

  const selfModel = shown?.modelId;
  const selfPoint = selfModel ? data.selfPoints[selfModel]?.[shown!.selfName] : undefined;
  const shownMissing = shown && missing.includes(shown.item);

  return (
    <div style={{
      borderTop: '1px solid var(--line)', margin: '0 -14px', padding: '0 14px',
      background: flashing ? '#30343a' : open ? 'var(--hover)' : 'transparent',
      boxShadow: arming ? 'inset 2px 0 0 var(--accent)' : open ? 'inset 2px 0 0 var(--muted)' : undefined,
      transition: 'background .3s ease',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 0' }}>
        <span className={`stationdot ${placed ? 'done' : ''}`} />
        <button onClick={onToggle} aria-expanded={open} style={{ all: 'unset', cursor: 'pointer', flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13 }}>
            {humanName(slot.name)}
            {sharers.length ? <span style={{ color: 'var(--muted)' }}> · {slot.partType}</span> : null}
          </div>
          <div style={{ fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {placed ? '' : 'Not placed · '}Takes {slot.partType}
            {slot.parts.length ? ` · ${slot.parts.length} fit` : ''}
            {slot.moves !== 'none' ? ` · ${MOVES_LABEL[slot.moves]}` : ''}
          </div>
        </button>
        <IconBtn icon="crosshair" title={arming ? 'Stop placing' : `${placed ? 'Move' : 'Place'} by clicking the gun`} active={arming} onClick={onArm} />
        {slot.foldedOf ? null : (
          <IconBtn icon="x" title="Remove spot" danger size={22} iconSize={12}
            onClick={() => { const patch = removeMountPatch(store.get(), fullType, slot.id); if (patch) dispatch(patch); }} />
        )}
      </div>

      {open ? (
        <div style={{ padding: '0 0 14px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {sharers.length ? (
            <Muted>
              Uses the same point ({slot.name}) as the {sharers.map((o) => o.partType).join(', ')} spot. Moving one moves both.
            </Muted>
          ) : null}
          {slot.foldedOf ? (
            <Muted>Where the {humanName(slot.foldedOf).toLowerCase()} sits when folded.</Muted>
          ) : (
            <>
              <TakesField value={slot.partType} packTypes={data.packTypes} hasParts={slot.parts.length > 0} onChange={setPartType} />

              <div>
                <div style={LABEL}>Attachments that fit</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {slot.parts.map((x) => {
                    const on = shown?.item === x.itemFullType;
                    return (
                      <span key={x.itemFullType} className="pill" style={{ paddingRight: 4, ...(on ? { color: 'var(--text)', borderColor: 'var(--muted)', background: 'var(--line)' } : {}) }}>
                        <button
                          onClick={() => show(on ? '' : x.itemFullType)}
                          title={on ? 'Showing on the gun. Click to hide.' : 'Show it on the gun'}
                          aria-pressed={on}
                          style={{ all: 'unset', cursor: 'pointer' }}
                        >{label(x.itemFullType)}</button>
                        <button
                          onClick={() => setParts(slot.parts.filter((y) => y.itemFullType !== x.itemFullType), 'Remove an attachment')}
                          title={`Remove ${x.itemFullType}`}
                          aria-label={`Remove ${x.itemFullType}`}
                          style={{ all: 'unset', cursor: 'pointer', padding: '0 2px', color: 'var(--muted)' }}
                        >×</button>
                      </span>
                    );
                  })}
                  {fitting.slice(0, 8).map((item) => (
                    <button key={item} className="pill" style={{ cursor: 'pointer', borderStyle: 'dashed' }} title={`Add ${item} and show it`} onClick={() => addPart(item)}>
                      + {label(item)}
                    </button>
                  ))}
                </div>
                {!slot.parts.length && !fitting.length ? (
                  <Muted>Nothing in the pack or the game takes {slot.partType} yet.</Muted>
                ) : null}
                {shownMissing ? (
                  <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 5 }}>
                    {hasGameFolder ? `Couldn't find the model for ${shown!.item}.` : 'Connect your game folder to see game parts on the gun.'}
                  </div>
                ) : null}
                <AddPart suggestions={[...allPartItems, ...VANILLA_PARTS.map((v) => v.item)]} name={slot.id} onAdd={addPart} />
              </div>
            </>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <Vec label="Position" v={t.offset} step={0.005}
              onChange={(v) => writePoint(data.modelId, slot.name, { ...t, offset: v }, `Adjust ${humanName(slot.name)}`)} />
            <Vec label="Angle" v={t.rotate} step={1} suffix="deg"
              onChange={(v) => writePoint(data.modelId, slot.name, { ...t, rotate: v }, `Adjust ${humanName(slot.name)}`)} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              {checks.map((c) => (
                <div key={c.id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 11.5, color: c.ok ? 'var(--muted)' : 'var(--warn)' }}>
                  <span className={`stationdot ${c.ok ? 'done' : 'warn'}`} style={{ width: 5, height: 5 }} />
                  {c.label}
                </div>
              ))}
            </div>
          </div>

          {selfModel && shown ? (
            <Section label={`Grip point on ${label(shown.item)}`} defaultOpen={isPlaced(selfPoint)}
              what="The point on the part that lines up with the spot" effect="Changing it moves this part on every gun that uses it" field={`model ${selfModel} attachment ${shown.selfName}`}>
              <Vec label="Position" v={(selfPoint ?? ZERO).offset} step={0.005}
                onChange={(v) => writePoint(selfModel, shown.selfName, { ...(selfPoint ?? ZERO), offset: v }, 'Adjust the part\'s grip point')} />
              <Vec label="Angle" v={(selfPoint ?? ZERO).rotate} step={1} suffix="deg"
                onChange={(v) => writePoint(selfModel, shown.selfName, { ...(selfPoint ?? ZERO), rotate: v }, 'Adjust the part\'s grip point')} />
            </Section>
          ) : null}

          {slot.foldedOf ? null : (
            <Field label="Moves" hint={slot.moves === 'bayonet' ? `Bayonets of type ${slot.partType} fit here` : undefined}
              warn={moveError}
              info={{ what: 'A part that folds, or a bayonet', effect: 'A folding part gets a second spot for its folded position', field: 'FoldingBipod, FoldingStock, Bayonet' }}>
              <SelectField<Moves>
                value={slot.moves}
                options={[
                  { value: 'none', label: "Doesn't move" },
                  { value: 'bipod', label: 'Folds (bipod)' },
                  { value: 'stock', label: 'Folds (stock)' },
                  { value: 'bayonet', label: 'Bayonet' },
                ]}
                onChange={setMoves}
              />
            </Field>
          )}
          {slot.moves === 'bipod' || slot.moves === 'stock' ? (
            <FoldEditor fullType={fullType} system={slot.moves} entry={data.fold[slot.moves]} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

const MOVES_LABEL: Record<Moves, string> = { none: '', bipod: 'folds', stock: 'folds', bayonet: 'bayonet' };

function FoldEditor({ fullType, system, entry }: { fullType: string; system: FoldSystem; entry: FoldingEntry | undefined }) {
  const { dispatch } = useProjectApi();
  const bipod = system === 'bipod';
  return (
    <FoldingEditor
      gun={fullType}
      entry={entry}
      active={bipod ? 'deployed' : 'folded'}
      kind={system}
      activeWord={bipod ? 'deployed' : 'folded'}
      otherWord={bipod ? 'folded up' : 'extended'}
      addLabel={bipod ? 'Add a bipod' : 'Add a folding stock'}
      blurb={bipod ? 'Add a folding bipod' : 'Add a folding stock'}
      onChange={(next, label) => dispatch(editPath(label, ['gunworks', FOLD_KEY[system], fullType], next))}
    />
  );
}

function WholeGun({ fullType, data }: { fullType: string; data: GunData }) {
  const { dispatch } = useProjectApi();
  const parts = useGunParts(fullType);
  const untied = (['bipod', 'stock'] as const).filter((s) => data.fold[s] && !data.tiedFold[s]);
  const mountedHere = Object.entries(data.bayonets.mountable).filter(([, w]) => w.includes(fullType)).map(([t]) => t);
  const bayonetCount = mountedHere.length + data.bayonets.knives.length + (data.bayonets.integrated[fullType] ? 1 : 0);
  const write = (path: Array<string | number>, value: unknown, label: string) => dispatch(editPath(label, ['gunworks', ...path], value));

  return (
    <>
      <Section label="Whole-gun folding" summary={untied.length || null} defaultOpen={untied.length > 0}
        what="Folding that swaps the whole gun model" effect="To fold one part, pick Folds on its spot instead." field="FoldingBipod, FoldingStock models">
        {(['bipod', 'stock'] as const).filter((s) => !data.tiedFold[s]).map((s) => (
          <div key={s}>
            <div style={LABEL}>{s === 'bipod' ? 'Bipod' : 'Stock'}</div>
            <FoldEditor fullType={fullType} system={s} entry={data.fold[s]} />
          </div>
        ))}
        {data.tiedFold.bipod && data.tiedFold.stock ? <Muted>Both folds are set on their spots.</Muted> : null}
      </Section>
      <Section label="Bayonets" summary={bayonetCount} defaultOpen={false}
        what="Bayonets for this gun, including built-in blades and knives used as bayonets"
        effect="Every bayonet needs a spear item to stab with." field="Bayonet.RegisterMountableWeapon, RegisterBayonetKnife, RegisterIntegratedBayonet">
        <BayonetEditor fullType={fullType} bayonets={data.bayonets} mountedHere={mountedHere} parts={parts} write={write} />
      </Section>
    </>
  );
}

function TakesField({ value, packTypes, hasParts, onChange }: {
  value: string; packTypes: string[]; hasParts: boolean; onChange: (v: string) => void;
}) {
  const known = GAME_PART_TYPES.some((g) => g.type === value) || packTypes.includes(value);
  const [typing, setTyping] = useState(!known);
  const CUSTOM = '\u0000custom';
  return (
    <Field label="Takes" hint={GAME_PART_TYPES.find((g) => g.type === value)?.label ?? 'A type only your pack uses'}
      note={hasParts ? 'The attachments listed here only fit if their type matches.' : undefined}
      info={{ what: 'The part type this spot accepts', effect: "Vanilla parts only fit Scope, Canon, RecoilPad or Sling", field: 'PartType' }}>
      <SelectField
        value={typing ? CUSTOM : value}
        options={[
          ...GAME_PART_TYPES.map((g) => ({ value: g.type, label: `${g.type} (game)` })),
          ...packTypes.map((t) => ({ value: t, label: t })),
          { value: CUSTOM, label: 'Other…' },
        ]}
        onChange={(v) => { if (v === CUSTOM) setTyping(true); else { setTyping(false); onChange(v); } }}
      />
      {typing ? <div style={{ marginTop: 5 }}><TextField mono value={value} placeholder="Bipod" onChange={(v) => v.trim() && onChange(v.trim())} /></div> : null}
    </Field>
  );
}

function AddPart({ suggestions, name, onAdd }: { suggestions: string[]; name: string; onAdd: (item: string) => void }) {
  const [draft, setDraft] = useState('');
  const listId = `fit-${name}`.replace(/\W/g, '');
  const add = () => { const v = draft.trim(); if (v) { onAdd(v); setDraft(''); } };
  return (
    <div style={{ display: 'flex', gap: 5, marginTop: 6 }}>
      <input aria-label="Add an attachment by item type" value={draft} list={listId} placeholder="Other item, e.g. MyMod.Scope4x"
        onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
        style={{ flex: 1, fontSize: 12, padding: '4px 7px', fontFamily: 'var(--mono)' }} />
      <IconBtn icon="plus" title="Add attachment" size={28} disabled={!draft.trim()} onClick={add} />
      <datalist id={listId}>{[...new Set(suggestions)].map((s) => <option key={s} value={s} />)}</datalist>
    </div>
  );
}

function Vec({ label, v, onChange, step, suffix }: {
  label: string; v: number[]; onChange: (v: [number, number, number]) => void; step: number; suffix?: string;
}) {
  return (
    <div>
      <div style={LABEL}>{label}{suffix ? ` (${suffix})` : ''}</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 5 }}>
        {(['X', 'Y', 'Z'] as const).map((axis, i) => (
          <input
            key={axis}
            aria-label={`${label} ${axis}`}
            type="number"
            step={step}
            value={v[i]}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === '') return;
              const n = Number(raw);
              if (!Number.isFinite(n)) return;
              const next = [...v] as [number, number, number];
              next[i] = n;
              onChange(next);
            }}
            style={{ width: '100%', fontFamily: 'var(--mono)', fontSize: 11.5, padding: '4px 6px' }}
          />
        ))}
      </div>
    </div>
  );
}

export function GroundPoint({ fullType }: { fullType: string }) {
  const { dispatch } = useProjectApi();
  const at = useProjectSelector(['scripts'], useCallback((p) => {
    const g = p.scripts.items[fullType];
    if (!g || !isWeapon(g)) return null;
    return { modelId: g.modelId, t: p.scripts.models[g.modelId]?.attachments.world };
  }, [fullType]));
  if (!at) return null;
  const t = at.t ?? ZERO;
  const put = (next: AttachmentTransform) => dispatch(editPath('Adjust how it lies on the ground', ['scripts', 'models', at.modelId, 'attachments', 'world'], next));
  return (
    <Section label="On the ground" defaultOpen={false} what="How the gun lies when dropped" effect="If you leave it empty, it lies the way the model was made" field="model attachment world">
      <Vec label="Position" v={t.offset} step={0.005} onChange={(v) => put({ ...t, offset: v })} />
      <Vec label="Angle" v={t.rotate} step={1} suffix="deg" onChange={(v) => put({ ...t, rotate: v })} />
    </Section>
  );
}

const LABEL: React.CSSProperties = { fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginBottom: 4 };
