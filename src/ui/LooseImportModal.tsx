import { useEffect, useMemo, useRef, useState } from 'react';
import {
  defaultChoices, gunForMagazine, idFromFolder, looseProject, prettyName,
  type LooseChoice, type LooseSurvey,
} from '@core/import/loose';
import { GUN_TYPE_RECIPES } from '@core/model/recipes';
import type { WeaponPackProject } from '@core/model/project';
import { filesFor, pickLooseFolder, type LooseFolder } from '../platform/loose-import';
import { ModelThumbnails } from '../render/model-thumbs';
import { converter } from '../render/converter';
import { resetAssetCache } from '../platform/asset-store';
import { Info } from './Info';
import { IconBtn } from './icons';
import { Dialog } from './Dialog';

type Phase =
  | { kind: 'picking' }
  | { kind: 'scanning'; found: number }
  | { kind: 'review'; folder: LooseFolder; survey: LooseSurvey }
  | { kind: 'building'; done: number; total: number }
  | { kind: 'error'; message: string };

const MODEL_ONLY = '';
const MAGAZINE = '__magazine';

export function LooseImportModal({ onImported, onClose, into }: {
  onImported: (project: WeaponPackProject, notes: string[]) => void;
  onClose: () => void;
  into?: WeaponPackProject;
}) {
  const cancelled = useRef(false);
  const close = () => { cancelled.current = true; onClose(); };
  const [phase, setPhase] = useState<Phase>({ kind: 'picking' });
  const [choices, setChoices] = useState<LooseChoice[]>([]);
  const [packName, setPackName] = useState('');
  const [modId, setModId] = useState('');
  const thumbs = useThumbnails();

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        const folder = await pickLooseFolder();
        if (!folder) { onClose(); return; }
        setPhase({ kind: 'scanning', found: 0 });
        const survey = await folder.scan((found) => setPhase({ kind: 'scanning', found }));
        if (!survey.meshes.length) {
          setPhase({
            kind: 'error',
            message: `No .x, .fbx or .glb models in "${folder.name}". Pick the folder that has them.`,
          });
          return;
        }
        setChoices(defaultChoices(survey));
        setPackName(prettyName(folder.packBase));
        setModId(idFromFolder(folder.packBase));
        setPhase({ kind: 'review', folder, survey });
      } catch (e) {
        setPhase({ kind: 'error', message: msg(e) });
      }
    })();
  }, []);

  const build = async (folder: LooseFolder, survey: LooseSurvey) => {
    setPhase({ kind: 'building', done: 0, total: 1 });
    try {
      const rels = filesFor(survey, choices);
      const assets = await folder.assets(rels, (done, total) => setPhase({ kind: 'building', done, total }));
      if (cancelled.current) return;
      if (!into) resetAssetCache();
      const { project, notes } = looseProject({
        survey, choices, assets, modId: modId.trim() || idFromFolder(folder.packBase), packName: packName.trim() || folder.packBase, into,
      });
      onImported(project, notes);
    } catch (e) {
      setPhase({ kind: 'error', message: msg(e) });
    }
  };

  return (
    <Dialog onClose={close} label="Import models" style={{
        width: 720, maxWidth: 'calc(100vw - 40px)', maxHeight: 'calc(100vh - 40px)',
        display: 'flex', flexDirection: 'column', textAlign: 'left', padding: 24,
      }}>
      {phase.kind === 'picking' ? <Busy label="Choose a models folder" /> : null}
      {phase.kind === 'scanning' ? <Busy label="Reading the folder" detail={`${phase.found} files found`} /> : null}
      {phase.kind === 'building' ? (
        <Busy label="Copying models" detail={phase.total > 1 ? `${phase.done} of ${phase.total}` : undefined} />
      ) : null}

      {phase.kind === 'review' ? (
        <Review
          survey={phase.survey}
          folder={phase.folder}
          thumbs={thumbs}
          choices={choices}
          setChoices={setChoices}
          packName={packName}
          setPackName={setPackName}
          modId={modId}
          setModId={setModId}
          adding={Boolean(into)}
          onBuild={() => void build(phase.folder, phase.survey)}
          onClose={close}
        />
      ) : null}

      {phase.kind === 'error' ? (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <div style={{ flex: 1, fontSize: 17, fontWeight: 700, color: 'var(--danger-soft)' }}>No models found</div>
            <IconBtn icon="x" title="Close" onClick={close} style={{ border: 0, background: 'transparent', color: 'var(--muted)' }} />
          </div>
          <div style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.6 }} title="Searches up to six folders deep">{phase.message}</div>
        </>
      ) : null}
    </Dialog>
  );
}

