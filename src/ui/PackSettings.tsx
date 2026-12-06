import { isFirearm } from '@core/model/weapon-use';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useProjectApi, useProjectSelector } from '../state/project-context';
import { Chips, Field, Section, SelectField, TextField, Toggle } from './controls';
import { Icon, IconBtn } from './icons';
import { setPath } from '@core/model/patch';
import { type PublishModel } from '@core/model/project';
import { ensureBytes } from '../platform/asset-store';
import { artFromFilePatch, artFromGunPatch, type ArtSlot } from '../platform/pack-art';

const LANGUAGES = ['EN', 'FR', 'DE', 'ES', 'IT', 'PL', 'PTBR', 'RU', 'CH', 'JP', 'KO'];
const VISIBILITY: Array<{ value: PublishModel['visibility']; label: string }> = [
  { value: 'private', label: 'Private, only you' },
  { value: 'friends', label: 'Friends only' },
  { value: 'unlisted', label: 'Unlisted, by link' },
  { value: 'public', label: 'Public' },
];

const area: React.CSSProperties = { width: '100%', fontSize: 12.5, padding: '6px 8px', lineHeight: 1.5, resize: 'vertical', fontFamily: 'inherit' };

export function PackSettings() {
  const { store, dispatch } = useProjectApi();
  const s = useProjectSelector([], useCallback((p) => ({
    meta: p.meta,
    publish: p.publish,
    languages: p.i18n.languages,
    guns: Object.values(p.scripts.items).filter(isFirearm).map((g) => ({ value: g.id, label: g.displayName || g.name })),
    canPublish: p.layout.kind === 'contents',
  }), []));
  const meta = (label: string, key: string, value: unknown) => dispatch(setPath(label, ['meta', key], value, `meta:${key}`));
  const pub = (label: string, key: string, value: unknown) => dispatch(setPath(label, ['publish', key], value, `publish:${key}`));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr 0.6fr', gap: 10 }}>
        <Field label="Name" hint="Shown in the mod list">
          <TextField value={s.meta.name} onChange={(v) => meta('Rename the mod', 'name', v)} />
        </Field>
        <Field label="Made by">
          <TextField value={s.meta.author} placeholder="Your name" onChange={(v) => meta('Change the author', 'author', v)} />
        </Field>
        <Field label="Version">
          <TextField mono value={s.meta.packVersion} onChange={(v) => meta('Change the version', 'packVersion', v)} />
        </Field>
      </div>
      <Field label="Description" hint="Shown under the name">
        <textarea rows={2} style={area} value={s.meta.description} onChange={(e) => meta('Change the description', 'description', e.target.value)} />
      </Field>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <Art slot="poster" label="Poster" hint="Mod list picture and Workshop preview" assetId={s.meta.posterAssetId} guns={s.guns} />
        <Art slot="icon" label="List icon" hint="Small square beside the name" assetId={s.meta.iconAssetId} guns={s.guns} />
      </div>

      <Field label="Languages" hint="English is always included. Each language adds its own name fields.">
        <Chips
          items={s.languages.filter((l) => l !== 'EN')}
          name="pack-languages"
          suggestions={LANGUAGES.filter((l) => !s.languages.includes(l))}
          placeholder="FR"
          onAdd={(v) => dispatch(setPath('Add a language', ['i18n', 'languages'], [...s.languages, v.toUpperCase()]))}
          onRemove={(v) => dispatch(setPath('Remove a language', ['i18n', 'languages'], s.languages.filter((l) => l !== v)))}
        />
      </Field>

      {s.canPublish ? (
        <Section
          label="Publishing"
          defaultOpen={false}
          what="Steam Workshop upload settings"
          effect="Exporting adds upload files next to the mod. Turn this off if your mod already has its own."
          field="upload.sh, Steam/description.bbcode, Steam/preview.png"
        >
          <Toggle
            checked={s.publish.emitUploadScripts}
            label="Write upload files"
            onChange={(b) => pub('Toggle upload files', 'emitUploadScripts', b)}
          />
          {s.publish.emitUploadScripts ? (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr 1fr', gap: 10 }}>
                <Field label="Workshop title">
                  <TextField value={s.publish.title} onChange={(v) => pub('Change the Workshop title', 'title', v)} />
                </Field>
                <Field label="Visibility">
                  <SelectField value={s.publish.visibility} options={VISIBILITY} onChange={(v) => pub('Change who can see it', 'visibility', v)} />
                </Field>
                <Field label="Workshop id" hint="Paste it in after the first upload">
                  <TextField mono value={s.publish.workshopId ?? ''} placeholder="New item"
                    onChange={(v) => pub('Set the Workshop id', 'workshopId', v.replace(/\D/g, '') || undefined)} />
                </Field>
              </div>
              <Field label="Tags">
                <Chips
                  items={s.publish.tags}
                  name="pack-tags"
                  placeholder="Weapons"
                  onAdd={(v) => pub('Add a tag', 'tags', [...s.publish.tags, v])}
                  onRemove={(v) => pub('Remove a tag', 'tags', s.publish.tags.filter((t) => t !== v))}
                />
              </Field>
              <Field label="Workshop description" hint="You can use Steam formatting. Leave it blank to use the description above.">
                <textarea rows={5} style={area} value={s.publish.descriptionBBCode}
                  onChange={(e) => pub('Change the Workshop description', 'descriptionBBCode', e.target.value)} />
              </Field>
            </>
          ) : null}
        </Section>
      ) : null}
      {void store}
    </div>
  );
}

