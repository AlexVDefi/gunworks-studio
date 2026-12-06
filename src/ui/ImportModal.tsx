import { WEAPON_USE_LABEL } from '@core/model/weapon-use';
import { useEffect, useRef, useState } from 'react';
import { adoptMod, type SurveyedGun } from '@core/import/adopt';
import type { WeaponPackProject } from '@core/model/project';
import type { DiscoveredMod } from '../platform/mod-discovery';
import {
  pickModFolder, resolveAssets, scanMod,
  type AssetProgress, type PickedFolder, type ScannedMod, type ScanStep,
} from '../platform/mod-import';
import { resetAssetCache } from '../platform/asset-store';
import { modAnimRoot, rememberAnimDir } from '../platform/anim-out';
import { createResolver } from '@core/assets/path-resolve.js';
import { converter } from '../render/converter';
import { ModelThumbnails } from '../render/model-thumbs';
import { Info } from './Info';
import { IconBtn } from './icons';
import { Dialog } from './Dialog';

type Phase =
  | { kind: 'picking' }
  | { kind: 'choose'; picked: PickedFolder }
  | { kind: 'scanning'; step: ScanStep | null }
  | { kind: 'review'; scan: ScannedMod }
  | { kind: 'reading'; progress: AssetProgress | null }
  | { kind: 'error'; message: string };

export function ImportModal({ onImported, onClose, animations = false }: {
  onImported: (project: WeaponPackProject, notes: string[]) => void;
  onClose: () => void;
  animations?: boolean;
}) {
  const cancelled = useRef(false);
  const close = () => { cancelled.current = true; onClose(); };
  const [phase, setPhase] = useState<Phase>({ kind: 'picking' });
  const [picks, setPicks] = useState<Set<string>>(new Set());
  const [takeover, setTakeover] = useState(false);

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        const picked = await pickModFolder();
        if (!picked) { onClose(); return; }
        if (!picked.mods.length) {
          setPhase({ kind: 'error', message: "No mod found in that folder. Pick the folder with mod.info in it, or a folder that holds several mods." });
          return;
        }
        if (picked.mods.length > 1) { setPhase({ kind: 'choose', picked }); return; }
        await runScan(picked, picked.mods[0]);
      } catch (e) {
        setPhase({ kind: 'error', message: msg(e) });
      }
    })();
  }, []);

  const runScan = async (picked: PickedFolder, mod: DiscoveredMod) => {
    setPhase({ kind: 'scanning', step: null });
    try {
      const scan = await scanMod(picked, mod, (step) => setPhase({ kind: 'scanning', step }));
      setPicks(new Set(scan.survey.guns.filter((g) => g.use === 'firearm').map((g) => g.fullType)));
      setPhase({ kind: 'review', scan });
    } catch (e) {
      setPhase({ kind: 'error', message: msg(e) });
    }
  };

  const doImport = async (scan: ScannedMod) => {
    setPhase({ kind: 'reading', progress: null });
    try {
      const whole = takeover && !animations;
      const chosen = scan.survey.guns.map((g) => g.fullType).filter((ft) => whole || picks.has(ft));
      const assets = await resolveAssets(scan, chosen, (progress) => setPhase({ kind: 'reading', progress }), { whole });
      if (cancelled.current) return;
      resetAssetCache();
      const { project, notes } = adoptMod({
        index: scan.index, survey: scan.survey, picks: chosen, layout: scan.layout, assets, takeover: whole,
      });
      if (!animations) { onImported(project, notes); return; }
      const root = await modAnimRoot(scan.mod, scan.layout.mediaSplit);
      const mod = root ? await rememberAnimDir(project.id, 'mod', root) : undefined;
      onImported({
        ...project,
        meta: { ...project.meta, name: `${scan.survey.name} animations` },
        animOnly: { out: 'mod', ...(mod ? { mod } : {}) },
      }, []);
    } catch (e) {
      setPhase({ kind: 'error', message: msg(e) });
    }
  };

  return (
    <Dialog onClose={close} label={animations ? "Animate a mod's guns" : 'Import a mod'} style={{
        width: 660, maxWidth: 'calc(100vw - 40px)', maxHeight: 'calc(100vh - 40px)',
        display: 'flex', flexDirection: 'column', textAlign: 'left', padding: 24,
      }}>
      {phase.kind === 'picking' ? <Busy label="Choose the mod folder" /> : null}

      {phase.kind === 'choose' ? (
        <ChooseMod picked={phase.picked} onPick={(m) => void runScan(phase.picked, m)} onClose={close} />
      ) : null}

      {phase.kind === 'scanning' ? (
        <Busy label={phase.step ? `Reading the ${phase.step.step}` : 'Reading the mod'}
          detail={phase.step ? `${phase.step.count} found` : undefined} />
      ) : null}

      {phase.kind === 'reading' ? (
        <Busy
          label="Copying models and textures"
          detail={phase.progress ? `${phase.progress.done} of ${phase.progress.total}: ${phase.progress.name}` : undefined}
        />
      ) : null}

      {phase.kind === 'review' ? (
        <ImportReview
          scan={phase.scan}
          animations={animations}
          takeover={takeover && !animations}
          onTakeover={setTakeover}
          picks={picks}
          onToggle={(ft) => setPicks((s) => {
            const next = new Set(s);
            if (next.has(ft)) next.delete(ft); else next.add(ft);
            return next;
          })}
          onAll={(on) => setPicks(on ? new Set(phase.scan.survey.guns.map((g) => g.fullType)) : new Set())}
          onImport={() => void doImport(phase.scan)}
          onClose={close}
        />
      ) : null}

      {phase.kind === 'error' ? (
        <>
          <Head onClose={close} color="var(--danger-soft)">Couldn't read that mod</Head>
          <div style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.6 }}>{phase.message}</div>
          <Row><button className="secondary" onClick={close}>Close</button></Row>
        </>
      ) : null}
    </Dialog>
  );
}

