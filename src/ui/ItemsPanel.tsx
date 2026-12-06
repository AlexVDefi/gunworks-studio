import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon, IconBtn } from './icons';
import { useProjectApi, useProjectSelector } from '../state/project-context';
import { Field, Muted, NumField, SelectField, TextField } from './controls';
import { editPath, setPath } from '@core/model/patch';
import {
  AMMO_TAG, ITEM_KIND_LABEL, deleteItemPatch, derivedItems, itemUsers, newItemPatch, ownModelOps, renameItemPatch, setItemModelPatch,
  type NewItemKind,
} from '@core/model/items';
import { borrowModelPatch } from '@core/browse/model-catalogue';
import type { WeaponPackProject } from '@core/model/project';
import { importInto } from './stations/ModelStation';
import { ModelBrowser } from './ModelBrowser';
import type { Workspace } from '../platform/install';
import { GUNWORKS_AMMO_TYPES, VANILLA_AMMO_TYPES, matchStockRounds } from '@core/gunworks/vanilla-ammo';
import { setMagazineRoundsPatch } from '@core/model/ammo';
import { ensureBytes } from '../platform/asset-store';
import { iconModelId, ownIconPatch, renderIconPatch } from '../platform/item-icon';

const KIND_NAME: Record<string, string> = {
  ammo: 'Round', magazine: 'Magazine', weaponPart: 'Part', generic: 'Item', reloadProp: 'Reload prop', fakeItem: 'Prop', spawner: 'Spawner',
};
const NEW_KINDS = Object.keys(ITEM_KIND_LABEL) as NewItemKind[];

export const isPartItem = (i: { kind: string; partType?: string }): boolean => i.kind === 'weaponPart' || !!i.partType;

export function ItemsPanel({ ws, focus, focusAt, parts = false }: { ws: Workspace | null; focus?: string; focusAt?: number; parts?: boolean }) {
  const { store, dispatch } = useProjectApi();
  const items = useProjectSelector(['scripts', 'items'], useCallback((p) => Object.values(p.scripts.items)
    .filter((i) => i.kind !== 'weapon' && isPartItem(i) === parts)
    .map((i) => ({ id: i.id, name: i.displayName || i.name, kind: i.kind, model: Boolean(i.staticModel ?? i.worldStaticModel), icon: Boolean(i.iconAssetId) }))
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)), [parts]));
  const kinds = NEW_KINDS.filter((k) => (k === 'weaponPart') === parts);
  const models = useProjectSelector(['scripts', 'models'], useCallback((p) => Object.keys(p.scripts.models).sort(), []));
  const [open, setOpen] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!focus) return;
    setOpen(focus);
    panelRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [focus, focusAt]);
  const [kind, setKind] = useState<NewItemKind>(parts ? 'weaponPart' : 'magazine');
  const [name, setName] = useState('');
  const [model, setModel] = useState('');
  const stockMatches = useMemo(() => (kind === 'ammo' ? matchStockRounds(name, 3) : []), [kind, name]);

  const add = () => {
    const made = newItemPatch(store.get(), { kind, displayName: name.trim(), modelId: model || undefined });
    dispatch(made.patch);
    setOpen(made.fullType);
    setName('');
    setModel('');
  };

  return (
    <div ref={panelRef} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {items.length ? items.map((r) => {
        const isOpen = open === r.id;
        const missing = [r.model ? null : 'no model', r.icon ? null : 'no icon'].filter(Boolean).join(', ');
        return (
          <div key={r.id} style={{ borderTop: '1px solid var(--line)' }}>
            <button
              onClick={() => setOpen(isOpen ? null : r.id)}
              style={{
                all: 'unset', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8,
                width: '100%', padding: '7px 2px', fontSize: 12.5, boxSizing: 'border-box',
              }}
            >
              <span className="pill" style={{ fontSize: 10.5 }}>{KIND_NAME[r.kind] ?? r.kind}</span>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {r.name} <span style={{ color: 'var(--muted)', fontFamily: 'var(--mono)', fontSize: 11 }}>{r.id}</span>
              </span>
              {missing ? <span style={{ fontSize: 11.5, color: 'var(--warn)' }}>{missing}</span> : null}
              <Icon name={isOpen ? 'down' : 'right'} size={13} style={{ color: 'var(--muted)' }} />
            </button>
            {isOpen ? <div style={{ padding: '4px 2px 14px' }}><ItemEditor fullType={r.id} ws={ws} onGone={() => setOpen(null)} /></div> : null}
          </div>
        );
      }) : <Muted>{parts ? 'No parts yet' : 'No rounds or magazines yet'}</Muted>}

      <div style={{
        background: 'var(--inset)', borderRadius: 7,
        padding: '10px 11px', display: 'grid', gridTemplateColumns: '1fr 1.3fr 1fr auto', gap: 8, alignItems: 'end',
      }}>
        <Field label="Add">
          <SelectField value={kind} options={kinds.map((k) => ({ value: k, label: ITEM_KIND_LABEL[k] }))} onChange={setKind} />
        </Field>
        <Field label="Name">
          <TextField value={name} onChange={setName} placeholder={parts ? 'Red Dot Sight' : 'STANAG Magazine'} />
        </Field>
        <Field label="Model">
          <SelectField value={model} options={[{ value: '', label: 'No model yet' }, ...models.map((m) => ({ value: m, label: m }))]} onChange={setModel} />
        </Field>
        <button className="ibtn" title="Add item" style={{ fontSize: 12.5, padding: '6px 12px' }} disabled={!name.trim()} onClick={add}>
          <Icon name="plus" />Add
        </button>
        {kind === 'ammo' && stockMatches.length ? (
          <div style={{ gridColumn: '1 / -1', fontSize: 11.5, color: 'var(--warn)' }}>
            Already exists: {stockMatches.map((r) => `${r.label} (${r.from === 'game' ? 'game' : 'Gunworks'})`).join(', ')}.
            {' '}Pick it in the gun's Ammo step instead.
          </div>
        ) : null}
      </div>
    </div>
  );
}

