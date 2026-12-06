import { useCallback, useEffect, useRef, useState } from 'react';
import { useProjectApi, useProjectSelector } from '../../state/project-context';
import { isWeapon } from '@core/model/project';
import { borrowModelPatch } from '@core/browse/model-catalogue';
import { AssetImportError, importAssetFile } from '../../platform/asset-import';
import { ensureBytes, meshNamedTexture, onAssetsChanged, rememberImported } from '../../platform/asset-store';
import type { Workspace } from '../../platform/install';
import { ModelBrowser, meshRef } from '../ModelBrowser';
import { Icon, IconBtn } from '../icons';
import { GroundPoint } from './AttachmentsStation';
import type { AssetSlot } from '@core/model/asset-routing';
import type { Patch } from '@core/model/patch';

export async function importInto(
  file: File,
  slot: AssetSlot,
  modelId: string,
  dispatch: (p: Patch) => void,
): Promise<void> {
  const imported = await importAssetFile(file);
  if (slot === 'mesh' && imported.record.kind !== 'mesh') throw new AssetImportError(`"${file.name}" isn't a 3D model.`);
  if (slot === 'texture' && imported.record.kind !== 'texture') throw new AssetImportError(`"${file.name}" isn't an image.`);
  rememberImported(imported.record.sha256, imported.bytes, imported.glb);
  dispatch({
    label: slot === 'mesh' ? 'Set the model' : 'Set the texture',
    ops: [
      { op: 'set', path: ['assets', 'records', imported.record.id], value: imported.record },
      {
        op: 'set',
        path: ['scripts', 'models', modelId, slot === 'mesh' ? 'meshAssetId' : 'textureAssetId'],
        value: imported.record.id,
      },
    ],
  });
}

