import { useEffect, useRef, useState } from 'react';
import { CharacterEngine } from '../viewport/character-engine';
import type { Keyframes } from '@core/anim/pose-edit';
import type { ClipEvent, HoldTrack } from '@core/model/project';
import type { HoldSpec, PropInput } from '../viewport/rig-engine';
import type { MeshInput } from '../viewport/weapon-engine';
import type { TwistGizmo } from '../viewport/pose-controller';
import { TwistRing } from './RigViewport';
import { fromEngineKeys, mapHoldTicks, sameEdit, toEngineKeys } from '../viewport/engine-keys';

export const charEngineOn = (): boolean => {
  try { return localStorage.getItem('gw-char-engine') !== '0'; } catch { return true; }
};

const bufferIds = new WeakMap<Uint8Array, number>();
let nextBufferId = 0;
const bufferId = (b: Uint8Array): number => {
  let id = bufferIds.get(b);
  if (id === undefined) { id = ++nextBufferId; bufferIds.set(b, id); }
  return id;
};

export function RigViewportChar({
  ctx, clipGlb, clipFormat = 'x', clipSrc, gun, hold, props, events, playing, seek, onTime, emptyHint,
  posing, poseKeys, holds, autoKey, onPoseCommit, onPoseSelect, speed = 1, loop = false, onEngine, onLive, clipId, onClipLoaded,
  tickScale = 1,
}: {
  ctx: { resolver: unknown; converter: unknown } | null;
  clipGlb: Uint8Array | null;
  clipFormat?: 'x' | 'glb' | 'fbx';
  clipSrc?: string | null;
  gun: MeshInput | null;
  hold: HoldSpec | null;
  props: PropInput[];
  events: ClipEvent[];
  playing: boolean;
  seek: number | null;
  onTime?: (t01: number) => void;
  emptyHint?: string;
  posing?: boolean;
  poseKeys?: Keyframes;
  holds?: HoldTrack[];
  autoKey?: boolean;
  onPoseCommit?: (next: Keyframes, holds: HoldTrack[]) => void;
  onPoseSelect?: (bones: string[]) => void;
  speed?: number;
  loop?: boolean;
  onEngine?: (engine: CharacterEngine | null) => void;
  onLive?: () => void;
  clipId?: string | null;
  onClipLoaded?: (clipId: string | null) => void;
  tickScale?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<CharacterEngine | null>(null);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const onTimeRef = useRef(onTime);
  onTimeRef.current = onTime;
  const onCommitRef = useRef(onPoseCommit);
  onCommitRef.current = onPoseCommit;
  const onSelectRef = useRef(onPoseSelect);
  onSelectRef.current = onPoseSelect;
  const onLoadedRef = useRef(onClipLoaded);
  onLoadedRef.current = onClipLoaded;
  const onEngineRef = useRef(onEngine);
  onEngineRef.current = onEngine;
  const onLiveRef = useRef(onLive);
  onLiveRef.current = onLive;
  const playheadRef = useRef(0);
  const posingRef = useRef(false);
  posingRef.current = Boolean(posing);
  const loadingKeys = useRef(false);
  const keysRef = useRef<Keyframes>({});
  const scaleRef = useRef(tickScale);
  scaleRef.current = tickScale > 0 ? tickScale : 1;
  const engineKeys = (e: CharacterEngine) => toEngineKeys(keysRef.current, (t) => e.snapTick(t * scaleRef.current), scaleRef.current);
  const holdsRef = useRef<HoldTrack[]>([]);
  const engineHolds = (e: CharacterEngine) => mapHoldTicks(holdsRef.current, (t) => e.snapTick(t * scaleRef.current));
  const [modal, setModal] = useState<string | null>(null);
  const [twist, setTwist] = useState<TwistGizmo | null>(null);

  const enqueue = (fn: () => Promise<unknown>) => {
    queueRef.current = queueRef.current.then(fn, fn).catch(() => undefined);
    return queueRef.current;
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !ctx) return;
    const engine = new CharacterEngine(canvas, ctx as never);
    engineRef.current = engine;
    if (import.meta.env.DEV) (window as unknown as { __charEngine?: unknown }).__charEngine = engine;
    engine.onFrame = (t, d) => { if (d > 1e-6) { playheadRef.current = t / d; onTimeRef.current?.(t / d); } };
    engine.onBoneSelect = (names) => onSelectRef.current?.(names.length ? [...new Set([...names, ...engine.affectedForSelection()])] : []);
    onEngineRef.current?.(engine);
    engine.setPropNodes(true);
    engine.onModalChange = setModal;
    engine.onTwist = setTwist;
    const onKey = (e: KeyboardEvent) => {
      if (!engine.isEditing() || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      const k = e.key.toLowerCase();
      if (engine.boneModalActive()) {
        if (e.key === 'Enter') { e.preventDefault(); engine.confirmBoneModal(); return; }
        if (e.key === 'Escape') { e.preventDefault(); engine.cancelBoneModal(); return; }
        if (k === 'x' || k === 'y' || k === 'z') { e.preventDefault(); engine.boneModalAxis(k); return; }
        if (k === 'r') { e.preventDefault(); engine.cycleBoneModalAxis(); }
        return;
      }
      if (engine.isDraggingBone()) {
        if (k === 'r') { e.preventDefault(); engine.cycleTwistAxis(); }
        return;
      }
      if (k === 'g') { e.preventDefault(); engine.startBoneModal('move'); return; }
      if (k === 'r') { e.preventDefault(); engine.startBoneModal('rotate'); }
    };
    window.addEventListener('keydown', onKey);
    const ro = new ResizeObserver(() => engine.resize());
    ro.observe(canvas);
    void enqueue(async () => { await engine.loadBody('male'); engine.fit(); });
    engine.onBoneEdit = () => {
      if (loadingKeys.current) return;
      if (engine.hasLiveEdits()) onLiveRef.current?.();
      if (engine.holdBatching() || engine.graphBatching()) return;
      const toProject = (t: number) => Math.round(t / scaleRef.current);
      const keys = fromEngineKeys(engine.boneKeysOut(), toProject, scaleRef.current), holds = mapHoldTicks(engine.holdsOut(), toProject);
      if (sameEdit(keys, holds, keysRef.current, holdsRef.current)) return;
      onCommitRef.current?.(keys, holds);
    };
    return () => { window.removeEventListener('keydown', onKey); ro.disconnect(); engine.dispose(); engineRef.current = null; onEngineRef.current?.(null); };
  }, [ctx]);

  useEffect(() => {
    const e = engineRef.current;
    if (!e || !clipGlb) return;
    const src = clipSrc ? new TextEncoder().encode(clipSrc) : null;
    const at = playheadRef.current;
    const wasPosing = posingRef.current;
    const loading = clipId ?? null;
    onLoadedRef.current?.(null);
    void enqueue(async () => {
      await e.playClipBytes(clipGlb, clipFormat, 'preview', src);
      if (at > 0) e.seek(at);
      if (wasPosing && clipSrc) e.enterEditMode();
      loadingKeys.current = true;
      try { e.boneKeysIn(engineKeys(e), true); e.holdsIn(engineHolds(e)); } finally { loadingKeys.current = false; }
      onLoadedRef.current?.(loading);
    });
  }, [clipGlb, clipFormat, clipSrc, ctx]);

  const gunKey = gun
    ? `${bufferId(gun.glb)}:${gun.texture ? bufferId(gun.texture) : 0}:${gun.subMesh ?? ''}:${gun.scale ?? 1}:${JSON.stringify(hold?.socket ?? null)}`
    : '';
  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    void enqueue(async () => {
      if (!gun) { e.unequipHeld('gun'); return; }
      await e.attachHeldBytes('gun', gun, hold?.socket ?? null, 'right');
    });
  }, [gunKey, ctx]);

  useEffect(() => { engineRef.current?.setPropTimeline(events); }, [events, ctx]);

  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    for (const p of props) void enqueue(() => e.setLaneProp(p.item, p));
  }, [props, ctx]);

  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    if (playing !== e.isPlaying()) e.togglePlay();
  }, [playing, ctx]);

  useEffect(() => { if (seek != null) engineRef.current?.seek(seek); }, [seek]);

  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    void enqueue(async () => { if (posing && clipSrc) e.enterEditMode(); else e.exitEditMode(); });
  }, [posing, clipSrc, clipGlb, ctx]);

  useEffect(() => { engineRef.current?.setAutoKey(autoKey ?? true); }, [autoKey, ctx]);
  useEffect(() => { engineRef.current?.setSpeed(speed); }, [speed, ctx]);
  useEffect(() => { engineRef.current?.setLoop(loop); }, [loop, ctx]);

  useEffect(() => {
    keysRef.current = poseKeys ?? {};
    holdsRef.current = holds ?? [];
    const e = engineRef.current;
    if (!e) return;
    loadingKeys.current = true;
    try { e.boneKeysIn(engineKeys(e), false); e.holdsIn(engineHolds(e)); } finally { loadingKeys.current = false; }
  }, [poseKeys, holds]);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block', borderRadius: 9 }} />
      {twist ? <TwistRing g={twist} /> : null}
      {modal ? (
        <div style={{
          position: 'absolute', left: 10, top: 10, pointerEvents: 'none',
          background: 'var(--overlay-chip)', border: '1px solid var(--accent)', borderRadius: 6,
          padding: '4px 9px', fontSize: 12, fontFamily: 'var(--mono)', color: 'var(--text)',
        }}>
          {modal}
          <span style={{ color: 'var(--muted)', marginLeft: 8 }}>{modal.startsWith('Rotate') ? 'R cycle / ' : ''}X Y Z axis, Enter apply, Esc cancel</span>
        </div>
      ) : null}
      {posing && !modal ? (
        <div style={{
          position: 'absolute', left: 10, bottom: 10, pointerEvents: 'none',
          fontSize: 11, color: 'var(--muted)', fontFamily: 'var(--mono)',
        }}>
          drag a node, or G move / R rotate, scroll to twist
        </div>
      ) : null}
      {!ctx && emptyHint ? (
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: 'var(--muted)', fontSize: 12.5 }}>{emptyHint}</div>
      ) : null}
    </div>
  );
}
