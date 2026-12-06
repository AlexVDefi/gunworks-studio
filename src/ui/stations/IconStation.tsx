import { useCallback, useEffect, useRef, useState } from 'react';
import { useProjectApi, useProjectSelector } from '../../state/project-context';
import { isWeapon } from '@core/model/project';
import { editPath } from '@core/model/patch';
import { iconParts } from '@core/model/fitted';
import { ICON_DEFAULTS, iconSettings, type IconSettings } from '@core/model/icon-settings';
import { VANILLA_PARTS } from '@core/gunworks/vanilla-parts';
import { ensureBytes } from '../../platform/asset-store';
import { renderIconBytes, renderedIconPatch } from '../../platform/item-icon';
import type { Workspace } from '../../platform/install';
import { Field, Section, Segmented, SelectField, Toggle } from '../controls';
import { Icon } from '../icons';
import { humanName } from './spot-names';

const FOUND = '__found';
const partLabel = (item: string) => VANILLA_PARTS.find((v) => v.item === item)?.label ?? item.split('.').pop()!;

export function IconStation({ fullType, ws }: { fullType: string; ws?: Workspace | null }) {
  const { store, dispatch } = useProjectApi();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ url: string; png: Uint8Array } | null>(null);
  const [rendering, setRendering] = useState(false);

  const stateKey = useProjectSelector([], useCallback((p): string => {
    const gun = p.scripts.items[fullType];
    if (!gun || !isWeapon(gun)) return 'null';
    const model = p.scripts.models[gun.modelId];
    const found = new Map(iconParts(p, fullType).map((x) => [x.slotId, x.item]));
    return JSON.stringify({
      iconAssetId: gun.iconAssetId ?? null,
      hasMesh: Boolean(model?.meshAssetId),
      settings: iconSettings(p, fullType),
      slots: gun.attachments.filter((s) => s.parts.length).map((s) => ({
        id: s.id, name: s.attachmentNameParent, parts: s.parts.map((x) => x.itemFullType), found: found.get(s.id) ?? null,
      })),
    });
  }, [fullType]));
  const state = JSON.parse(stateKey) as null | {
    iconAssetId: string | null; hasMesh: boolean; settings: IconSettings;
    slots: Array<{ id: string; name: string; parts: string[]; found: string | null }>;
  };
  const s = state?.settings ?? ICON_DEFAULTS;

  const renderKey = useProjectSelector(['scripts'], useCallback((p): string => {
    const gun = p.scripts.items[fullType];
    if (!gun || !isWeapon(gun)) return '';
    return JSON.stringify([iconSettings(p, fullType), p.scripts.models[gun.modelId], iconParts(p, fullType, iconSettings(p, fullType).parts)]);
  }, [fullType]));

  const ticket = useRef(0);
  useEffect(() => {
    if (!state?.hasMesh) return;
    const mine = ++ticket.current;
    const timer = window.setTimeout(() => {
      setRendering(true);
      void renderIconBytes(store.get(), fullType, ws).then((png) => {
        if (mine !== ticket.current) return;
        setPreview({ url: URL.createObjectURL(new Blob([png as BlobPart], { type: 'image/png' })), png });
        setError(null);
      }, (e: unknown) => {
        if (mine === ticket.current) setError(e instanceof Error ? e.message : String(e));
      }).finally(() => { if (mine === ticket.current) setRendering(false); });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [renderKey, state?.hasMesh, store, fullType, ws]);

  useEffect(() => {
    let live = true;
    if (!state?.iconAssetId) { setSaved(null); return; }
    void (async () => {
      const rec = store.get().assets.records[state.iconAssetId!];
      if (!rec) return;
      const bytes = await ensureBytes(rec);
      if (!live || !bytes) return;
      setSaved(URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/png' })));
    })();
    return () => { live = false; };
  }, [state?.iconAssetId, store]);

  useEffect(() => () => { if (saved) URL.revokeObjectURL(saved); }, [saved]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  if (!state) return <Muted>This gun's model entry is missing. Remove the gun and add it again.</Muted>;
  if (!state.hasMesh) return <Muted>Add the gun model in Model first.</Muted>;

  const set = <K extends keyof IconSettings>(key: K, value: IconSettings[K], label: string) =>
    dispatch(editPath(label, ['iconSettings', fullType, key], value));
  const setPart = (slotId: string, v: string) => {
    const next = { ...s.parts };
    if (v === FOUND) delete next[slotId]; else next[slotId] = v;
    set('parts', next, 'Change what the icon shows');
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const png = preview?.png ?? await renderIconBytes(store.get(), fullType, ws);
      dispatch(await renderedIconPatch(store.get(), fullType, png));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.6 }}>
        The view shows the gun the way it'll look in the icon. Drag to turn it, then save what's inside the square.
      </div>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end' }}>
        <Thumb label="Pixels" url={preview?.url ?? null} size={128} busy={rendering} />
        <Thumb label="Actual size" url={preview?.url ?? null} />
        <Thumb label="Saved" url={saved} />
      </div>

      <div style={{ display: 'flex', gap: 6 }}>
        <button className="ibtn" style={{ fontSize: 12.5, padding: '6px 12px', background: 'var(--accent)', borderColor: 'var(--accent)', color: '#fff' }} disabled={busy || !preview} onClick={() => void save()}>
          {busy ? <><span className="spinner" />Saving</> : <><Icon name="camera" />Use as the icon</>}
        </button>
        <button className="ibtn" style={{ fontSize: 12.5, padding: '6px 12px' }}
          onClick={() => dispatch(editPath('Reset the icon settings', ['iconSettings', fullType], { parts: s.parts }))}>
          Reset look
        </button>
      </div>

      {error ? (
        <div style={{
          background: 'var(--inset)', border: '1px solid #7a2a2a88', borderRadius: 7,
          padding: '9px 11px', fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.6,
        }}>{error}</div>
      ) : null}

      <Section label="Angle" what="Rotates the gun from the game's default icon angle">
        <Slider label="Turn" value={s.turn} min={-180} max={180} step={1} suffix="°" onChange={(v) => set('turn', v, 'Turn the icon')} />
        <Slider label="Tilt" value={s.tilt} min={-90} max={90} step={1} suffix="°" onChange={(v) => set('tilt', v, 'Tilt the icon')} />
        <Slider label="Roll" value={s.roll} min={-180} max={180} step={1} suffix="°" onChange={(v) => set('roll', v, 'Roll the icon')} />
        <Toggle label="Mirror left to right" checked={s.flip} onChange={(v) => set('flip', v, 'Mirror the icon')} />
      </Section>

      <Section label="Attachments" what="Which attachment the icon shows on each spot" summary={state.slots.length || null}>
        {state.slots.length ? state.slots.map((slot) => (
          <Field key={slot.id} label={humanName(slot.name)}>
            <SelectField
              value={slot.id in s.parts ? s.parts[slot.id] : FOUND}
              onChange={(v) => setPart(slot.id, v)}
              options={[
                { value: FOUND, label: `As found (${slot.found ? partLabel(slot.found) : 'nothing'})` },
                { value: '', label: 'Nothing' },
                ...slot.parts.map((x) => ({ value: x, label: partLabel(x) })),
              ]}
            />
          </Field>
        )) : <Muted>No spot has attachments yet. Add them in Attachments.</Muted>}
        {!ws && state.slots.some((x) => x.parts.some((y) => y.startsWith('Base.'))) ? (
          <Muted>Connect your game folder to show vanilla parts.</Muted>
        ) : null}
      </Section>

      <Section label="Lighting">
        <Slider label="Ambient" value={s.ambient} min={0} max={1.2} step={0.01} onChange={(v) => set('ambient', v, 'Change the ambient light')} />
        <Slider label="Light" value={s.light} min={0} max={1.2} step={0.01} onChange={(v) => set('light', v, 'Change the light')} />
        {(['Light from right', 'Light from above', 'Light from front'] as const).map((label, i) => (
          <Slider key={label} label={label} value={s.lightDir[i]} min={-2} max={2} step={0.02}
            onChange={(v) => set('lightDir', s.lightDir.map((n, j) => (j === i ? v : n)) as [number, number, number], 'Move the light')} />
        ))}
      </Section>

      <Section label="Framing and sampling">
        <Slider label="Padding" value={s.padding} min={0} max={0.3} step={0.005} onChange={(v) => set('padding', v, 'Change the icon padding')} />
        <Field label="Shrinking" info={{ what: 'How the render is scaled down to 64 pixels', effect: 'Sharp keeps hard pixel edges, Smooth blends them' }}>
          <Segmented value={s.sampling} onChange={(v) => set('sampling', v, 'Change the icon sampling')}
            options={[{ value: 'smooth', label: 'Smooth' }, { value: 'sharp', label: 'Sharp' }]} />
        </Field>
        <Field label="Render size" info={{ what: 'How much bigger it renders before scaling down' }}>
          <Segmented value={String(s.detail) as '2' | '4' | '8'} onChange={(v) => set('detail', Number(v), 'Change the icon render size')}
            options={[{ value: '2', label: '2x' }, { value: '4', label: '4x' }, { value: '8', label: '8x' }]} />
        </Field>
      </Section>
    </>
  );
}

function Slider({ label, value, min, max, step, suffix = '', onChange }: {
  label: string; value: number; min: number; max: number; step: number; suffix?: string; onChange: (v: number) => void;
}) {
  return (
    <label style={{ display: 'grid', gridTemplateColumns: '108px 1fr 52px', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
      <span style={{ color: 'var(--muted)' }}>{label}</span>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{Number(value.toFixed(2))}{suffix}</span>
    </label>
  );
}

function Thumb({ label, url, size = 64, busy = false }: { label: string; url: string | null; size?: number; busy?: boolean }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)' }}>{label}</div>
      <div style={{
        width: size + 2, height: size + 2, borderRadius: 6, background: 'var(--inset-deep)',
        display: 'grid', placeItems: 'center', overflow: 'hidden', position: 'relative',
      }}>
        {busy ? <span className="spinner" style={{ position: 'absolute', right: 6, top: 6 }} /> : null}
        {url ? <img src={url} width={size} height={size} alt="" style={{ imageRendering: 'pixelated' }} />
          : <span style={{ color: '#3a3a44', display: 'inline-grid' }}><Icon name="image" size={18} /></span>}
      </div>
    </div>
  );
}

const Muted = ({ children }: { children: React.ReactNode }) => (
  <div style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.6 }}>{children}</div>
);