export function ModelStation({ fullType, ws, browseNonce = 0 }: {
  fullType: string;
  ws?: Workspace | null;
  browseNonce?: number;
}) {
  const { dispatch } = useProjectApi();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const seenNonce = useRef(browseNonce);
  useEffect(() => {
    if (browseNonce !== seenNonce.current) { seenNonce.current = browseNonce; setBrowsing(true); }
  }, [browseNonce]);
  const meshInput = useRef<HTMLInputElement | null>(null);
  const texInput = useRef<HTMLInputElement | null>(null);

  const model = useProjectSelector(
    ['scripts'],
    useCallback((p) => {
      const gun = p.scripts.items[fullType];
      if (!gun || !isWeapon(gun)) return null;
      const m = p.scripts.models[gun.modelId];
      return m ? { id: gun.modelId, model: m, assets: p.assets.records } : null;
    }, [fullType]),
  );

  const meshRec = model?.model.meshAssetId ? model.assets[model.model.meshAssetId] : undefined;
  const texRec = model?.model.textureAssetId ? model.assets[model.model.textureAssetId] : undefined;

  const [unreadable, setUnreadable] = useState({ mesh: false, texture: false });
  const impliedTex = meshRec && !texRec ? meshNamedTexture(meshRec) : null;
  const [impliedOk, setImpliedOk] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    setImpliedOk(null);
    const probe = async () => {
      const [m, t, i] = await Promise.all([
        meshRec ? ensureBytes(meshRec) : Promise.resolve(null),
        texRec ? ensureBytes(texRec) : Promise.resolve(null),
        impliedTex ? ensureBytes(impliedTex) : Promise.resolve(null),
      ]);
      if (!live) return;
      setUnreadable({ mesh: Boolean(meshRec) && !m, texture: Boolean(texRec) && !t });
      setImpliedOk(Boolean(i));
    };
    void probe();
    const off = onAssetsChanged(() => { void probe(); });
    return () => { live = false; off(); };
  }, [meshRec?.id, texRec?.id, impliedTex?.id]);

  if (!model) return <div style={{ fontSize: 13, color: 'var(--muted)' }}>This gun's model entry is missing. Remove the gun and add it again.</div>;

  const take = async (file: File, slot: AssetSlot) => {
    setBusy(slot === 'mesh' ? 'Reading the model' : 'Reading the texture');
    setError(null);
    try {
      await importInto(file, slot, model.id, dispatch);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const borrowed = meshRec?.origin === 'external';
  const texValue = texRec
    ? `${texRec.fileName}${texRec.textureMeta ? ` (${texRec.textureMeta.width}x${texRec.textureMeta.height})` : ''}`
    : impliedTex?.externalPath && impliedOk ? `${impliedTex.externalPath.split('/').pop()}.png` : null;

  return (
    <>
      {meshRec || texRec ? (
        <>
          <AssetRow
            label="Gun model"
            value={meshRec ? (borrowed ? meshRec.externalPath ?? meshRec.fileName : `${meshRec.fileName} (${fmtBytes(meshRec.bytes)})`) : null}
            linked={borrowed}
            what="model"
            accepts=".x, .fbx or .glb"
            busy={busy === 'Reading the model'}
            unreadable={unreadable.mesh}
            onPick={() => meshInput.current?.click()}
            extra={<IconBtn icon="library" title="Browse game models" onClick={() => setBrowsing(true)} size={28} />}
          />
          <AssetRow
            label="Texture"
            value={texValue}
            linked={texRec ? texRec.origin === 'external' : Boolean(impliedTex && impliedOk)}
            what="texture"
            accepts=".png or .jpg"
            busy={busy === 'Reading the texture'}
            unreadable={unreadable.texture}
            onPick={() => texInput.current?.click()}
          />
        </>
      ) : (
        <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>No model yet</div>
      )}

      {unreadable.mesh || unreadable.texture ? (
        <div style={{
          background: 'var(--inset)', border: '1px solid #7a682088', borderRadius: 7,
          padding: '8px 11px', fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.5,
          display: 'flex', gap: 8, alignItems: 'center',
        }}>
          <Icon name="alert" size={14} style={{ color: 'var(--warn)' }} />
          <span>
            Can't read the {unreadable.mesh && unreadable.texture ? 'model and texture' : unreadable.mesh ? 'model' : 'texture'}.
            {ws ? " Check its mod is in your mods folder." : ' Connect your game and mods folders.'}
          </span>
        </div>
      ) : null}

      {error ? (
        <div style={{
          background: 'var(--inset)', border: '1px solid #7a2a2a88', borderRadius: 7,
          padding: '9px 11px', fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.6,
        }}>{error}</div>
      ) : null}

      {meshRec && !texValue && !unreadable.mesh && !(impliedTex && impliedOk === null) ? (
        <div style={{ fontSize: 12, color: 'var(--warn)', display: 'flex', gap: 6, alignItems: 'center' }}>
          <Icon name="alert" size={13} />No texture, so it shows up plain white
        </div>
      ) : null}

      <input ref={meshInput} type="file" accept=".x,.fbx,.glb,.gltf" style={{ display: 'none' }}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void take(f, 'mesh'); }} />
      <input ref={texInput} type="file" accept=".png,.jpg,.jpeg" style={{ display: 'none' }}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void take(f, 'texture'); }} />

      {meshRec ? <GroundPoint fullType={fullType} /> : null}

      {browsing ? (
        <ModelBrowser
          ws={ws ?? null}
          kind="weapon"
          picked={meshRec?.externalPath
            ? meshRef({ mesh: meshRec.externalPath, subMesh: model.model.subMesh })
            : undefined}
          onClose={() => setBrowsing(false)}
          onPick={(entry) => { dispatch(borrowModelPatch(model.id, entry)); setBrowsing(false); }}
        />
      ) : null}
    </>
  );
}

function AssetRow({ label, value, linked, what, accepts, busy, unreadable, onPick, extra }: {
  label: string; value: string | null; linked?: boolean; what: string; accepts: string;
  busy: boolean; unreadable?: boolean; onPick: () => void; extra?: React.ReactNode;
}) {
  return (
    <div className="modrow">
      <span className={`stationdot ${value ? (unreadable ? 'warn' : 'done') : ''}`} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13 }}>{label}</div>
        <div
          title={value ?? undefined}
          style={{
            fontSize: 11.5, color: unreadable ? 'var(--warn)' : 'var(--muted)',
            display: 'flex', alignItems: 'center', gap: 5, minWidth: 0,
          }}
        >
          {linked && value ? (
            <span title="Used from the game or a mod without copying it" style={{ display: 'inline-grid', flexShrink: 0 }}>
              <Icon name="link" size={11} />
            </span>
          ) : null}
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{value ?? 'None'}</span>
        </div>
      </div>
      {busy ? <span className="spinner" title="Reading" /> : (
        <IconBtn
          icon={value ? 'refresh' : 'upload'}
          title={value ? `Replace the ${what} (${accepts})` : `Choose the ${what} (${accepts})`}
          onClick={onPick}
          size={28}
        />
      )}
      {extra}
    </div>
  );
}

const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} kB` : `${(n / 1048576).toFixed(1)} MB`);
