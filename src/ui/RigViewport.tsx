import { useEffect, useRef, useState } from 'react';
import { RigEngine, type BodyInput, type HoldSpec, type PoseClip, type PropInput } from '../viewport/rig-engine';
import type { MeshInput } from '../viewport/weapon-engine';
import type { ClipEvent } from '@core/model/project';
import type { TwistGizmo } from '../viewport/pose-controller';
import type { Keyframes } from '@core/anim/pose-edit';
import type { BoneDelta } from '../viewport/pose-drag';

export interface RigViewportProps {
  body: BodyInput | null;
  clipGlb: Uint8Array | null;
  clipFormat?: 'x' | 'glb' | 'fbx';
  gun: MeshInput | null;
  hold: HoldSpec | null;
  props: PropInput[];
  events: ClipEvent[];
  playing: boolean;
  seek: number;
  onTime?: (t01: number) => void;
  emptyHint?: string;

  posing?: boolean;
  poseKeys?: Keyframes;
  poseClip?: PoseClip | null;
  onPoseCommit?: (deltas: BoneDelta[]) => void;
  onPoseSelect?: (bones: string[]) => void;
  speed?: number;
  loop?: boolean;
  autoKey?: boolean;
  onEngine?: (engine: RigEngine | null) => void;
  onLive?: () => void;
}

