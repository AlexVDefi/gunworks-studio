import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { converter } from '../render/converter';
import { RigViewportChar, charEngineOn } from './RigViewportChar';
import { useProjectApi, useProjectSelector } from '../state/project-context';
import { STATIONS, gunStations, nextStation, stationById, type StationId } from './stations';
import { StationRail, STATION_ICON } from './StationRail';
import { Icon, IconBtn } from './icons';
import { Info } from './Info';
import { Viewport, type IconPose, type ViewportHandle } from './Viewport';
import { ModelStation } from './stations/ModelStation';
import { AttachmentsStation, pendingPlace } from './stations/AttachmentsStation';
import { IconStation } from './stations/IconStation';
import { AmmoStation, FireStation, StatsStation } from './stations/StatsStation';
import { LootStation, SoundStation, TextStation } from './stations/PartsStation';
import { LibraryLink } from './stations/LibraryLink';
import type { PackTabId } from '@core/validate/stations-shared';
import { CraftStation } from './stations/CraftStation';
import { AnimationStation } from './stations/AnimationStation';
import { ProblemRow, useFindings } from './Problems';
import { useAssetEpoch } from '../state/use-assets';
import { modelMesh } from '../platform/model-mesh';
import { iconParts, shownParts, type ShownPart } from '@core/model/fitted';
import { iconSettings, type IconSettings } from '@core/model/icon-settings';
import { externalModel, type ExternalModel } from '../platform/external-model';
import { isWeapon } from '@core/model/project';
import { actionOpenAt } from '@core/anim/action';
import type { MeshInput, PartMount, PointMarker, Socket } from '../viewport/weapon-engine';
import { editPath } from '@core/model/patch';
import { WEAPON_HAND_BONE, type BodyInput, type HoldSpec } from '../viewport/rig-engine';
import type { ReloadStage } from '@core/model/project';
import { RigViewport } from './RigViewport';
import type { Workspace } from '../platform/install';
import { useRigInputs, type AnimTarget } from './use-rig-inputs';

const loadToken = (clipId: string, geometry: string) => `${clipId}|${geometry}`;
import { bakeClip } from '@core/anim/bake';
import { ensureBytes } from '../platform/asset-store';
import { DropOverlay } from './DropOverlay';
import { ModelDropZone } from './ModelDropZone';
import { useFileDrop } from './use-file-drop';
import { importInto } from './stations/ModelStation';
import { planDrop } from '@core/model/asset-routing';

const PANEL_MIN = 300;
const PANEL_MAX = 560;