function Review({
  survey, folder, thumbs, choices, setChoices, packName, setPackName, modId, setModId, adding, onBuild, onClose,
}: {
  adding: boolean;
  survey: LooseSurvey;
  folder: LooseFolder;
  thumbs: ModelThumbnails | null;
  choices: LooseChoice[];
  setChoices: (c: LooseChoice[]) => void;
  packName: string;
  setPackName: (s: string) => void;
  modId: string;
  setModId: (s: string) => void;
  onBuild: () => void;
  onClose: () => void;
}) {
  const byKey = useMemo(() => new Map(choices.map((c) => [c.key, c])), [choices]);
  const guns = choices.filter((c) => c.recipeId && c.magazineFor === undefined).length;
  const gunMeshes = survey.meshes.filter((m) => { const c = byKey.get(m.key); return c?.recipeId && c.magazineFor === undefined; });

  const update = (key: string, patch: Partial<LooseChoice>) =>
    setChoices(choices.map((c) => (c.key === key ? { ...c, ...patch } : c)));

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14, flexShrink: 0 }}>
        <span style={{ fontSize: 17, fontWeight: 700 }}>
          {survey.meshes.length} model{survey.meshes.length === 1 ? '' : 's'} in {folder.name}
        </span>
        <Info
          what="Models found in this folder"
          effect="Pick a gun type for each one, or set it as a magazine or a plain model. This folder isn't changed."
        />
      </div>

      <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        <div style={{ display: adding ? 'none' : 'flex', gap: 8, marginBottom: 14 }}>
          <label style={{ flex: 1 }}>
            <span style={{ display: 'block', fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginBottom: 4 }}>
              Name
            </span>
            <input value={packName} onChange={(e) => setPackName(e.target.value)} style={{ width: '100%' }} />
          </label>
          <label style={{ flex: 1 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginBottom: 4 }}>
              Mod id <Info what="The mod's folder name and id" />
            </span>
            <input value={modId} onChange={(e) => setModId(e.target.value)} style={{ width: '100%' }} />
            <span style={{ display: 'block', fontSize: 11.5, color: 'var(--muted)', marginTop: 3 }}>You can't change this later.</span>
          </label>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {survey.meshes.map((m) => {
            const choice = byKey.get(m.key);
            if (!choice) return null;
            return (
              <div key={m.key} className="modrow" style={{ alignItems: 'center', gap: 10 }}>
                <span style={{
                  width: 54, height: 54, flexShrink: 0, borderRadius: 6, background: 'var(--inset-deep)',
                  border: '1px solid var(--line)', display: 'grid', placeItems: 'center', overflow: 'hidden',
                }}>
                  {thumbs ? (
                    <FileThumb
                      thumbs={thumbs}
                      cacheKey={`${folder.name}:${m.rel}:${m.bytes}`}
                      load={async () => {
                        const mesh = await folder.bytes(m.rel);
                        if (!mesh) throw new Error('unreadable');
                        return { mesh, ext: m.ext, texture: m.texture ? await folder.bytes(m.texture) : null };
                      }}
                    />
                  ) : null}
                </span>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <input
                    aria-label={`Name for ${m.name}`}
                    value={choice.displayName}
                    onChange={(e) => update(m.key, { displayName: e.target.value })}
                    style={{ width: '100%', fontSize: 13, padding: '4px 7px' }}
                  />
                  <div
                    style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                    title={choice.texture === undefined && m.texture ? `${m.rel}\nTexture: ${m.textureWhy}` : m.rel}
                  >
                    {choice.texture === undefined ? <TextureNote mesh={m} /> : <span>{choice.texture ? 'texture you picked' : 'no texture'}</span>}
                  </div>
                  {survey.images.length > 1 || !m.texture ? (
                    <select
                      aria-label={`Texture for ${m.name}`}
                      value={choice.texture === undefined ? (m.texture ?? '') : (choice.texture ?? '')}
                      onChange={(e) => update(m.key, { texture: e.target.value || null })}
                      title="Texture for this model"
                      style={{ marginTop: 3, fontSize: 11.5, padding: '2px 5px', maxWidth: '100%' }}
                    >
                      <option value="">No texture</option>
                      {survey.images.map((i) => <option key={i} value={i}>{i.slice(i.lastIndexOf('/') + 1)}</option>)}
                    </select>
                  ) : null}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flexShrink: 0, width: 170 }}>
                  <select
                    aria-label={`Type for ${m.name}`}
                    value={choice.magazineFor !== undefined ? MAGAZINE : (choice.recipeId ?? MODEL_ONLY)}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === MAGAZINE) {
                        update(m.key, { recipeId: null, magazineFor: gunForMagazine(m.name, gunMeshes.filter((g) => g.key !== m.key))?.key ?? null });
                      } else {
                        update(m.key, { recipeId: v || null, magazineFor: undefined });
                      }
                    }}
                    style={{ width: '100%' }}
                  >
                    {GUN_TYPE_RECIPES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                    <option value={MAGAZINE}>Magazine</option>
                    <option value={MODEL_ONLY}>Model only</option>
                  </select>
                  {choice.magazineFor !== undefined ? (
                    <select
                      aria-label={`Gun the ${m.name} magazine fits`}
                      value={gunMeshes.some((g) => g.key === choice.magazineFor) ? choice.magazineFor ?? '' : ''}
                      onChange={(e) => update(m.key, { magazineFor: e.target.value || null })}
                      title="The gun this magazine goes in"
                      style={{ width: '100%', fontSize: 11.5, padding: '2px 5px' }}
                    >
                      <option value="">No gun yet</option>
                      {gunMeshes.map((g) => <option key={g.key} value={g.key}>For {byKey.get(g.key)?.displayName || g.name}</option>)}
                    </select>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>

        {survey.animations.length ? (
          <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 12 }} title={survey.animations.join('\n')}>
            Left out {survey.animations.length} animation{survey.animations.length === 1 ? '' : 's'}
          </div>
        ) : null}
        {survey.spareImages.length ? (
          <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 12 }} title={survey.spareImages.join('\n')}>
            Skipped {survey.spareImages.length} image{survey.spareImages.length === 1 ? '' : 's'} that didn't match any model
          </div>
        ) : null}
      </div>

      <Row>
        <button className="secondary" onClick={onClose}>Cancel</button>
        <button disabled={!choices.length} onClick={onBuild}>
          {guns === choices.length
            ? `Make ${guns} gun${guns === 1 ? '' : 's'}`
            : guns
              ? `Make ${guns} gun${guns === 1 ? '' : 's'}, ${choices.length - guns} model${choices.length - guns === 1 ? '' : 's'}`
              : 'Import models'}
        </button>
      </Row>
    </>
  );
}

