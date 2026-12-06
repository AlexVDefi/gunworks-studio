import { THREE } from '../render/three-core';
import { POSE_HANDLES, FINGER_HANDLES, PROP_HAND, aimHandlePos, isPropBone, type Bones, type Handle } from './pose-ik';
import {
  applyTwist, dragDeltas, startDrag, updateDrag,
  type BoneDelta, type Drag, type TwistAxis,
} from './pose-drag';

const MODAL_AXIS = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
} as const;

export interface BasePose { quat: THREE.Quaternion; pos: THREE.Vector3 }

export interface StoredEdit { bone: string; rot: [number, number, number]; pos: [number, number, number] }

interface Orbitish { enabled: boolean }

export interface TwistGizmo {
  x: number;
  y: number;
  axis: TwistAxis;
  dir: { x: number; y: number };
  tilt: number;
}

const NODE_RADIUS = 0.019;

const ROLE_COLOR: Record<Handle['role'], number> = {
  ik: 0x5b8cff,
  pole: 0x6fd08a,
  aim: 0xffd23f,
  move: 0xff8a8a,
  free: 0xffb034,
};

export class PoseController {
  private root: THREE.Object3D | null = null;
  private bones: Bones = new Map();
  private overlay: THREE.Group | null = null;
  private nodes = new Map<string, THREE.Mesh>();
  private raycaster = new THREE.Raycaster();

  private enabled = false;
  private showFingers = false;
  private drag: Drag | null = null;
  private hover: string | null = null;
  private selected: string[] = [];

  private base = new Map<string, BasePose>();

  private rest = new Map<string, BasePose>();

  private poleTargets = new Map<string, THREE.Vector3>();

  private propRel = new Map<string, THREE.Matrix4>();
  private trackNames: string[] = [];
  private lastEdits: StoredEdit[] = [];

  private modal: {
    mode: 'move' | 'rotate';
    axis: 'view' | 'x' | 'y' | 'z';
    bones: string[];
    start: Map<string, BasePose>;
    centerScreen: { x: number; y: number };
    startAngle: number;
  } | null = null;

  private twistAxis: TwistAxis = 'view';
  private lastPointer: { x: number; y: number } | null = null;