export function Bench({ fullType, install, ws, onConnectInstall, rigBody, onOpenStation, onOpenTab, station: askedStation, stationAt }: {
  fullType: string;
  onOpenTab?: (tab: PackTabId) => void;
  station?: StationId;
  stationAt?: number;
  install?: FileSystemDirectoryHandle | null;
  ws?: Workspace | null;
  onConnectInstall?: () => void | Promise<void>;
  rigBody?: BodyInput | null;
  onOpenStation?: (id: StationId) => void;
}) {
  const { store, dispatch } = useProjectApi();
  const [panelW, setPanelW] = useState(() => Number(localStorage.getItem('gw-panel-w')) || 380);
  const animOnly = useProjectSelector(['animOnly'], useCallback((p) => Boolean(p.animOnly), []));
  const [picked, setActive] = useState<StationId>(askedStation ?? 'model');
  const active: StationId = animOnly ? 'animation' : picked;
  useEffect(() => { if (askedStation) setActive(askedStation); }, [askedStation, stationAt]);
  const dragging = useRef(false);

  const findings = useFindings();
  const stations = useProjectSelector(
    [],
    useCallback((p) => gunStations(p, fullType, findings), [fullType, findings]),
  );
  const gun = useProjectSelector(['scripts', 'items', fullType], useCallback((p) => p.scripts.items[fullType], [fullType]));

  const assetEpoch = useAssetEpoch();

  const dropTarget = useProjectSelector(['scripts'], useCallback((p) => {
    const g = p.scripts.items[fullType];
    if (!g || !isWeapon(g)) return null;
    const m = p.scripts.models[g.modelId];
    if (!m) return null;
    const mesh = m.meshAssetId ? p.assets.records[m.meshAssetId] : undefined;
    return {
      modelId: g.modelId,
      stem: mesh?.fileName ?? mesh?.externalPath ?? undefined,
      hasMesh: Boolean(m.meshAssetId),
      hasTexture: Boolean(m.textureAssetId),
    };
  }, [fullType]));

  const [dropBusy, setDropBusy] = useState<string | null>(null);
  const [dropError, setDropError] = useState<string | null>(null);
  const onDropFiles = useCallback((files: File[]) => {
    const t = dropTarget;
    if (!t) return;
    const plan = planDrop(files.map((f) => f.name), t.stem);
    if (plan.mesh == null && plan.texture == null) {
      setDropError("Can't use that file. Drop a model (.x, .fbx, .glb) or a texture (.png, .jpg).");
      return;
    }
    setDropError(null);
    void (async () => {
      try {
        if (plan.mesh != null) {
          setDropBusy('Reading the model');
          await importInto(files[plan.mesh], 'mesh', t.modelId, dispatch);
        }
        if (plan.texture != null) {
          setDropBusy('Reading the texture');
          await importInto(files[plan.texture], 'texture', t.modelId, dispatch);
        }
        if (!DRAWS_IN_VIEWPORT.has(active)) setActive('model');
      } catch (e) {
        setDropError(e instanceof Error ? e.message : String(e));
      } finally {
        setDropBusy(null);
      }
    })();
  }, [dropTarget, dispatch, active]);

  const drop = useFileDrop(dropTarget ? onDropFiles : null);
  const [browseNonce, setBrowseNonce] = useState(0);
  const viewport = useRef<ViewportHandle | null>(null);
  const [picking, setPicking] = useState<string | null>(null);

  const [animStage, setAnimStage] = useState<ReloadStage>('load');
  const [gripClipId, setGripClipId] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [seek, setSeek] = useState(0);
  const playhead = useRef(0);
  const animTarget = useMemo<AnimTarget>(
    () => (gripClipId ? { kind: 'grip', clipId: gripClipId } : { kind: 'reload', stage: animStage }),
    [gripClipId, animStage],
  );
  const rig = useRigInputs(fullType, animTarget);
  const charCtx = useMemo(() => {
    const resolver = (ws as { index?: { resolver?: unknown } } | null | undefined)?.index?.resolver;
    return resolver ? { resolver, converter } : null;
  }, [ws]);
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as { __clipGlb?: Uint8Array | null; __clipFormat?: string };
    w.__clipGlb = rig.clipGlb;
    w.__clipFormat = rig.clipFormat;
    (w as { __poseExport?: unknown }).__poseExport = async (opts: { withoutSolve?: boolean } = {}) => {
      const p = store.get(), found = rig.clipId ? p.anims.clips[rig.clipId] : null;
      if (!found || found.source.kind !== 'baseDelta') return null;
      const clip = opts.withoutSolve ? { ...found, source: { ...found.source, solved: undefined } } : found;
      const base = found.source.baseClip;
      const rec = Object.values(p.assets.records).find((r) => r.kind === 'clip' && r.fileName === `${base}.x`);
      const bytes = rec ? await ensureBytes(rec) : null;
      if (!bytes) return null;
      const baked = bakeClip(clip, new TextDecoder('latin1').decode(bytes));
      const glb = await converter.convertToGlb(new TextEncoder().encode(baked.text), 'x');
      return { glb, text: baked.text, warnings: baked.warnings, bones: baked.bones, source: clip.source };
    };
  }, [rig.clipGlb, rig.clipFormat, rig.clipId, store]);
  const [loop, setLoop] = useState(false);

  const hold = useProjectSelector(['scripts', 'models'], useCallback((p): HoldSpec | null => {
    const g = p.scripts.items[fullType];
    if (!g || !isWeapon(g)) return null;
    const m = p.scripts.models[g.modelId];
    return { bone: WEAPON_HAND_BONE, socket: m?.attachments[WEAPON_HAND_BONE] ?? null };
  }, [fullType]));
  const showRig = active === 'animation' && Boolean(rig.clipGlb);

  const meshKey = useProjectSelector(['scripts', 'models'], useCallback((p) => {
    const g = p.scripts.items[fullType];
    if (!g || !isWeapon(g)) return null;
    const m = p.scripts.models[g.modelId];
    if (!m?.meshAssetId) return null;
    const mesh = p.assets.records[m.meshAssetId];
    const tex = m.textureAssetId ? p.assets.records[m.textureAssetId] : undefined;
    const idOf = (r: { sha256: string; id: string }) => r.sha256 || r.id;
    return mesh ? `${idOf(mesh)}|${tex ? idOf(tex) : ''}|${m.subMesh ?? ''}|${m.scale}` : null;
  }, [fullType]));

  const [mesh, setMesh] = useState<MeshInput | null>(null);
  useEffect(() => {
    let live = true;
    if (!meshKey) { setMesh(null); return; }
    void (async () => {
      const p = store.get();
      const g = p.scripts.items[fullType];
      if (!g || !isWeapon(g)) return;
      const out = await modelMesh(p, g.modelId);
      if (live) setMesh(out);
    })();
    return () => { live = false; };
  }, [meshKey, fullType, store, assetEpoch]);

  const openModel = useProjectSelector(['gunworks', 'weapons', fullType], useCallback(
    (p) => p.gunworks.weapons[fullType]?.animatedParts?.models?.open?.split('.').pop() ?? null, [fullType]));
  const [openMesh, setOpenMesh] = useState<MeshInput | null>(null);
  useEffect(() => {
    let live = true;
    if (!openModel) { setOpenMesh(null); return; }
    void (async () => {
      const out = await modelMesh(store.get(), openModel);
      if (live) setOpenMesh(out);
    })();
    return () => { live = false; };
  }, [openModel, store, assetEpoch]);
  const [actionOpen, setActionOpen] = useState(false);
  const actionOpenRef = useRef(false);
  const trackTime = (t: number) => {
    playhead.current = t;
    const open = openModel ? actionOpenAt(rig.events, t) : false;
    if (open !== actionOpenRef.current) { actionOpenRef.current = open; setActionOpen(open); }
  };
  useEffect(() => { trackTime(playhead.current); }, [rig.events, openModel]);

  const markers = useProjectSelector(['scripts'], useCallback((p): PointMarker[] => {
    const g = p.scripts.items[fullType];
    if (!g || !isWeapon(g)) return [];
    const m = p.scripts.models[g.modelId];
    if (!m) return [];
    return g.attachments
      .map((a) => ({ a, t: m.attachments[a.attachmentNameParent] }))
      .filter((x) => x.t && (x.t.offset.some((n) => n !== 0) || x.t.rotate.some((n) => n !== 0)))
      .map((x) => ({ id: x.a.attachmentNameParent, label: x.a.attachmentNameParent, socket: x.t! }));
  }, [fullType]));

  const [showOn, setShowOn] = useState<Record<string, string>>({});
  useEffect(() => { setShowOn({}); }, [fullType]);
  const iconMode = active === 'icon';
  const shownKey = useProjectSelector([], useCallback((p): string => JSON.stringify(
    iconMode ? iconParts(p, fullType, iconSettings(p, fullType).parts) : shownParts(p, fullType, showOn),
  ), [fullType, showOn, iconMode]));
  const iconKey = useProjectSelector([], useCallback((p): string => (iconMode ? JSON.stringify(iconSettings(p, fullType)) : ''), [fullType, iconMode]));
  const icon = useMemo(() => {
    if (!iconKey) return null;
    const s = JSON.parse(iconKey) as IconSettings;
    return {
      turn: s.turn, tilt: s.tilt, roll: s.roll, padding: s.padding, flip: s.flip,
      lighting: { ambient: [s.ambient, s.ambient, s.ambient], keyDir: s.lightDir, keyColour: [s.light, s.light, s.light] },
    };
  }, [iconKey]);
  const setIconPose = useCallback((pose: Partial<IconPose>) => {
    const keys = Object.keys(pose) as Array<keyof IconPose>;
    dispatch({
      label: keys.length === 1 && keys[0] === 'padding' ? 'Change the icon padding' : 'Turn the icon',
      ops: keys.map((k) => ({ op: 'set' as const, path: ['iconSettings', fullType, k], value: pose[k] })),
      coalesceKey: `icon-pose:${fullType}:${keys.join(',')}`,
    });
  }, [dispatch, fullType]);
  const partMeshes = useRef(new Map<string, ExternalModel | null>());
  const [fitted, setFitted] = useState<Array<{ id: string; mount: PartMount }>>([]);
  const [shownMissing, setShownMissing] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void (async () => {
      const list = JSON.parse(shownKey) as ShownPart[];
      const out: Array<{ id: string; mount: PartMount }> = [];
      const missing: string[] = [];
      for (const x of list) {
        const key = x.modelId ? `pack:${x.modelId}` : `ext:${x.external}`;
        let m = partMeshes.current.get(key);
        if (m === undefined) {
          if (x.modelId) {
            const mesh = await modelMesh(store.get(), x.modelId);
            m = mesh ? { mesh, attachments: {} } : null;
          } else {
            m = await externalModel(ws, x.external!);
          }
          partMeshes.current.set(key, m);
        }
        if (!m) { missing.push(x.item); continue; }
        const self = x.modelId ? x.self ?? null : m.attachments[x.selfName] ?? null;
        out.push({ id: x.slotId, mount: { parent: x.parent, self, mesh: m.mesh, point: x.parentName } });
      }
      if (live) { setFitted(out); setShownMissing(missing); }
    })();
    return () => { live = false; };
  }, [shownKey, store, assetEpoch, ws]);
  useEffect(() => { partMeshes.current.clear(); }, [assetEpoch, ws]);
  const showsParts = active === 'attachments';
  const moveSpot = useCallback((name: string, t: Socket) => {
    const g = store.get().scripts.items[fullType];
    if (!g || !isWeapon(g)) return;
    const was = store.get().scripts.models[g.modelId]?.attachments[name];
    if (was && JSON.stringify([was.offset, was.rotate]) === JSON.stringify([t.offset, t.rotate])) return;
    dispatch(editPath(`Move ${name}`, ['scripts', 'models', g.modelId, 'attachments', name], { ...was, ...t }));
  }, [store, dispatch, fullType]);
  const [spot, setSpot] = useState<string | null>(null);
  const slotNameKey = useProjectSelector(['scripts'], useCallback((p): string => {
    const g = p.scripts.items[fullType];
    return JSON.stringify(g && isWeapon(g) ? g.attachments.map((a) => [a.id, a.attachmentNameParent]) : []);
  }, [fullType]));
  const slotNames = useMemo(() => new Map(JSON.parse(slotNameKey) as Array<[string, string]>), [slotNameKey]);
  const spotName = spot ? slotNames.get(spot) ?? null : null;
  const selectMarker = useCallback((name: string) => {
    if (spot && slotNames.get(spot) === name) return;
    const id = [...slotNames].find(([, n]) => n === name)?.[0];
    if (id) setSpot(id);
  }, [spot, slotNames]);
  const muzzle = useProjectSelector(['scripts'], useCallback((p) => {
    const g = p.scripts.items[fullType];
    return g && isWeapon(g) ? p.scripts.models[g.modelId]?.attachments.muzzle ?? null : null;
  }, [fullType]));

  useEffect(() => {
    const move = (e: MouseEvent) => {
      if (dragging.current) {
        setPanelW(Math.min(PANEL_MAX, Math.max(PANEL_MIN, window.innerWidth - e.clientX - 24)));
        return;
      }
    };
    const up = () => {
      if (dragging.current) {
        dragging.current = false;
        document.body.style.cursor = '';
        localStorage.setItem('gw-panel-w', String(panelW));
      }
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
  }, [panelW]);

  const next = useMemo(() => nextStation(stations, active), [stations, active]);
  const state = stations[active];
  const station = stationById(active);
  const here = useMemo(() => findings.filter((f) => f.where.gun === fullType && f.where.station === active && f.severity !== 'info'), [findings, fullType, active]);

  const go = (id: StationId) => { setActive(id); onOpenStation?.(id); };

  const showViewport = true;

  return (
    <div style={{
      display: 'flex', flex: 1, minHeight: 0,
      justifyContent: showViewport ? undefined : 'center',
    }}>
      <DropOverlay active={drop.active} names={drop.names} stem={dropTarget?.stem} />
      {dropBusy || dropError ? (
        <div
          role="status"
          style={{
            position: 'fixed', left: '50%', bottom: 22, transform: 'translateX(-50%)', zIndex: 80,
            display: 'flex', alignItems: 'center', gap: 9, maxWidth: 'min(560px, 88vw)',
            padding: '9px 14px', borderRadius: 9, fontSize: 12.5, lineHeight: 1.5,
            background: 'rgba(20,20,26,0.97)',
            border: `1px solid ${dropError ? '#7a2a2a88' : 'var(--line)'}`,
            boxShadow: '0 8px 28px rgba(0,0,0,0.45)',
          }}
        >
          {dropBusy ? <span className="spinner" /> : null}
          <span style={{ color: dropError ? 'var(--danger-soft)' : 'var(--text)' }}>{dropError ?? dropBusy}</span>
          {dropError ? (
            <button className="secondary" style={{ fontSize: 11.5, padding: '3px 9px' }}
              onClick={() => setDropError(null)}>Dismiss</button>
          ) : null}
        </div>
      ) : null}

      {animOnly ? null : <StationRail stations={stations} active={active} onPick={go} />}
      {showViewport ? (
      <div style={{ flex: 1, minWidth: 320, display: 'flex', flexDirection: 'column', position: 'relative' }}>
      <div style={{
        flex: 1, minHeight: 200, position: 'relative', background: 'var(--inset)', overflow: 'hidden',
      }}>
        {showRig ? (charEngineOn() ? (
          <RigViewportChar
            ctx={charCtx}
            clipGlb={rig.clipGlb}
            clipFormat={rig.clipFormat}
            clipSrc={rig.clipSrc}
            gun={actionOpen && openMesh ? openMesh : mesh}
            hold={hold}
            props={rig.props}
            events={rig.events}
            playing={playing}
            seek={seek}
            onTime={trackTime}
            emptyHint="Connect your game folder to see the character"
            clipId={rig.clipGlbFor && rig.clipGlbKey ? loadToken(rig.clipGlbFor, rig.clipGlbKey) : null}
            loop={loop}
          />
        ) : (
          <RigViewport
            body={rigBody ?? null}
            clipGlb={rig.clipGlb}
            clipFormat={rig.clipFormat}
            gun={actionOpen && openMesh ? openMesh : mesh}
            hold={hold}
            props={rig.props}
            events={rig.events}
            playing={playing}
            seek={seek}
            onTime={trackTime}
            emptyHint="Connect your game folder to see the character"
            loop={loop}
          />
        )) : (
        <Viewport
          ref={viewport}
          mesh={mesh}
          markers={showsParts ? markers : []}
          parts={showsParts || iconMode ? fitted : NO_PARTS}
          icon={icon}
          onIconPose={setIconPose}
          selectedMarkerId={picking ?? spotName}
          muzzle={muzzle}
          picking={Boolean(picking)}
          onPick={(hit) => { if (picking) pendingPlace.current?.(picking, hit); }}
          onMoveMarker={showsParts ? moveSpot : undefined}
          onSelectMarker={showsParts ? selectMarker : undefined}
          emptyHint={viewportHint(active, Boolean(state.locked))}
          emptyAction={active === 'model' && dropTarget ? (
            <ModelDropZone
              onFiles={onDropFiles}
              onBrowse={() => setBrowseNonce((n) => n + 1)}
              hasMesh={dropTarget.hasMesh}
              hasTexture={dropTarget.hasTexture}
            />
          ) : undefined}
        />
        )}
      </div>

      {showRig ? (
        <PreviewBar
          playhead={playhead}
          playing={playing}
          loop={loop}
          onTogglePlay={() => setPlaying((v) => !v)}
          onReplay={() => { setSeek(0); setPlaying(true); }}
          onToggleLoop={() => setLoop((v) => !v)}
          onScrub={(t) => { setPlaying(false); setSeek(t); }}
        />
      ) : null}
      </div>
      ) : null}

      {showViewport ? (
        <div
          onMouseDown={() => { dragging.current = true; document.body.style.cursor = 'col-resize'; }}
          className="pane-resize"
        />
      ) : null}

      <div style={{
        width: showViewport ? panelW : undefined,
        flex: showViewport ? undefined : 1,
        maxWidth: showViewport ? undefined : 760,
        flexShrink: 0, background: 'var(--panel)', borderLeft: showViewport ? undefined : '1px solid var(--line)',
        display: 'flex', flexDirection: 'column', overflow: 'hidden',
      }}>
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8, padding: '10px 10px 10px 14px',
          borderBottom: '1px solid var(--line)', flexShrink: 0,
        }}>
          <Icon name={STATION_ICON[active]} size={15} style={{ color: 'var(--muted)' }} />
          <span style={{ fontSize: 13.5, fontWeight: 700 }}>{station.label}</span>
          <Info what={STATION_COPY[active].what} effect={STATION_COPY[active].effect} field={STATION_COPY[active].field} />
          <div style={{ flex: 1 }} />
          {animOnly ? null : <>
          <IconBtn
            icon="left"
            title="Previous station"
            disabled={STATIONS[0].id === active}
            onClick={() => {
              const i = STATIONS.findIndex((s) => s.id === active);
              if (i > 0) go(STATIONS[i - 1].id);
            }}
          />
          {next ? (
            <button className="ibtn" style={{ fontSize: 12, padding: '4px 8px 4px 10px' }} onClick={() => go(next)} title={`Next: ${stationById(next).label}`}>
              {stationById(next).label}<Icon name="right" size={13} />
            </button>
          ) : (
            <span title="All set"style={{ color: 'var(--ok-text)', display: 'inline-grid' }}><Icon name="check" size={16} /></span>
          )}
          </>}
        </div>
        <div style={{ flex: 1, overflow: 'auto', padding: '14px 14px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {state.locked && station.needs && !animOnly ? (
            <LockedNotice why={station.needs.why} onGo={() => go(station.needs!.station)} />
          ) : null}
          {here.length ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {here.map((f) => <ProblemRow key={`${f.rule}:${f.id}`} finding={f} />)}
            </div>
          ) : null}
          {(
            <StationPanel
              station={active}
              fullType={fullType}
              gripClipId={gripClipId}
              onGripClip={(id) => {
                setGripClipId(id);
                if (id) { setSeek(0); setLoop(true); setPlaying(true); }
              }}
              browseNonce={browseNonce}
              viewport={viewport}
              picking={picking}
              setPicking={setPicking}
              gunName={gun && isWeapon(gun) ? gun.displayName : fullType}
              note={state.note}
              install={install}
              ws={ws}
              onConnectInstall={onConnectInstall}
              animStage={animStage}
              onAnimStage={(st) => { setGripClipId(null); setAnimStage(st); }}
              rigError={rig.error}
              onOpenTab={onOpenTab}
              attach={{ spot, setSpot, showOn, setShowOn, missing: shownMissing }}
            />
          )}
        </div>

      </div>
    </div>
  );
}