type Opt = { value: string; label: string };
type OptGroup = { label?: string; options: Opt[] };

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

const borrowedTexture =(p: WeaponPackProject, modelId: string): string => {
  const rec = p.assets.records[p.scripts.models[modelId]?.textureAssetId ?? ''];
  return rec?.origin === 'external' ? rec.name : '';
};

function ItemEditor({ fullType, ws, onGone }: { fullType: string; ws: Workspace | null; onGone: () => void }) {
  const { store, dispatch } = useProjectApi();
  const pick = useRef<HTMLInputElement | null>(null);
  const meshPick = useRef<HTMLInputElement | null>(null);
  const texPick = useRef<HTMLInputElement | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  const s = useProjectSelector([], useCallback((p) => {
    const item = p.scripts.items[fullType];
    if (!item) return null;
    const modelId = item.staticModel ?? item.worldStaticModel ?? '';
    const derived = derivedItems(p)[fullType];
    return {
      item,
      modelId,
      textureId: p.scripts.models[modelId]?.textureAssetId ?? '',
      models: Object.keys(p.scripts.models).sort(),
      textures: Object.values(p.assets.records).filter((r) => r.kind === 'texture' && r.origin !== 'external').map((r) => ({ value: r.id, label: r.fileName })),
      textureLabel: borrowedTexture(p, modelId),
      rounds: p.scripts.registries.ammoTypes.map((a) => ({ value: a.id, label: p.scripts.items[a.item]?.displayName ?? a.item })),
      ammoType: p.scripts.registries.ammoTypes.find((a) => a.item === fullType)?.id,
      users: itemUsers(p, fullType),
      canRender: Boolean(iconModelId(p, fullType)),
      fits: (derived?.mountOn ?? []).map((g) => p.scripts.items[g]?.displayName ?? g),
      mountKind: derived?.partType ?? '',
    };
  }, [fullType]));

  useEffect(() => {
    let live = true;
    const id = s?.item.iconAssetId;
    if (!id) { setPreview(null); return; }
    void (async () => {
      const rec = store.get().assets.records[id];
      const bytes = rec ? await ensureBytes(rec) : null;
      if (live && bytes) setPreview(URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/png' })));
    })();
    return () => { live = false; };
  }, [s?.item.iconAssetId, store]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const roundGroups = useMemo<OptGroup[]>(() => {
    const own: Opt[] = [{ value: '', label: 'Nothing yet' }, ...(s?.rounds ?? [])];
    const game: Opt[] = [];
    for (const a of VANILLA_AMMO_TYPES) if (!own.some((o) => o.value === a.id) && !game.some((o) => o.value === a.id)) game.push({ value: a.id, label: a.label });
    const gw: Opt[] = [];
    for (const a of GUNWORKS_AMMO_TYPES) if (!own.some((o) => o.value === a.id) && !gw.some((o) => o.value === a.id)) gw.push({ value: a.id, label: a.label });
    return [{ options: own }, { label: 'From the game', options: game }, { label: 'From Gunworks', options: gw }];
  }, [s?.rounds]);

  if (!s) return null;
  const { item } = s;
  const set = (label: string, key: string, value: unknown) => dispatch(editPath(label, ['scripts', 'items', fullType, key], value));
  const raw = (label: string, key: string, value: unknown) => dispatch(editPath(label, ['scripts', 'items', fullType, 'raw', key], [value]));
  const guard = async (work: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await work(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const icon = (make: () => Promise<Parameters<typeof dispatch>[0]>) => guard(async () => { dispatch(await make()); });
  const bringModel = (file: File) => guard(async () => {
    const own = ownModelOps(store.get(), fullType);
    dispatch({ label: 'Give the item a model of its own', ops: own.ops });
    await importInto(file, 'mesh', own.modelId, dispatch);
  });

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
      <Field label="Name" hint="Shown in the inventory">
        <TextField value={item.displayName} onChange={(v) => dispatch(renameItemPatch(store.get(), fullType, v))} />
      </Field>
      <Field label="Weight">
        <NumField value={item.weight} step={0.05} min={0} onChange={(n) => set('Change the weight', 'weight', n)} />
      </Field>

      <Field label="Model" hint="In hand, on the gun and on the ground">
        <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <SelectField
              value={s.modelId}
              options={[{ value: '', label: 'No model' }, ...s.models.map((m) => ({ value: m, label: m }))]}
              onChange={(v) => dispatch(setItemModelPatch(fullType, v || undefined, store.get()))}
            />
          </div>
          <IconBtn icon="upload" title="Import a model file" size={28} disabled={busy} onClick={() => meshPick.current?.click()} />
          <IconBtn icon="library" title="Use a model from the game" size={28} disabled={busy} onClick={() => setBrowsing(true)} />
        </div>
      </Field>
      {s.modelId ? (
        <Field label="Texture" hint="Without one it shows up white">
          <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <GroupedSelect
                value={s.textureId}
                groups={[
                  { options: [{ value: '', label: 'No texture' }, ...s.textures] },
                  { label: 'From the game', options: s.textureLabel ? [{ value: s.textureId, label: s.textureLabel }] : [] },
                ]}
                onChange={(v) => dispatch(setPath('Change the texture', ['scripts', 'models', s.modelId, 'textureAssetId'], v || undefined))}
              />
            </div>
            <IconBtn icon="upload" title="Import a texture file" size={28} disabled={busy} onClick={() => texPick.current?.click()} />
          </div>
        </Field>
      ) : <div />}
      <input ref={meshPick} type="file" accept=".x,.fbx,.glb,.gltf" style={{ display: 'none' }}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void bringModel(f); }} />
      <input ref={texPick} type="file" accept=".png,.jpg,.jpeg" style={{ display: 'none' }}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void guard(() => importInto(f, 'texture', s.modelId, dispatch)); }} />
      {browsing ? (
        <ModelBrowser
          ws={ws}
          onClose={() => setBrowsing(false)}
          onPick={(entry) => {
            const own = ownModelOps(store.get(), fullType);
            dispatch({ label: `Use ${entry.name}`, ops: [...own.ops, ...borrowModelPatch(own.modelId, entry).ops] });
            setBrowsing(false);
          }}
        />
      ) : null}

      {item.kind === 'magazine' ? (
        <>
          <Field label="Holds">
            <GroupedSelect value={String(item.raw.AmmoType?.[0] ?? '')} groups={roundGroups} onChange={(v) => raw('Change what it holds', 'AmmoType', v)} />
          </Field>
          <Field label="Rounds">
            <NumField value={Number(item.raw.MaxAmmo?.[0] ?? 0)} min={1} onChange={(n) => dispatch(setMagazineRoundsPatch(store.get(), fullType, n))} />
          </Field>
        </>
      ) : null}

      {item.kind === 'ammo' ? (
        <label title="Fits ammo straps and pouches" style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5 }}>
          <input
            type="checkbox"
            checked={item.tags.includes(AMMO_TAG)}
            onChange={(e) => dispatch(setPath(
              e.target.checked ? 'Let it go in ammo straps' : 'Keep it out of ammo straps',
              ['scripts', 'items', fullType, 'tags'],
              e.target.checked ? [...item.tags, AMMO_TAG] : item.tags.filter((t) => t !== AMMO_TAG),
            ))}
          />
          Fits ammo straps
        </label>
      ) : null}
      {item.kind === 'ammo' ? (
        <Field label="Handful size" hint="The game's loose rounds come in fives">
          <NumField value={Number(item.raw.Count?.[0] ?? 1)} min={1} step={1} onChange={(n) => raw('Change how many are found together', 'Count', n)} />
        </Field>
      ) : null}

      {item.kind === 'weaponPart' ? (
        <div style={{ gridColumn: '1 / -1' }} title={s.fits.length ? undefined : 'Add it to a mount in a gun\'s Parts step'}>
          <Muted>
            {s.fits.length
              ? `Fits ${s.fits.join(', ')}${s.mountKind ? ` as a ${s.mountKind}` : ''}`
              : 'Not on any gun yet'}
          </Muted>
        </div>
      ) : null}

      {s.ammoType ? (
        <div style={{ gridColumn: '1 / -1' }}>
          <span title="The id guns and magazines use for it"><Muted>Ammo id <span style={{ fontFamily: 'var(--mono)' }}>{s.ammoType}</span></Muted></span>
        </div>
      ) : null}

      <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 12, alignItems: 'center' }}>
        <div style={{
          width: 56, height: 56, flexShrink: 0, borderRadius: 8, background: 'var(--inset-deep)',
          border: '1px solid var(--line)', display: 'grid', placeItems: 'center', overflow: 'hidden',
        }}>
          {preview ? <img src={preview} width={48} height={48} alt="" style={{ imageRendering: 'pixelated' }} />
            : <span title="No icon" style={{ color: '#3a3a44', display: 'grid' }}><Icon name="image" size={20} /></span>}
        </div>
        <button className="ibtn" style={{ fontSize: 12, padding: '5px 11px' }} disabled={busy || !s.canRender}
          title={s.canRender ? (preview ? 'Re-render icon' : 'Render icon') : 'Give it a model first'}
          onClick={() => void icon(() => renderIconPatch(store.get(), fullType, ws))}>
          <Icon name="camera" />{busy ? 'Rendering' : 'Render'}
        </button>
        <IconBtn icon="upload" title="Use my own picture" size={28} disabled={busy} onClick={() => pick.current?.click()} />
        <input ref={pick} type="file" accept=".png" style={{ display: 'none' }}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void icon(() => ownIconPatch(store.get(), fullType, f)); }} />
        <span style={{ flex: 1 }} />
        <IconBtn
          icon="trash"
          danger
          size={28}
          disabled={s.users.length > 0}
          title={s.users.length ? `Can't delete while in use: ${s.users.join('. ')}` : 'Delete item'}
          onClick={() => { const patch = deleteItemPatch(store.get(), fullType); if (patch) { onGone(); dispatch(patch); } }}
        />
      </div>
      {s.users.length ? <div style={{ gridColumn: '1 / -1' }}><Muted>In use: {s.users.join('. ')}</Muted></div> : null}
      {error ? <div style={{ gridColumn: '1 / -1', fontSize: 12.5, color: 'var(--danger-soft)' }}>{error}</div> : null}
    </div>
  );
}
