import { useEffect, useImperativeHandle, useRef, useState, forwardRef } from 'react';
import { ICON_FRAME, WeaponEngine, type GizmoMode, type IconView, type MeshInput, type PartMount, type PointMarker, type Socket, type ViewName } from '../viewport/weapon-engine';

export type IconPose = Pick<IconView, 'turn' | 'tilt' | 'roll' | 'padding'>;

export interface ViewportHandle {
  pick(clientX: number, clientY: number): { offset: [number, number, number]; normal: [number, number, number] } | null;
  gunSize(): { x: number; y: number; z: number } | null;
  frame(): void;
  setPart(slotId: string, mount: PartMount | null): Promise<void>;
  updatePartSocket(slotId: string, parent: Socket, self: Socket | null): void;
  setView(v: ViewName): void;
}

export interface ViewportProps {
  mesh: MeshInput | null;
  markers?: PointMarker[];
  parts?: Array<{ id: string; mount: PartMount }>;
  selectedMarkerId?: string | null;
  picking?: boolean;
  onPick?: (hit: { offset: [number, number, number]; normal: [number, number, number] }) => void;
  emptyHint?: string;
  emptyAction?: React.ReactNode;
  muzzle?: Socket | null;
  onMoveMarker?: (id: string, socket: Socket) => void;
  onSelectMarker?: (id: string) => void;
  icon?: (IconView & { flip: boolean }) | null;
  onIconPose?: (pose: Partial<IconPose>) => void;
}

const wrapDeg = (v: number) => ((((v + 180) % 360) + 360) % 360) - 180;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

const VIEWS: Array<{ id: ViewName; label: string; key: string }> = [
  { id: 'free', label: 'Free', key: 'Numpad 5' },
  { id: 'right', label: 'Right', key: 'Numpad 3' },
  { id: 'left', label: 'Left', key: 'Ctrl+Numpad 3' },
  { id: 'top', label: 'Top', key: 'Numpad 7' },
  { id: 'bottom', label: 'Bottom', key: 'Ctrl+Numpad 7' },
  { id: 'front', label: 'Front', key: 'Numpad 1' },
  { id: 'back', label: 'Back', key: 'Ctrl+Numpad 1' },
];

const KEY_VIEW: Record<string, [ViewName, ViewName]> = {
  Numpad1: ['front', 'back'], Numpad3: ['right', 'left'], Numpad7: ['top', 'bottom'], Numpad5: ['free', 'free'],
};