const DRAWS_IN_VIEWPORT = new Set<StationId>(['model', 'attachments', 'animation']);

function viewportHint(active: StationId, locked: boolean): string {
  if (active === 'model') return '';
  if (locked) return '';
  return 'No model yet';
}

type AnimClipEntry = { actor: string; format: string; isMod: boolean; clip: string };
const bobClipCache = new WeakMap<object, string[]>();

function vanillaBobClips(ws?: Workspace | null): string[] {
  const idx = (ws as { index?: { animClips?: AnimClipEntry[] } } | null | undefined)?.index;
  if (!idx?.animClips) return [];
  let hit = bobClipCache.get(idx);
  if (!hit) {
    hit = [...new Set(idx.animClips.filter((c) => !c.isMod && c.actor.toLowerCase() === 'bob' && c.format.toLowerCase() === 'x').map((c) => c.clip))].sort();
    bobClipCache.set(idx, hit);
  }
  return hit;
}

function StationPanel({ station, fullType, viewport, picking, setPicking, gunName, note, install, ws, onConnectInstall, animStage, onAnimStage, rigError, gripClipId, onGripClip, browseNonce, onOpenTab, attach }: {
  onOpenTab?: (tab: PackTabId) => void;
  attach: {
    spot: string | null; setSpot: (s: string | null) => void;
    showOn: Record<string, string>; setShowOn: (m: Record<string, string>) => void;
    missing: string[];
  };
  station: StationId;
  fullType: string;
  viewport: React.RefObject<ViewportHandle | null>;
  picking: string | null;
  setPicking: (s: string | null) => void;
  gunName: string;
  note?: string;
  install?: FileSystemDirectoryHandle | null;
  ws?: Workspace | null;
  onConnectInstall?: () => void | Promise<void>;
  animStage: ReloadStage;
  onAnimStage: (s: ReloadStage) => void;
  gripClipId: string | null;
  onGripClip: (id: string | null) => void;
  browseNonce: number;
  rigError: string | null;
}) {
  switch (station) {
    case 'model': return <ModelStation fullType={fullType} ws={ws} browseNonce={browseNonce} />;
    case 'attachments': return (
      <AttachmentsStation
        fullType={fullType} viewport={viewport} picking={picking} setPicking={setPicking}
        spot={attach.spot} setSpot={attach.setSpot} showOn={attach.showOn} setShowOn={attach.setShowOn}
        missing={attach.missing} hasGameFolder={Boolean(ws)} onOpenTab={onOpenTab}
      />
    );
    case 'stats': return <StatsStation fullType={fullType} ws={ws} />;
    case 'ammo': return <AmmoStation fullType={fullType} ws={ws} />;
    case 'fire': return <FireStation fullType={fullType} />;
    case 'sound': return <SoundStation fullType={fullType} ws={ws} />;
    case 'rules': return <LibraryLink text="Part rules apply to every gun." tab="parts" label="Open Parts library" onOpenTab={onOpenTab} />;
    case 'craft': return <CraftStation fullType={fullType} onOpenTab={onOpenTab} />;
    case 'icon': return <IconStation fullType={fullType} ws={ws} />;
    case 'animation': return (
      <AnimationStation
        fullType={fullType}
        install={install}
        onConnectInstall={onConnectInstall}
        stage={animStage}
        onStage={onAnimStage}
        rigError={rigError}
        gripClipId={gripClipId}
        onGripClip={onGripClip}
        baseClips={vanillaBobClips(ws)}
        ws={ws}
      />
    );
    case 'text': return <TextStation fullType={fullType} />;
    case 'loot': return <LootStation fullType={fullType} onOpenTab={onOpenTab} />;
    default: return <StationBody station={station} gunName={gunName} note={note} />;
  }
}