function TextureNote({ mesh }: { mesh: LooseSurvey['meshes'][number] }) {
  if (!mesh.texture) {
    return <span style={{ color: 'var(--warn)' }}>no texture, so it shows up white</span>;
  }
  const file = mesh.texture.slice(mesh.texture.lastIndexOf('/') + 1);
  return <span>{file}{mesh.icon ? ', icon included' : ''}</span>;
}

function FileThumb({ thumbs, cacheKey, load }: {
  thumbs: ModelThumbnails;
  cacheKey: string;
  load: () => Promise<{ mesh: Uint8Array; ext: string; texture?: Uint8Array | null }>;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setUrl(null);
    setFailed(false);
    thumbs.urlOfBytes(cacheKey, load)
      .then((u) => { if (alive) setUrl(u); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [cacheKey]);

  if (failed) return <span style={{ color: '#3a3a44', fontSize: 18 }} title="Couldn't read this model">?</span>;
  if (!url) return <span className="spinner" style={{ width: 14, height: 14 }} />;
  return <img src={url} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />;
}

function useThumbnails(): ModelThumbnails | null {
  const ref = useRef<ModelThumbnails | null>(null);
  const [, force] = useState(0);
  useEffect(() => {
    const t = new ModelThumbnails({ resolver: null, converter });
    ref.current = t;
    force((n) => n + 1);
    return () => { t.dispose(); ref.current = null; };
  }, []);
  return ref.current;
}

const Row = ({ children }: { children: React.ReactNode }) => (
  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexShrink: 0, paddingTop: 14 }}>{children}</div>
);

function Busy({ label, detail }: { label: string; detail?: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '18px 0' }}>
      <span className="spinner" />
      <div>
        <div style={{ fontSize: 14 }}>{label}...</div>
        {detail ? <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>{detail}</div> : null}
      </div>
    </div>
  );
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