  onSelect: ((bones: string[]) => void) | null = null;
  onModal: ((label: string | null) => void) | null = null;
  onTwist: ((g: TwistGizmo | null) => void) | null = null;
  onCommit: ((deltas: BoneDelta[]) => void) | null = null;
  onLive: (() => void) | null = null;
  onDrag: (() => void) | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private camera: THREE.Camera,
    private scene: THREE.Scene,
    private orbit: Orbitish,
  ) {
    canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('keydown', this.onKeyDown);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', this.onContextMenu);
  }

  attach(root: THREE.Object3D | null): void {
    this.root = root;
    this.bones.clear();
    this.poleTargets.clear();
    this.base.clear();
    this.propRel.clear();
    this.lastEdits = [];
    this.selected = [];
    if (root) {
      root.traverse((o) => {
        const b = o as THREE.Bone;
        if (b.isBone && b.name) this.bones.set(b.name, b);
      });
      for (const h of POSE_HANDLES) {
        if (!this.bones.has(h.bone)) {
          const o = root.getObjectByName(h.bone);
          if (o) this.bones.set(h.bone, o as THREE.Bone);
        }
      }
      this.rest.clear();
      for (const [name, bone] of this.bones) {
        this.rest.set(name, { quat: bone.quaternion.clone(), pos: bone.position.clone() });
      }
    }
    this.rebuildOverlay();
  }

  resetToRest(): void {
    for (const [name, bone] of this.bones) {
      const r = this.rest.get(name);
      if (r) { bone.quaternion.copy(r.quat); bone.position.copy(r.pos); }
    }
    this.base.clear();
    this.poleTargets.clear();
    this.propRel.clear();
    this.lastEdits = [];
    this.live.clear();
    this.syncWorld();
  }

  setEnabled(on: boolean): void {
    if (this.enabled === on) return;
    this.enabled = on;
    if (on) this.propRel.clear();
    if (!on) {
      this.drag = null;
      this.orbit.enabled = true;
      this.selected = [];
      this.onSelect?.([]);
    }
    this.rebuildOverlay();
  }

  isEnabled(): boolean { return this.enabled; }

  setFingerNodes(on: boolean): void {
    this.showFingers = on;
    this.rebuildOverlay();
  }

  handles(): Handle[] {
    return this.showFingers ? [...POSE_HANDLES, ...FINGER_HANDLES] : POSE_HANDLES;
  }

  private syncWorld(): void { this.root?.updateMatrixWorld(true); }

  handleList(): { bone: string; label: string }[] {
    return this.handles().filter((h) => this.bones.has(h.bone)).map((h) => ({ bone: h.bone, label: h.label }));
  }

  setSelection(names: string[]): void {
    this.selected = names.filter((n) => this.bones.has(n));
    this.paintNodes();
  }

  selection(): string[] { return [...this.selected]; }

  captureBase(): void {
    this.base.clear();
    for (const [name, bone] of this.bones) {
      this.base.set(name, { quat: bone.quaternion.clone(), pos: bone.position.clone() });
    }
    this.capturePropRel();
  }

  restoreBase(): void {
    for (const [name, bone] of this.bones) {
      const b = this.base.get(name);
      if (b) { bone.quaternion.copy(b.quat); bone.position.copy(b.pos); }
    }
  }

  applyEdits(edits: StoredEdit[]): void {
    if (!this.base.size) return;
    this.lastEdits = edits;
    for (const e of edits) {
      if (isPropBone(e.bone)) continue;
      const bone = this.bones.get(e.bone);
      const b = this.base.get(e.bone);
      if (!bone || !b) continue;
      bone.quaternion.copy(b.quat).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(e.rot[0], e.rot[1], e.rot[2])));
      bone.position.copy(b.pos).add(new THREE.Vector3(e.pos[0], e.pos[1], e.pos[2]));
    }
    this.syncWorld();
    this.applyPropFollow();
    this.refresh();
  }

  private capturePropRel(): void {
    if (!this.propRel.size) this.syncWorld();
    for (const [prop, hand] of PROP_HAND) {
      if (this.propRel.has(prop)) continue;
      const pb = this.bones.get(prop), hb = this.bones.get(hand);
      if (!pb || !hb) continue;
      const rel = new THREE.Matrix4().copy(hb.matrixWorld).invert().multiply(pb.matrixWorld);
      if (!this.clipAnimates(prop)) rel.setPosition(0, 0, 0);
      this.propRel.set(prop, rel);
    }
  }

  setClipTracks(names: Iterable<string>): void {
    this.trackNames = [...names];
  }

  private clipAnimates(bone: string): boolean {
    return this.trackNames.some((raw) => {
      const n = raw.replace(/\.[^.]+$/, '');
      return n === bone || n.endsWith(`/${bone}`) || n.endsWith(`[${bone}]`);
    });
  }

  private applyPropFollow(): void {
    if (!this.propRel.size) return;
    this.syncWorld();
    for (const [prop, hand] of PROP_HAND) {
      if (this.drag?.grab === prop) continue;
      const pb = this.bones.get(prop), hb = this.bones.get(hand), off = this.propRel.get(prop);
      if (!pb || !hb || !off || !pb.parent) continue;
      const pose = this.followPoseOf(pb, hb, off);
      if (!pose) continue;
      pb.quaternion.copy(pose.quat);
      pb.position.copy(pose.pos);
      const e = this.lastEdits.find((x) => x.bone === prop);
      if (e) {
        pb.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(e.rot[0], e.rot[1], e.rot[2])));
        pb.position.add(new THREE.Vector3(e.pos[0], e.pos[1], e.pos[2]));
      }
      pb.updateMatrixWorld(true);
    }
    this.syncWorld();
  }

  propReport(): string {
    const out: string[] = [];
    for (const [prop, hand] of PROP_HAND) {
      const pb = this.bones.get(prop), hb = this.bones.get(hand);
      if (!pb || !hb) continue;
      const d = pb.getWorldPosition(new THREE.Vector3()).distanceTo(hb.getWorldPosition(new THREE.Vector3()));
      out.push(`${prop.replace('Bip01_', '')} ${this.clipAnimates(prop) ? 'trk' : 'fol'} ${d.toFixed(2)}`);
    }
    return out.join('  ');
  }

  private followPoseOf(pb: THREE.Object3D, hb: THREE.Object3D, off: THREE.Matrix4): BasePose | null {
    if (!pb.parent) return null;
    const target = new THREE.Matrix4().multiplyMatrices(hb.matrixWorld, off);
    const local = new THREE.Matrix4().copy(pb.parent.matrixWorld).invert().multiply(target);
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    local.decompose(p, q, s);
    return { quat: q, pos: p };
  }

  private baseFor(name: string): BasePose | undefined {
    const pair = PROP_HAND.find(([p]) => p === name);
    if (pair) {
      const pb = this.bones.get(pair[0]), hb = this.bones.get(pair[1]), off = this.propRel.get(pair[0]);
      if (pb && hb && off) return this.followPoseOf(pb, hb, off) ?? this.base.get(name);
    }
    return this.base.get(name);
  }

  refresh(): void {
    if (!this.overlay) return;
    for (const h of this.handles()) {
      const node = this.nodes.get(h.bone);
      const bone = this.bones.get(h.bone);
      if (!node || !bone) continue;
      node.position.copy(h.role === 'aim' ? aimHandlePos(bone) : bone.getWorldPosition(new THREE.Vector3()));
    }
  }

  private rebuildOverlay(): void {
    if (this.overlay) {
      this.scene.remove(this.overlay);
      this.overlay.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
      });
      this.overlay = null;
      this.nodes.clear();
    }
    if (!this.enabled || !this.bones.size) return;

    const g = new THREE.Group();
    for (const h of this.handles()) {
      if (!this.bones.has(h.bone)) continue;
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(NODE_RADIUS, 14, 12),
        new THREE.MeshBasicMaterial({ color: ROLE_COLOR[h.role], transparent: true, opacity: 0.75, depthTest: false }),
      );
      mesh.renderOrder = 999;
      mesh.userData.bone = h.bone;
      g.add(mesh);
      this.nodes.set(h.bone, mesh);
    }
    this.overlay = g;
    this.scene.add(g);
    this.refresh();
    this.paintNodes();
  }

  private paintNodes(): void {
    for (const [name, mesh] of this.nodes) {
      const mat = mesh.material as THREE.MeshBasicMaterial;
      const on = this.selected.includes(name);
      mat.opacity = on ? 1 : name === this.hover ? 0.95 : 0.75;
      mesh.scale.setScalar(on ? 1.45 : name === this.hover ? 1.25 : 1);
    }
  }

  private modalLabel(): string | null {
    const m = this.modal;
    if (!m) return null;
    return (m.mode === 'move' ? 'Move' : 'Rotate') + (m.axis === 'view' ? '' : ` ${m.axis.toUpperCase()}`);
  }

  isModal(): boolean { return this.modal !== null; }
  isDragging(): boolean { return this.drag !== null; }

  startModal(mode: 'move' | 'rotate'): void {
    if (!this.enabled || this.modal || this.drag) return;
    const names = this.selected.filter((n) => this.bones.has(n));
    const sp = this.lastPointer;
    if (!names.length || !sp) return;
    const primary = names[names.length - 1];

    if (mode === 'move') {
      const handle = this.handles().find((h) => h.bone === primary);
      if (!handle) return;
      this.setRay(sp.x, sp.y);
      this.drag = startDrag(this.bones, this.raycaster, this.camera, this.poleTargets, handle, { clientX: sp.x, clientY: sp.y });
      if (!this.drag) return;
      this.modal = { mode, axis: 'view', bones: names, start: new Map(), centerScreen: { x: 0, y: 0 }, startAngle: 0 };
    } else {
      const start = new Map<string, BasePose>();
      const pivot = new THREE.Vector3();
      for (const n of names) {
        const b = this.bones.get(n)!;
        start.set(n, { quat: b.quaternion.clone(), pos: b.position.clone() });
        pivot.add(b.getWorldPosition(new THREE.Vector3()));
      }
      pivot.multiplyScalar(1 / names.length);
      const centerScreen = this.worldToScreen(pivot);
      this.modal = {
        mode, axis: 'view', bones: names, start, centerScreen,
        startAngle: Math.atan2(sp.y - centerScreen.y, sp.x - centerScreen.x),
      };
    }
    this.orbit.enabled = false;
    this.emitTwist(primary);
    this.onModal?.(this.modalLabel());
  }

  modalAxis(axis: 'x' | 'y' | 'z'): void {
    const m = this.modal;
    if (!m) return;
    m.axis = m.axis === axis ? 'view' : axis;
    if (m.mode === 'move' && this.drag) {
      this.drag.axisLock = m.axis === 'view' ? undefined : MODAL_AXIS[m.axis].clone();
    }
    if (this.lastPointer) this.updateModal(this.lastPointer.x, this.lastPointer.y);
    this.emitTwist(m.bones[m.bones.length - 1]);
    this.onModal?.(this.modalLabel());
  }

  private updateModal(cx: number, cy: number): void {
    const m = this.modal;
    if (!m) return;
    if (m.mode === 'move') {
      if (this.drag) {
        this.setRay(cx, cy);
        updateDrag(this.bones, this.raycaster, this.camera, this.poleTargets, this.drag, { clientX: cx, clientY: cy });
        this.applyPropFollow();
        this.refresh();
      }
      return;
    }

    const angle = Math.atan2(cy - m.centerScreen.y, cx - m.centerScreen.x) - m.startAngle;
    const viewDir = this.camera.getWorldDirection(new THREE.Vector3());
    const axisDir = m.axis === 'view' ? viewDir : MODAL_AXIS[m.axis];
    const sign = m.axis === 'view' ? 1 : (Math.sign(axisDir.dot(viewDir)) || 1);
    const qWorld = new THREE.Quaternion().setFromAxisAngle(axisDir, angle * sign);

    for (const n of m.bones) {
      const b = this.bones.get(n);
      const st = m.start.get(n);
      if (!b || !st) continue;
      const pq = b.parent ? b.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
      const qLocal = pq.clone().invert().multiply(qWorld).multiply(pq);
      b.quaternion.copy(qLocal).multiply(st.quat);
      b.updateMatrixWorld(true);
    }
    this.applyPropFollow();
    this.refresh();
    this.emitTwist(m.bones[m.bones.length - 1]);
    this.onDrag?.();
  }

  confirmModal(): void {
    const m = this.modal;
    if (!m) return;
    this.modal = null;
    this.orbit.enabled = true;
    this.onModal?.(null);
    this.onTwist?.(null);

    if (m.mode === 'move') {
      const d = this.drag;
      this.drag = null;
      if (d?.moved) this.emitCommit(d.affected, d);
      return;
    }
    this.syncWorld();
    this.emitCommit(m.bones, null);
  }

  cancelModal(): void {
    const m = this.modal;
    if (!m) return;
    this.modal = null;
    this.drag = null;
    this.orbit.enabled = true;
    this.onModal?.(null);
    this.onTwist?.(null);
    for (const [n, st] of m.start) {
      const b = this.bones.get(n);
      if (b) { b.quaternion.copy(st.quat); b.position.copy(st.pos); b.updateMatrixWorld(true); }
    }
    this.applyEdits(this.lastEdits);
  }

  private autoKey = true;
  private live = new Map<string, BoneDelta>();

  setAutoKey(on: boolean): void {
    if (on === this.autoKey) return;
    this.autoKey = on;
    if (on && this.live.size) this.onCommit?.(this.takeLive());
  }
  autoKeyOn(): boolean { return this.autoKey; }
  hasLive(): boolean { return this.live.size > 0; }

  liveEdits(): StoredEdit[] {
    const out: StoredEdit[] = [];
    for (const d of this.live.values()) {
      const e = new THREE.Euler().setFromQuaternion(d.rot, 'XYZ');
      out.push({ bone: d.bone, rot: [e.x, e.y, e.z], pos: [d.pos.x, d.pos.y, d.pos.z] });
    }
    return out;
  }

  takeLive(): BoneDelta[] {
    const out = [...this.live.values()];
    this.live.clear();
    return out;
  }

  clearLive(): void { this.live.clear(); }

  private emitCommit(names: string[], d: Drag | null): void {
    const bases = new Map<string, BasePose>();
    for (const name of names) {
      const b = this.baseFor(name);
      if (b) bases.set(name, b);
    }
    const shape: Drag = d ?? { mode: 'free', grab: names[names.length - 1], affected: names, l1: 0, l2: 0, downX: 0, downY: 0, moved: true };
    const deltas = dragDeltas(this.bones, shape, bases);
    if (!deltas.length) return;
    if (!this.autoKey) { for (const x of deltas) this.live.set(x.bone, x); this.onLive?.(); return; }
    this.onCommit?.(deltas);
  }

  private twistAxle(bone: THREE.Bone, world: THREE.Vector3, axis: TwistAxis, worldAxes: boolean): THREE.Vector3 {
    if (axis === 'view') return world.clone().sub(this.camera.getWorldPosition(new THREE.Vector3())).normalize();
    const a = MODAL_AXIS[axis].clone();
    return worldAxes ? a : a.applyQuaternion(bone.getWorldQuaternion(new THREE.Quaternion())).normalize();
  }

  private emitTwist(name: string | undefined): void {
    const bone = name ? this.bones.get(name) : undefined;
    if (!this.onTwist || !bone) return;
    bone.updateWorldMatrix(true, false);
    const r = this.canvas.getBoundingClientRect();
    const world = bone.getWorldPosition(new THREE.Vector3());
    const ndc = world.clone().project(this.camera);

    const rotating = this.modal?.mode === 'rotate' ? this.modal : null;
    const axis = rotating ? rotating.axis : this.twistAxis;
    const axle = this.twistAxle(bone, world, axis, Boolean(rotating));

    const tip = world.clone().add(axle.clone().multiplyScalar(0.1)).project(this.camera);
    const dx = (tip.x - ndc.x) * r.width, dy = -(tip.y - ndc.y) * r.height;
    const len = Math.hypot(dx, dy);

    this.onTwist({
      x: ((ndc.x * 0.5) + 0.5) * r.width,
      y: ((-ndc.y * 0.5) + 0.5) * r.height,
      axis,
      dir: len > 1e-4 ? { x: dx / len, y: dy / len } : { x: 0, y: 0 },
      tilt: Math.abs(axle.dot(this.camera.getWorldDirection(new THREE.Vector3()))),
    });
  }

  private worldToScreen(p: THREE.Vector3): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    const ndc = p.clone().project(this.camera);
    return { x: r.left + ((ndc.x + 1) / 2) * r.width, y: r.top + ((1 - ndc.y) / 2) * r.height };
  }

  private setRay(cx: number, cy: number): void {
    const r = this.canvas.getBoundingClientRect();
    this.raycaster.setFromCamera(
      new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1),
      this.camera,
    );
  }

  private hit(cx: number, cy: number): Handle | null {
    if (!this.overlay) return null;
    this.setRay(cx, cy);
    const hits = this.raycaster.intersectObjects(this.overlay.children, false);
    const name = hits[0]?.object.userData.bone as string | undefined;
    return name ? this.handles().find((h) => h.bone === name) ?? null : null;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.enabled || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = document.activeElement as HTMLElement | null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
    const k = e.key.toLowerCase();

    if (this.modal) {
      if (e.key === 'Enter') { e.preventDefault(); this.confirmModal(); return; }
      if (e.key === 'Escape') { e.preventDefault(); this.cancelModal(); return; }
      if (k === 'x' || k === 'y' || k === 'z') { e.preventDefault(); this.modalAxis(k); return; }
      return;
    }
    if (this.drag) {
      if (k === 'r') {
        e.preventDefault();
        const order: TwistAxis[] = ['view', 'x', 'y', 'z'];
        this.twistAxis = order[(order.indexOf(this.twistAxis) + 1) % order.length];
        this.emitTwist(this.drag.grab);
        this.onModal?.(`Twist ${this.twistAxis === 'view' ? 'view' : this.twistAxis.toUpperCase()}`);
      }
      return;
    }
    if (!this.selected.length) return;
    if (k === 'g') { e.preventDefault(); this.startModal('move'); return; }
    if (k === 'r') { e.preventDefault(); this.startModal('rotate'); }
  };

  private onWheel = (e: WheelEvent): void => {
    if (!this.enabled || !this.drag || !this.lastPointer) return;
    e.preventDefault();
    const step = (e.ctrlKey ? 3 : 12) * Math.PI / 180;
    this.drag.moved = true;
    applyTwist(this.camera, this.bones.get(this.drag.grab), (e.deltaY < 0 ? 1 : -1) * step * (this.drag.twistDir ?? 1), this.twistAxis);
    this.setRay(this.lastPointer.x, this.lastPointer.y);
    updateDrag(this.bones, this.raycaster, this.camera, this.poleTargets, this.drag, { clientX: this.lastPointer.x, clientY: this.lastPointer.y });
    this.applyPropFollow();
    this.refresh();
    this.onDrag?.();
  };

  private onContextMenu = (e: MouseEvent): void => {
    if (!this.enabled || !this.modal) return;
    e.preventDefault();
    this.cancelModal();
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    if (this.modal) { e.preventDefault(); e.stopPropagation(); return; }
    if (e.button !== 0) return;
    const handle = this.hit(e.clientX, e.clientY);
    if (!handle) return;
    e.preventDefault();
    e.stopPropagation();
    this.setSelection([handle.bone]);
    this.onSelect?.([handle.bone]);
    this.orbit.enabled = false;
    this.drag = startDrag(this.bones, this.raycaster, this.camera, this.poleTargets, handle, e);
    if (!this.drag) this.orbit.enabled = true;
    else this.emitTwist(this.drag.grab);
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.enabled) return;
    this.lastPointer = { x: e.clientX, y: e.clientY };
    if (this.modal) { this.updateModal(e.clientX, e.clientY); return; }
    if (!this.drag) {
      const h = this.hit(e.clientX, e.clientY);
      const name = h?.bone ?? null;
      if (name !== this.hover) { this.hover = name; this.paintNodes(); }
      return;
    }
    this.setRay(e.clientX, e.clientY);
    updateDrag(this.bones, this.raycaster, this.camera, this.poleTargets, this.drag, e);
    this.applyPropFollow();
    this.refresh();
    this.emitTwist(this.drag.grab);
    this.onDrag?.();
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (this.modal) { if (e.button === 2) this.cancelModal(); else this.confirmModal(); return; }
    const d = this.drag;
    this.drag = null;
    this.orbit.enabled = true;
    this.onTwist?.(null);
    if (!d) return;
    if (!d.moved) return;
    this.syncWorld();
    this.emitCommit(d.affected, d);
  };

  dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    this.setEnabled(false);
  }
}