function LockedNotice({ why, onGo }: { why: string; onGo: () => void }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 9, background: 'var(--inset)',
      borderRadius: 6, padding: '7px 8px 7px 11px',
    }}>
      <Icon name="lock" size={13} style={{ color: 'var(--muted)' }} />
      <div style={{ flex: 1, fontSize: 12, lineHeight: 1.5, color: 'var(--muted)' }}>{why}</div>
      <IconBtn icon="arrowRight" title="Go there" onClick={onGo} />
    </div>
  );
}

function StationBody({ station, gunName, note }: { station: StationId; gunName: string; note?: string }) {
  const copy = STATION_COPY[station];
  return (
    <>
      <div style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.6 }}>
        {note ?? copy.blurb}
      </div>
      <div style={{
        marginTop: 4, padding: '10px 12px', background: 'var(--inset)',
        borderRadius: 6, fontSize: 12, color: 'var(--muted)',
      }}>
        Not built yet for {gunName}
      </div>
    </>
  );
}

const STATION_COPY: Record<StationId, { label: string; blurb: string; what: string; effect?: string; field?: string }> = {
  model: {
    label: 'Model', blurb: 'Gun model and textures',
    what: 'The 3D model the character holds',
    effect: 'Without a texture the gun shows up plain white in game',
    field: 'model script mesh + texture',
  },
  rules: {
    label: 'Part rules', blurb: 'What fits first and what clashes',
    what: 'Rules for which parts can go together',
    effect: "If a rule needs a part that isn't in this project, the part it's for can't be fitted, and the game won't say why",
    field: 'RequiredAttachment, UpgradeExclusives, DynamicAttachment, PreventRemoval',
  },
  craft: {
    label: 'Crafting', blurb: 'Let players build this gun',
    what: 'How a player makes this gun',
    effect: 'Optional. Without a recipe, players can still find it as loot.',
    field: 'craftRecipe',
  },
  attachments: {
    label: 'Attachments', blurb: 'Where parts go on the gun and which ones fit',
    what: 'Where scopes, lasers, stocks and bayonets sit, and which ones fit',
    effect: 'A spot in the wrong place makes the scope float beside the gun',
    field: 'ModelWeaponPart, model attachment offset/rotate, FoldingBipod, FoldingStock, Bayonet',
  },
  stats: {
    label: 'Stats', blurb: 'Damage, range and recoil',
    what: 'How the gun performs',
    effect: "Starts with the usual values for your gun type",
  },
  ammo: {
    label: 'Ammo', blurb: 'What it fires and how it loads',
    what: 'The ammo it uses and how it reloads',
    effect: "A magazine-fed gun with no magazine won't reload in game",
    field: 'AmmoType, MagazineType',
  },
  fire: {
    label: 'Fire', blurb: 'Fire modes, rate of fire and spread',
    what: 'Fire rate and spread',
    field: 'RateOfFire rpm, spread',
  },
  animation: {
    label: 'Animation', blurb: 'The reload, the grip and any props in the hands',
    what: 'The reload animation and how the gun is held',
    effect: "If you skip it, the gun uses the game's animations for its type",
    field: 'GunworksReloadAnim',
  },
  sound: {
    label: 'Sound', blurb: 'Firing, racking and reloading sounds',
    what: 'What the gun sounds like',
    effect: 'Every sound starts as the vanilla one',
  },
  icon: {
    label: 'Icon', blurb: 'Inventory picture, rendered from your model',
    what: 'The inventory picture',
    effect: 'Without one the item shows a blank square',
    field: 'media/textures/Item_*.png',
  },
  text: {
    label: 'Text', blurb: 'The name and description players read',
    what: 'What the gun is called in game',
    effect: 'Without a name the item shows its raw id',
    field: 'ItemName.json',
  },
  loot: {
    label: 'Where it spawns', blurb: 'The containers it turns up in',
    what: 'Where players find it',
    effect: "If you don't pick any containers it won't spawn, and only admins can give it out",
    field: 'ProceduralDistributions',
  },
};