function ChooseMod({ picked, onPick, onClose }: {
  picked: PickedFolder; onPick: (m: DiscoveredMod) => void; onClose: () => void;
}) {
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
        <span style={{ fontSize: 17, fontWeight: 700 }}>Which mod?</span>
        <span className="pill" style={{ fontSize: 10, padding: '0 7px' }}>{picked.mods.length}</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 320, overflow: 'auto', marginBottom: 16 }}>
        {picked.mods.map((m) => (
          <button key={m.key} className="secondary" style={{ textAlign: 'left', padding: '9px 12px' }}
            onClick={() => onPick(m)}>
            <div style={{ fontSize: 13 }}>{m.name}</div>
            <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>{m.infoId || m.modId}</div>
          </button>
        ))}
      </div>
      <Row><button className="secondary" onClick={onClose}>Cancel</button></Row>
    </>
  );
}

function ImportReview({ scan, animations, takeover, onTakeover, picks, onToggle, onAll, onImport, onClose }: {
  scan: ScannedMod;
  animations: boolean;
  takeover: boolean;
  onTakeover: (on: boolean) => void;
  picks: Set<string>;
  onToggle: (fullType: string) => void;
  onAll: (on: boolean) => void;
  onImport: () => void;
  onClose: () => void;
}) {
  const { survey, layout } = scan;
  const thumbs = useModThumbs(scan);
  const chosen = survey.guns.filter((g) => takeover || picks.has(g.fullType));
  const firearms = survey.guns.filter((g) => g.use === 'firearm').length;
  const brings = new Set(chosen.flatMap((g) => g.brings));
  const registrations = survey.registrations.reduce((n, r) => n + r.found, 0);
  const whole = scan.index.whole;
  const loot = whole ? whole.lua.flatMap((l) => l.loot) : [];
  const lootSpots = new Set(loot.map((l) => `${l.container} ${l.item}`)).size;
  const lootContainers = new Set(loot.map((l) => l.container)).size;
  const keptLua = whole ?whole.files.filter((f) => f.toLowerCase().endsWith('.lua') && !whole.lua.some((l) => l.retirable && l.path === f)).length : 0;

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 12, flexShrink: 0, minWidth: 0 }}>
        <span style={{ fontSize: 17, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{survey.name}</span>
        {survey.author ? <span style={{ fontSize: 12, color: 'var(--muted)', flexShrink: 0 }}>{survey.author}</span> : null}
      </div>

      {animations ? (
        <div role="status" style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.5, marginBottom: 14, flexShrink: 0 }}>
          Animations only. The mod's guns, ammo and stats stay as they are, and exporting only writes animation files.
        </div>
      ) : <>
      <div role="group" aria-label="What to import" style={{ display: 'flex', gap: 6, marginBottom: 6, flexShrink: 0 }}>
        <button className={takeover ? 'secondary' : undefined} style={{ flex: 1 }} aria-pressed={!takeover} onClick={() => onTakeover(false)}>
          Pick guns
        </button>
        <button className={takeover ? undefined : 'secondary'} style={{ flex: 1 }} aria-pressed={takeover} disabled={!whole} onClick={() => onTakeover(true)}>
          Whole mod
        </button>
      </div>
      <div role="status" style={{ fontSize: 12, color: takeover ? 'var(--warn)' : 'var(--muted)', lineHeight: 1.5, marginBottom: 14, flexShrink: 0 }}>
        {takeover
          ? "Nothing is written yet. Your first export into this folder replaces the mod's original files that Gunworks takes over."
          : "This mod isn't changed. The guns you pick go into a new project."}
      </div>
      </>}

      <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
      <div style={{ display: 'flex', gap: 6, marginBottom: 14, flexWrap: 'wrap' }}>
        <span className="pill">{survey.modId}</span>
        <span className="pill">{firearms} gun{firearms === 1 ? '' : 's'}</span>
        {survey.guns.length > firearms ? <span className="pill" title="Spawners, grenades, knives and so on. They're imported, but don't get the gun steps.">{survey.guns.length - firearms} not firearms</span> : null}
        <span className="pill">{survey.counts.models} models</span>
        <span className="pill">{layout.kind === 'contents' ? 'Workshop layout' : 'Flat layout'}{layout.buildFolder ? ` ${layout.buildFolder}` : ''}</span>
      </div>

      {survey.guns.length ? (
        <>
          <div className="seclabel" style={{ marginBottom: 8, display: 'flex', alignItems: 'center' }}>
            <span style={{ flex: 1 }}>{takeover ? 'All guns' : 'Guns'}</span>
            {takeover ? null : (
              <button className="secondary" style={{ fontSize: 11.5, padding: '3px 9px' }}
                onClick={() => onAll(picks.size !== survey.guns.length)}>
                {picks.size === survey.guns.length ? 'Select none' : 'Select all'}
              </button>
            )}
          </div>
          <div style={{
            display: 'flex', flexDirection: 'column', gap: 2, marginBottom: 14,
            maxHeight: 330, overflow: 'auto',
          }}>
            {[...survey.guns].sort((a, b) => Number(a.use !== 'firearm') - Number(b.use !== 'firearm')).map((g) => {
              const on = takeover || picks.has(g.fullType);
              const detail = g.use !== 'firearm' ? '' : [
                feedLabel(g.feedsFromMagazine),
                g.parts.length ? `${g.parts.length} part${g.parts.length === 1 ? '' : 's'}` : null,
              ].filter(Boolean).join(', ');
              return (
                <button
                  key={g.fullType}
                  onClick={() => { if (!takeover) onToggle(g.fullType); }}
                  title={g.use !== 'firearm' ? g.fullType : g.notes.length ? g.notes[0] : `${g.fullType}, ${detail}`}
                  style={{
                    all: 'unset', cursor: 'pointer', display: 'flex', gap: 9, alignItems: 'center',
                    padding: '4px 8px', borderRadius: 6,
                    background: on ? 'var(--accent-fill)' : 'transparent',
                    border: `1px solid ${on ? 'var(--accent)' : 'transparent'}`,
                  }}
                >
                  <span className={`stationdot ${on ? 'done' : ''}`} style={{ flexShrink: 0 }} />
                  <span style={{
                    width: 46, height: 26, flexShrink: 0, borderRadius: 4, overflow: 'hidden',
                    background: 'var(--inset-deep)', display: 'grid', placeItems: 'center',
                  }}>
                    {thumbs && g.meshPath ? (
                      <GunThumb thumbs={thumbs} gun={g} modId={survey.modId} />
                    ) : null}
                  </span>
                  <span style={{
                    flex: 1, minWidth: 0, fontSize: 12.5,
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>{g.displayName}</span>
                  {g.use !== 'firearm' ? <span style={{ fontSize: 11, color: 'var(--muted)', flexShrink: 0 }}>{WEAPON_USE_LABEL[g.use]}</span> : null}
                  {g.use !== 'firearm' ? null : g.notes.length ? (
                    <span style={{ fontSize: 11, color: 'var(--warn)', flexShrink: 0 }}>check this</span>
                  ) : (
                    <span style={{ fontSize: 11, color: 'var(--muted)', flexShrink: 0 }}>{detail}</span>
                  )}
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <div
          style={{
            background: 'var(--inset)', borderRadius: 7,
            padding: '11px 13px', fontSize: 12.5, color: 'var(--muted)', marginBottom: 14,
          }}
          title="Only guns can be imported"
        >
          This mod has no guns
        </div>
      )}

      {animations ? null : <>
      <div className="seclabel" style={{ marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
        Also imported
        <Info
          what="What's imported with the guns"
          effect={takeover
            ? "Each gun's reload and ammo are read from the mod's Lua."
            : 'Models, textures and icons are copied in.'}
        />
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 16 }}>
        {takeover && whole ? (
          <>
            <span className="pill">{survey.counts.items} items</span>
            <span className="pill">{survey.counts.models} models</span>
            {whole.verbatim.length ? <span className="pill" title="Recipes and other blocks">{whole.verbatim.length} recipes</span> : null}
            {whole.translations.length ? <span className="pill">{whole.translations.length} translation files</span> : null}
            <span className="pill">mod.info</span>
            {lootSpots ? (
              <span className="pill" title={`${lootSpots} placements across ${lootContainers} containers`}>
                {lootSpots} loot spots
              </span>
            ) : null}
            {keptLua ? (
              <span className="pill" title="They do more than register guns, so they're kept unchanged">
                {keptLua} Lua file{keptLua === 1 ? '' : 's'} kept
              </span>
            ) : null}
          </>
        ) : (
          <>
            {brings.size ? (
              <span className="pill" title="Magazines, rounds and parts these guns use">
                {brings.size} more item{brings.size === 1 ? '' : 's'}
              </span>
            ) : null}
            <span className="pill">models, textures, icons</span>
            {registrations ? (
              <span
                className="pill"
                style={{ color: 'var(--warn)' }}
                title={`The mod registers ${registrations} thing${registrations === 1 ? '' : 's'} with Gunworks. Only the reloads and their animations are imported.`}
              >
                Reloads only, no grips
              </span>
            ) : null}
          </>
        )}
      </div>
      </>}

      </div>

      <Row>
        <button className="secondary" onClick={onClose}>Cancel</button>
        <button disabled={!chosen.length} onClick={onImport}>
          {takeover ? 'Take over this mod'
            : !chosen.length ? 'Pick a gun first'
              : `${animations ? 'Animate' : 'Import'} ${chosen.length} gun${chosen.length === 1 ? '' : 's'}`}
        </button>
      </Row>
    </>
  );
}

const feedLabel = (magazine: boolean) => (magazine ? 'Magazine fed' : 'Loaded round by round');

const Row = ({ children }: { children: React.ReactNode }) => (
  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexShrink: 0, paddingTop: 14 }}>
    {children}
  </div>
);

const Head = ({ children, onClose, color }: { children: React.ReactNode; onClose: () => void; color?: string }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexShrink: 0 }}>
    <div style={{ flex: 1, minWidth: 0, fontSize: 17, fontWeight: 700, color }}>{children}</div>
    <IconBtn icon="x" title="Close" onClick={onClose} style={{ border: 0, background: 'transparent', color: 'var(--muted)' }} />
  </div>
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

function GunThumb({ thumbs, gun, modId }: { thumbs: ModelThumbnails; gun: SurveyedGun; modId: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!gun.meshPath) { setFailed(true); return; }
    let alive = true;
    setUrl(null); setFailed(false);
    const [file, sub] = gun.meshPath.split('|');
    thumbs.url({
      key: `${modId}:${gun.fullType}`,
      fullType: gun.fullType,
      module: modId,
      name: gun.modelName ?? gun.name,
      mesh: file.trim(),
      subMesh: sub?.trim() || undefined,
      texture: gun.texturePath,
      scale: 1,
      isStatic: false,
      attachments: {},
      folder: '',
      use: 'weapon',
      source: modId,
      isMod: true,
      usedBy: [gun.fullType],
    })
      .then((u) => { if (alive) setUrl(u); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [thumbs, gun, modId]);

  if (failed) return <span style={{ color: '#3a3a44', fontSize: 12 }} title="Couldn't read this model">?</span>;
  if (!url) return <span className="spinner" style={{ width: 11, height: 11 }} />;
  return <img src={url} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />;
}

function useModThumbs(scan: ScannedMod): ModelThumbnails | null {
  const ref = useRef<ModelThumbnails | null>(null);
  const [, force] = useState(0);
  useEffect(() => {
    const t = new ModelThumbnails({ resolver: createResolver(scan.sources), converter });
    ref.current = t;
    force((n) => n + 1);
    return () => { t.dispose(); ref.current = null; };
  }, [scan]);
  return ref.current;
}