export function RigViewport({
  body, clipGlb, clipFormat = 'x', gun, hold, props, events, playing, seek, onTime, emptyHint,
  posing = false, poseKeys, poseClip, onPoseCommit, onPoseSelect, speed = 1, loop = false,
  autoKey = true, onEngine, onLive,
}: RigViewportProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<RigEngine | null>(null);
  const onTimeRef = useRef(onTime);
  onTimeRef.current = onTime;
  const onCommitRef = useRef(onPoseCommit);
  const onSelectRef = useRef(onPoseSelect);
  onCommitRef.current = onPoseCommit;
  onSelectRef.current = onPoseSelect;
  const onEngineRef = useRef(onEngine);
  const onLiveRef = useRef(onLive);
  onEngineRef.current = onEngine;
  onLiveRef.current = onLive;

  const [failed, setFailed] = useState<string | null>(null);
  const [modal, setModal] = useState<string | null>(null);
  const [twist, setTwist] = useState<TwistGizmo | null>(null);
  const [bound, setBound] = useState<{ tracks: number; bound: number; missing: string[] } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let engine: RigEngine;
    try {
      engine = new RigEngine(canvas);
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e));
      return;
    }
    setFailed(null);
    engine.onTime = (t) => onTimeRef.current?.(t);
    engine.pose.onCommit = (d) => onCommitRef.current?.(d);
    engine.pose.onSelect = (b) => onSelectRef.current?.(b);
    engine.pose.onModal = setModal;
    engine.pose.onTwist = setTwist;
    engine.onClipBound = setBound;
    engine.pose.onLive = () => onLiveRef.current?.();
    engineRef.current = engine;
    onEngineRef.current?.(engine);

    const ro = new ResizeObserver(() => engine.resize());
    ro.observe(canvas);
    return () => { ro.disconnect(); engine.dispose(); engineRef.current = null; onEngineRef.current?.(null); };
  }, []);

  const seekRef = useRef(seek);
  const playingRef = useRef(playing);
  seekRef.current = seek;
  playingRef.current = playing;

  useEffect(() => { void engineRef.current?.setBody(body); }, [body]);

  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    void e.setClip(clipGlb, clipFormat).then(() => {
      if (playingRef.current) e.play();
      else { e.pause(); e.seek(seekRef.current); }
    });
  }, [clipGlb, clipFormat]);
  useEffect(() => { void engineRef.current?.setGun(gun, hold); }, [gun, hold]);
  useEffect(() => { engineRef.current?.setPropTimeline(events); }, [events]);

  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    for (const p of props) void e.setProp(p);
  }, [props]);

  useEffect(() => { engineRef.current?.seek(seek); }, [seek]);
  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    if (playing) e.play(); else e.pause();
  }, [playing]);

  useEffect(() => { engineRef.current?.setPosing(posing && !playing); }, [posing, playing]);

  useEffect(() => { engineRef.current?.setPoseKeys(poseKeys ?? {}, poseClip ?? null); }, [poseKeys, poseClip]);

  const statusRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!posing) return;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const el = statusRef.current, e = engineRef.current;
      if (!el || !e) return;
      const s = e.status();
      el.textContent = `bound ${s.bound}/${s.tracks}  t ${s.time.toFixed(2)}/${s.duration.toFixed(2)}  ${s.playing ? "playing" : "parked"}  ${s.props}`;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [posing]);

  useEffect(() => { engineRef.current?.pose.setAutoKey(autoKey); }, [autoKey]);
  useEffect(() => { engineRef.current?.setSpeed(speed); }, [speed]);
  useEffect(() => { engineRef.current?.setLoop(loop); }, [loop]);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block', borderRadius: 9 }} />
      {failed ? (
        <div style={{
          position: 'absolute', inset: 0, display: 'grid', placeItems: 'center',
          color: 'var(--warn)', fontSize: 12.5, textAlign: 'center', padding: 24, lineHeight: 1.6,
        }}>
          The 3D preview couldn't start. Everything else still works and exports.
          <br /><span style={{ color: 'var(--muted)', fontSize: 11.5 }}>{failed}</span>
        </div>
      ) : null}
      {bound && bound.tracks > 0 && bound.bound === 0 ? (
        <div style={{
          position: 'absolute', left: 10, top: 10, right: 10, pointerEvents: 'none',
          background: 'var(--overlay-chip)', border: '1px solid #7a682088', borderRadius: 7,
          padding: '8px 11px', fontSize: 12, color: 'var(--warn)', lineHeight: 1.6,
        }}>
          This clip animates nothing. None of its {bound.tracks} tracks match this body.
          The reload won't play here or in game.
          <div style={{ color: 'var(--muted)', fontFamily: 'var(--mono)', fontSize: 11, marginTop: 4 }}>
            wanted: {bound.missing.join(', ')}
          </div>
        </div>
      ) : null}
      {twist ? <TwistRing g={twist} /> : null}
      {modal ? (
        <div style={{
          position: 'absolute', left: 10, top: 10, pointerEvents: 'none',
          background: 'var(--overlay-chip)', border: '1px solid var(--accent)', borderRadius: 6,
          padding: '4px 9px', fontSize: 12, fontFamily: 'var(--mono)', color: 'var(--text)',
        }}>
          {modal}
          <span style={{ color: 'var(--muted)', marginLeft: 8 }}>X Y Z axis, Enter apply, Esc cancel</span>
        </div>
      ) : null}
      {posing ? (
        <div ref={statusRef} style={{
          position: 'absolute', right: 10, bottom: 10, pointerEvents: 'none',
          fontSize: 10.5, color: 'var(--muted)', fontFamily: 'var(--mono)',
          background: 'var(--overlay-chip)', borderRadius: 5, padding: '2px 7px',
        }} />
      ) : null}
      {posing && !modal ? (
        <div style={{
          position: 'absolute', left: 10, bottom: 10, pointerEvents: 'none',
          fontSize: 11, color: 'var(--muted)', fontFamily: 'var(--mono)',
        }}>
          drag a node, or G move / R rotate, scroll to twist
        </div>
      ) : null}
      {!failed && !body && emptyHint ? (
        <div style={{
          position: 'absolute', inset: 0, display: 'grid', placeItems: 'center',
          color: 'var(--muted)', fontSize: 13, textAlign: 'center', padding: 24, pointerEvents: 'none',
        }}>{emptyHint}</div>
      ) : null}
    </div>
  );
}

export function TwistRing({ g }: { g: TwistGizmo }) {
  const colour: Record<string, string> = { view: '#ffffff', x: '#ff5b5b', y: '#5bff8c', z: '#5b8cff' };
  const c = colour[g.axis];
  const R = 26;
  const angle = Math.atan2(g.dir.y, g.dir.x) * 180 / Math.PI;
  const rx = R * Math.max(g.tilt, 0.16);
  const axleLen = R * 1.5 * (1 - g.tilt);

  return (
    <svg
      width={80} height={80} viewBox="-40 -40 80 80"
      style={{ position: 'absolute', left: g.x - 40, top: g.y - 40, pointerEvents: 'none', zIndex: 7, overflow: 'visible' }}
    >
      <g transform={`rotate(${angle})`}>
        {axleLen > 3 ? <line x1={-axleLen} y1={0} x2={axleLen} y2={0} stroke={c} strokeWidth={2} strokeLinecap="round" opacity={0.85} /> : null}
        <ellipse cx={0} cy={0} rx={rx} ry={R} fill="none" stroke={c} strokeWidth={2.5} opacity={0.95} />
      </g>
      <circle cx={0} cy={0} r={2.5} fill={c} />
    </svg>
  );
}