function Art({ slot, label, hint, assetId, guns }: {
  slot: ArtSlot; label: string; hint: string; assetId?: string; guns: Array<{ value: string; label: string }>;
}) {
  const { store, dispatch } = useProjectApi();
  const pick = useRef<HTMLInputElement | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gun, setGun] = useState('');

  useEffect(() => {
    let live = true;
    if (!assetId) { setPreview(null); return; }
    void (async () => {
      const rec = store.get().assets.records[assetId];
      const bytes = rec ? await ensureBytes(rec) : null;
      if (live && bytes) setPreview(URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/png' })));
    })();
    return () => { live = false; };
  }, [assetId, store]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const run = async (make: () => Promise<Parameters<typeof dispatch>[0]>) => {
    setBusy(true); setError(null);
    try { dispatch(await make()); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const from = gun || guns[0]?.value || '';

  return (
    <Field label={label} hint={hint}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <div style={{
          width: 64, height: 64, flexShrink: 0, borderRadius: 8, background: 'var(--inset-deep)',
          border: '1px solid var(--line)', display: 'grid', placeItems: 'center', overflow: 'hidden',
        }}>
          {preview ? <img src={preview} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
            : busy ? <span className="spinner" style={{ width: 14, height: 14 }} />
              : <Icon name="image" size={20} style={{ color: '#3a3a44' }} />}
        </div>
        <div style={{ display: 'flex', gap: 5, minWidth: 0, flex: 1, alignItems: 'center' }}>
          <IconBtn icon="upload" title="Choose a PNG" disabled={busy} onClick={() => pick.current?.click()} />
          {guns.length ? (
            <>
              <select value={from} onChange={(e) => setGun(e.target.value)} title="Gun to render it from" aria-label="Gun to render it from"
                style={{ flex: 1, minWidth: 0, fontSize: 12, padding: '3px 6px' }}>
                {guns.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
              </select>
              <IconBtn icon="camera" title={busy ? 'Rendering' : 'Render it from this gun'} disabled={busy || !from}
                onClick={() => void run(() => artFromGunPatch(store.get(), slot, from))} />
            </>
          ) : null}
        </div>
      </div>
      <input ref={pick} type="file" accept=".png" style={{ display: 'none' }}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(() => artFromFilePatch(store.get(), slot, f)); }} />
      {error ? <div style={{ fontSize: 12, color: 'var(--danger-soft)', marginTop: 4 }}>{error}</div> : null}
    </Field>
  );
}