const NO_PARTS: Array<{ id: string; mount: PartMount }> = [];

function PreviewBar({ playhead, playing, loop, onTogglePlay, onReplay, onToggleLoop, onScrub }: {
  playhead: React.MutableRefObject<number>;
  playing: boolean;
  loop: boolean;
  onTogglePlay: () => void;
  onReplay: () => void;
  onToggleLoop: () => void;
  onScrub: (t01: number) => void;
}) {
  const range = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    let id = 0;
    const tick = () => {
      if (range.current && document.activeElement !== range.current) range.current.value = String(playhead.current);
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playhead]);
  return (
    <div style={{
      position: 'absolute', left: 10, right: 10, bottom: 10, zIndex: 8, display: 'flex', alignItems: 'center', gap: 6,
      padding: '5px 8px', borderRadius: 8, background: 'rgba(14,14,19,.9)', border: '1px solid var(--line)',
    }}>
      <IconBtn icon={playing ? 'pause' : 'play'} title={playing ? 'Pause' : 'Play'} onClick={onTogglePlay} />
      <IconBtn icon="reset" title="Replay" onClick={onReplay} />
      <input ref={range} type="range" min={0} max={1} step={0.001} defaultValue={0} aria-label="Scrub"
        onChange={(e) => onScrub(Number(e.target.value))} style={{ flex: 1 }} />
      <IconBtn icon="refresh" title="Loop" active={loop} onClick={onToggleLoop} />
    </div>
  );
}