export const Viewport = forwardRef<ViewportHandle, ViewportProps>(function Viewport(
  { mesh, markers, parts, selectedMarkerId, picking, onPick, emptyHint, emptyAction, muzzle, onMoveMarker, onSelectMarker, icon, onIconPose },
  ref,
) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const downAt = useRef<{ x: number; y: number; onGizmo: boolean } | null>(null);
  const engineRef = useRef<WeaponEngine | null>(null);
  const [view, setViewState] = useState<ViewName>('free');
  const muzzleRef = useRef(muzzle);
  muzzleRef.current = muzzle;
  const setView = (v: ViewName) => { engineRef.current?.setView(v, muzzleRef.current); setViewState(v); };
  const [gizmoMode, setGizmoMode] = useState<GizmoMode>('translate');
  const onMoveRef = useRef(onMoveMarker);
  onMoveRef.current = onMoveMarker;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new WeaponEngine(canvas);
    engineRef.current = engine;
    engine.onViewChange = setViewState;
    engine.onGizmo = (id, socket, done) => { if (done) onMoveRef.current?.(id, socket); };

    const ro = new ResizeObserver(() => engine.resize());
    ro.observe(canvas);

    return () => { ro.disconnect(); engine.dispose(); engineRef.current = null; };
  }, []);

  const gunReady = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => { gunReady.current = engineRef.current?.setGun(mesh) ?? Promise.resolve(); }, [mesh]);

  const shown = useRef(new Map<string, MeshInput>());
  useEffect(() => {
    let live = true;
    void (async () => {
      await gunReady.current;
      const engine = engineRef.current;
      if (!engine || !live) return;
      const want = new Map((parts ?? []).map((x) => [x.id, x.mount]));
      let reframe = false;
      for (const id of [...shown.current.keys()]) {
        if (want.has(id)) continue;
        await engine.setPart(id, null);
        shown.current.delete(id);
        reframe = true;
      }
      for (const [id, mount] of want) {
        if (shown.current.get(id) === mount.mesh && engine.hasPart(id)) {
          engine.updatePartSocket(id, mount.parent, mount.self);
        } else {
          await engine.setPart(id, mount);
          shown.current.set(id, mount.mesh);
          reframe = true;
        }
      }
      if (reframe) engine.frame();
    })();
    return () => { live = false; };
  }, [parts, mesh]);

  useEffect(() => { engineRef.current?.setMarkers(markers ?? [], selectedMarkerId); }, [markers, selectedMarkerId]);

  const [livePose, setLivePose] = useState<IconPose | null>(null);
  const iconDrag = useRef<{ x: number; y: number; raw: IconPose; sentAt: number } | null>(null);
  const shownIcon = icon ? { ...icon, ...(livePose ?? {}) } : null;
  const iconKey = shownIcon ? JSON.stringify(shownIcon) : '';
  useEffect(() => {
    engineRef.current?.setIconView(shownIcon ? {
      turn: shownIcon.turn, tilt: shownIcon.tilt, roll: shownIcon.roll, padding: shownIcon.padding, lighting: shownIcon.lighting,
    } : null);
  }, [iconKey]);
  const iconPose = (e: React.PointerEvent) => {
    const d = iconDrag.current;
    if (!d || !icon) return null;
    const dx = (e.clientX - d.x) * (icon.flip ? -1 : 1);
    const dy = e.clientY - d.y;
    d.x = e.clientX; d.y = e.clientY;
    const r = d.raw;
    if (e.shiftKey) r.roll = wrapDeg(r.roll + dx * 0.5);
    else { r.turn = wrapDeg(r.turn + dx * 0.5); r.tilt = clamp(r.tilt - dy * 0.5, -90, 90); }
    const step = e.ctrlKey ? 15 : 1;
    const snap = (v: number) => Math.round(v / step) * step;
    return { turn: snap(r.turn), tilt: snap(r.tilt), roll: snap(r.roll), padding: r.padding };
  };

  const gizmoOn = Boolean(onMoveMarker) && !picking;
  const gizmoPoint = gizmoOn ? markers?.find((m) => m.id === selectedMarkerId) ?? null : null;
  useEffect(() => { engineRef.current?.setGizmo(gizmoPoint, gizmoMode); }, [gizmoPoint, gizmoMode]);
  const hasGizmo = Boolean(gizmoPoint);
  useEffect(() => {
    if (!hasGizmo) return;
    const typing = (e: KeyboardEvent) => Boolean((e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"]'));
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Shift') engineRef.current?.setGizmoSnap(true);
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'KeyW') setGizmoMode('translate');
      else if (e.code === 'KeyR') setGizmoMode('rotate');
    };
    const up = (e: KeyboardEvent) => { if (e.key === 'Shift') engineRef.current?.setGizmoSnap(false); };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, [hasGizmo]);

  const hasMesh = Boolean(mesh);
  useEffect(() => {
    if (!hasMesh) return;
    const onKey = (e: KeyboardEvent) => {
      const pair = KEY_VIEW[e.code];
      const t = e.target as HTMLElement | null;
      if (!pair || t?.closest('input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
      const v = pair[e.ctrlKey ? 1 : 0];
      engineRef.current?.setView(v, muzzleRef.current);
      setViewState(v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasMesh]);

  useImperativeHandle(ref, () => ({
    pick: (x, y) => engineRef.current?.pickSurface(x, y) ?? null,
    gunSize: () => engineRef.current?.gunSize() ?? null,
    frame: () => engineRef.current?.frame(),
    setPart: async (slotId, mount) => { await engineRef.current?.setPart(slotId, mount); },
    updatePartSocket: (slotId, parent, self) => engineRef.current?.updatePartSocket(slotId, parent, self),
    setView: (v) => { engineRef.current?.setView(v, muzzleRef.current); setViewState(v); },
  }), []);

  return (
    <div style={{ position: 'absolute', inset: 0 }}>
      <canvas
        ref={canvasRef}
        style={{
          width: '100%', height: '100%', display: 'block',
          cursor: picking ? 'crosshair' : livePose ? 'grabbing' : 'grab',
          transform: icon?.flip ? 'scaleX(-1)' : undefined,
        }}
        onPointerDown={(e) => {
          downAt.current = { x: e.clientX, y: e.clientY, onGizmo: engineRef.current?.gizmoBusy() ?? false };
          if (!icon || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          iconDrag.current = { x: e.clientX, y: e.clientY, raw: { turn: icon.turn, tilt: icon.tilt, roll: icon.roll, padding: icon.padding }, sentAt: 0 };
        }}
        onPointerMove={(e) => {
          const pose = iconPose(e);
          if (!pose) return;
          setLivePose(pose);
          const now = performance.now();
          if (now - iconDrag.current!.sentAt > 120) { iconDrag.current!.sentAt = now; onIconPose?.(pose); }
        }}
        onPointerUp={() => {
          if (!iconDrag.current) return;
          iconDrag.current = null;
          if (livePose) onIconPose?.(livePose);
          setLivePose(null);
        }}
        onDoubleClick={() => { if (icon) onIconPose?.({ turn: 0, tilt: 0, roll: 0 }); }}
        onWheel={(e) => {
          if (!icon || !e.deltaY) return;
          onIconPose?.({ padding: Number(clamp(icon.padding + Math.sign(e.deltaY) * 0.01, 0, 0.3).toFixed(3)) });
        }}
        onClick={(e) => {
          const engine = engineRef.current;
          if (!engine || icon) return;
          if (picking && onPick) {
            const hit = engine.pickSurface(e.clientX, e.clientY);
            if (hit) onPick(hit);
            return;
          }
          const d = downAt.current;
          if (!onSelectMarker || !d || d.onGizmo || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
          const id = engine.pickMarker(e.clientX, e.clientY);
          if (id) onSelectMarker(id);
        }}
      />
      {!mesh ? (
        <div style={{
          position: 'absolute', inset: 0, display: 'grid', placeItems: 'center',
          pointerEvents: emptyAction ? 'auto' : 'none',
          padding: 24,
        }}>
          {emptyAction ?? (
          <div style={{ textAlign: 'center', color: '#3a3a44', maxWidth: 300 }}>
            <svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
              strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 11h13l3-3 2 2-3 3v3h-4l-2 3H7l-1-3H3z" />
              <path d="M7 14v3" />
            </svg>
            {emptyHint === '' ? null : (
              <div style={{ marginTop: 10, fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.6 }}>
                {emptyHint ?? 'No model yet'}
              </div>
            )}
          </div>
          )}
        </div>
      ) : null}
      {picking ? <PickBanner /> : null}
      {mesh && shownIcon ? <IconFrame pose={shownIcon} /> : null}
      {mesh && !icon ? <ViewBar view={view} onView={setView} /> : null}
      {hasGizmo && !icon ? <GizmoBar mode={gizmoMode} onMode={setGizmoMode} /> : null}
    </div>
  );
});

function IconFrame({ pose }: { pose: IconPose }) {
  const chip: React.CSSProperties = {
    position: 'absolute', left: 10, padding: '4px 9px', borderRadius: 6, fontSize: 11.5,
    background: 'var(--overlay)', color: 'var(--muted)', fontVariantNumeric: 'tabular-nums',
  };
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden', containerType: 'size' }}>
      <div style={{
        position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)',
        width: `${ICON_FRAME * 100}cqmin`, height: `${ICON_FRAME * 100}cqmin`,
        outline: '1px solid rgba(255,255,255,0.28)', boxShadow: '0 0 0 100vmax rgba(0,0,0,0.42)',
      }} />
      <div style={{ ...chip, top: 10 }}>Drag to turn, Shift+drag to roll, scroll for padding</div>
      <div style={{ ...chip, bottom: 10, color: 'var(--text)' }}>
        Turn {pose.turn}°&ensp;Tilt {pose.tilt}°&ensp;Roll {pose.roll}°&ensp;Padding {Math.round(pose.padding * 100)}%
      </div>
    </div>
  );
}

function ViewBar({ view, onView }: { view: ViewName; onView: (v: ViewName) => void }) {
  return (
    <div role="toolbar" aria-label="Camera view" style={{
      position: 'absolute', right: 10, bottom: 10, display: 'flex', gap: 2, padding: 3,
      background: 'var(--overlay)', border: '1px solid var(--line)', borderRadius: 8,
    }}>
      {VIEWS.map((v) => (
        <button
          key={v.id}
          className="ibtn"
          aria-pressed={view === v.id}
          title={`${v.label} (${v.key})`}
          onClick={() => onView(v.id)}
          style={{
            fontSize: 11.5, padding: '3px 8px', borderRadius: 6,
            background: view === v.id ? 'var(--line)' : 'transparent',
            color: view === v.id ? 'var(--text)' : 'var(--muted)',
          }}
        >
          {v.label}
        </button>
      ))}
    </div>
  );
}

const GIZMO_MODES: Array<{ id: GizmoMode; label: string; key: string }> = [
  { id: 'translate', label: 'Move', key: 'W' },
  { id: 'rotate', label: 'Turn', key: 'R' },
];

function GizmoBar({ mode, onMode }: { mode: GizmoMode; onMode: (m: GizmoMode) => void }) {
  return (
    <div role="toolbar" aria-label="Spot handles" style={{
      position: 'absolute', left: 10, top: 10, display: 'flex', gap: 2, padding: 3,
      background: 'var(--overlay)', border: '1px solid var(--line)', borderRadius: 8,
    }}>
      {GIZMO_MODES.map((m) => (
        <button
          key={m.id}
          className="ibtn"
          aria-pressed={mode === m.id}
          title={`${m.label} (${m.key}), hold Shift to snap`}
          onClick={() => onMode(m.id)}
          style={{
            fontSize: 11.5, padding: '3px 8px', borderRadius: 6,
            background: mode === m.id ? 'var(--line)' : 'transparent',
            color: mode === m.id ? 'var(--text)' : 'var(--muted)',
          }}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

function PickBanner() {
  return (
    <div style={{
      position: 'absolute', left: '50%', top: 14, transform: 'translateX(-50%)',
      background: 'var(--overlay)', border: '1px solid var(--accent)', borderRadius: 8,
      padding: '7px 13px', fontSize: 12.5, pointerEvents: 'none', whiteSpace: 'nowrap',
    }}>
      Click the gun where the part should sit
    </div>
  );
}
