import { glbToGltf, isolateSubMesh, bytesToTexture } from '../render/loaders';
import { THREE, makeMaterial, makeOrbit, partMatrix, CHAR_LIGHTING } from '../render/three-core';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { displayRotationFor, socketFromMatrix } from './socket-math';
import { fitToSilhouette } from './icon-render';
import { steadyAxisRotate } from './gizmo-rotate';

export interface Socket { offset: number[]; rotate: number[]; scale?: number }

export interface MeshInput {
  glb: Uint8Array;
  texture?: Uint8Array | null;
  subMesh?: string | null;
  scale?: number;
}

export interface PartMount {
  parent: Socket;
  self: Socket | null;
  mesh: MeshInput;
  point?: string;
}

export type GizmoMode = 'translate' | 'rotate';

export interface PointMarker { id: string; label: string; socket: Socket }

export interface SurfaceHit {
  offset: [number, number, number];
  normal: [number, number, number];
}

const WHITE_PIXEL = new Uint8Array([255, 255, 255, 255]);

export type ViewName = 'free' | 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';

type Lighting = { ambient: number[]; keyDir: number[]; keyColour: number[] };

export interface IconView { turn: number; tilt: number; roll: number; padding: number; lighting: Lighting }

export const ICON_FRAME = 0.8;

export class WeaponEngine {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(35, 1, 0.005, 100);
  private ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
  private iconCam = new THREE.OrthographicCamera(-1, 1, 1, -1, -100, 100);
  private iconView: IconView | null = null;
  private lighting: Lighting = CHAR_LIGHTING;
  private posed = new THREE.Group();
  private view: ViewName = 'free';
  onViewChange?: (v: ViewName) => void;
  private renderer: THREE.WebGLRenderer;
  private orbit: ReturnType<typeof makeOrbit>;
  private raf = 0;
  private disposed = false;

  private gunRoot = new THREE.Group();
  private gunMeshes: THREE.Mesh[] = [];
  private parts = new Map<string, THREE.Object3D>();
  private markers = new Map<string, THREE.Object3D>();
  private markerRoot = new THREE.Group();
  private white: THREE.Texture | null = null;
  private raycaster = new THREE.Raycaster();
  private mounts = new Map<string, PartMount>();
  private gizmo: TransformControls | null = null;
  private gizmoTarget = new THREE.Object3D();
  private gizmoPoint: string | null = null;
  private gizmoDragging = false;
  onGizmo?: (point: string, socket: Socket, done: boolean) => void;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setClearColor(0x14141a, 1);
    this.posed.add(this.gunRoot);
    this.scene.add(this.posed);
    this.gunRoot.add(this.markerRoot);
    this.markerRoot.add(this.gizmoTarget);
    this.orbit = makeOrbit(() => (this.view === 'free' ? this.camera : this.ortho), canvas, new THREE.Vector3(0, 0, 0));
    this.orbit.onRotate = () => { if (this.view !== 'free') { this.setView('free'); this.onViewChange?.('free'); } };
    this.orbit.state.radius = 1.2;
    this.orbit.apply();
    this.resize();
    this.loop();
  }

  async setGun(input: MeshInput | null): Promise<void> {
    this.clearGun();
    if (!input) return;

    const obj = await this.loadMesh(input);
    this.gunRoot.add(obj);
    obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) this.gunMeshes.push(m); });
    this.orientForDisplay(obj);
    this.frame();
  }

  private orientForDisplay(obj: THREE.Object3D): void {
    const pose = this.posed.quaternion.clone();
    this.posed.quaternion.identity();
    this.posed.updateMatrixWorld(true);
    this.gunRoot.rotation.set(0, 0, 0);
    this.gunRoot.updateMatrixWorld(true);

    const size = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...displayRotationFor(size), 'XYZ'));

    this.gunRoot.quaternion.copy(q);
    this.posed.quaternion.copy(pose);
    this.posed.updateMatrixWorld(true);
  }

  private async loadMesh(input: MeshInput): Promise<THREE.Object3D> {
    const gltf = await glbToGltf(input.glb);
    const obj = gltf.scene;
    isolateSubMesh(obj, input.subMesh ?? null);

    const tex = input.texture ? await bytesToTexture(input.texture, false) : this.whiteTexture();
    const mat = makeMaterial(tex, this.lighting, true);
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals();
      m.material = mat;
      m.frustumCulled = false;
    });
    if (input.scale && input.scale !== 1) obj.scale.setScalar(input.scale);
    return obj;
  }

  private clearGun() {
    for (const child of [...this.gunRoot.children]) {
      if (child === this.markerRoot) continue;
      this.gunRoot.remove(child);
      disposeTree(child);
    }
    this.gunMeshes = [];
    this.parts.clear();
    this.mounts.clear();
  }

  async setPart(slotId: string, mount: PartMount | null): Promise<void> {
    const existing = this.parts.get(slotId);
    if (existing) {
      existing.parent?.remove(existing);
      disposeTree(existing);
      this.parts.delete(slotId);
      this.mounts.delete(slotId);
    }
    if (!mount) return;

    const obj = await this.loadMesh(mount.mesh);
    const holder = new THREE.Object3D();
    holder.matrixAutoUpdate = false;
    holder.matrix.copy(partMatrix(mount.parent, mount.self));
    holder.add(obj);
    this.gunRoot.add(holder);
    this.parts.set(slotId, holder);
    this.mounts.set(slotId, mount);
  }

  hasPart(slotId: string): boolean { return this.parts.has(slotId); }

  updatePartSocket(slotId: string, parent: Socket, self: Socket | null): void {
    const holder = this.parts.get(slotId);
    if (!holder) return;
    holder.matrix.copy(partMatrix(parent, self));
    holder.matrixWorldNeedsUpdate = true;
    const m = this.mounts.get(slotId);
    if (m) this.mounts.set(slotId, { ...m, parent, self });
  }

  setMarkers(points: PointMarker[], selectedId?: string | null): void {
    for (const [id, obj] of this.markers) {
      if (points.some((p) => p.id === id)) continue;
      obj.parent?.remove(obj);
      disposeTree(obj);
      this.markers.delete(id);
    }
    for (const p of points) {
      let obj = this.markers.get(p.id);
      if (!obj) {
        obj = makeMarker();
        this.markerRoot.add(obj);
        this.markers.set(p.id, obj);
      }
      obj.matrixAutoUpdate = false;
      obj.userData.base = partMatrix(p.socket, null);
      obj.matrix.copy(obj.userData.base);
      obj.matrixWorldNeedsUpdate = true;
      const mat = ((obj as THREE.Mesh).material as THREE.MeshBasicMaterial);
      mat.color.set(p.id === selectedId ? 0xffd23f : 0x5b8cff);
      mat.opacity = p.id === selectedId ? 1 : 0.65;
    }
  }

  setGizmo(point: PointMarker | null, mode: GizmoMode = 'translate'): void {
    if (this.gizmoDragging) return;
    if (!point) {
      if (this.gizmo) { this.gizmo.detach(); this.gizmo.enabled = false; }
      this.gizmoPoint = null;
      return;
    }
    const g = this.ensureGizmo();
    partMatrix(point.socket, null).decompose(this.gizmoTarget.position, this.gizmoTarget.quaternion, this.gizmoTarget.scale);
    this.gizmoTarget.updateMatrix();
    this.gizmoPoint = point.id;
    g.setMode(mode);
    g.setSpace(mode === 'translate' ? 'world' : 'local');
    g.enabled = true;
    if (g.object !== this.gizmoTarget) g.attach(this.gizmoTarget);
  }

  setGizmoSnap(on: boolean): void {
    if (!this.gizmo) return;
    this.gizmo.setTranslationSnap(on ? 0.005 : null);
    this.gizmo.setRotationSnap(on ? Math.PI / 12 : null);
  }

  private ensureGizmo(): TransformControls {
    if (this.gizmo) return this.gizmo;
    const g = new TransformControls(this.cam(), this.renderer.domElement);
    g.size = 0.8;
    steadyAxisRotate(g);
    const keep = new Set(['X', 'Y', 'Z']);
    const inner = (g as unknown as { _gizmo?: { gizmo: Record<string, THREE.Object3D>; picker: Record<string, THREE.Object3D> } })._gizmo;
    if (inner) for (const mode of ['translate', 'rotate', 'scale']) for (const grp of [inner.gizmo[mode], inner.picker[mode]]) {
      if (grp) for (const c of [...grp.children]) if (!keep.has(c.name)) grp.remove(c);
    }
    g.addEventListener('dragging-changed', (e) => {
      const dragging = (e as unknown as { value: boolean }).value;
      this.gizmoDragging = dragging;
      this.orbit.enabled = !dragging;
      if (!dragging) this.emitGizmo(true);
    });
    g.addEventListener('objectChange', () => this.emitGizmo(false));
    this.scene.add(g.getHelper());
    this.gizmo = g;
    return g;
  }

  private emitGizmo(done: boolean): void {
    const id = this.gizmoPoint;
    if (!id) return;
    this.gizmoTarget.updateMatrix();
    const socket = socketFromMatrix(this.gizmoTarget.matrix);
    const marker = this.markers.get(id);
    if (marker) marker.userData.base = partMatrix(socket, null);
    for (const [slotId, m] of this.mounts) {
      if (m.point === id) this.updatePartSocket(slotId, socket, m.self);
    }
    this.onGizmo?.(id, socket, done);
  }

  pickMarker(clientX: number, clientY: number, radius = 16): string | null {
    const r = this.canvas.getBoundingClientRect();
    const cam = this.cam();
    const v = new THREE.Vector3();
    let best: string | null = null;
    let bestD = radius;
    for (const [id, obj] of this.markers) {
      obj.getWorldPosition(v).project(cam);
      const d = Math.hypot(r.left + (v.x + 1) / 2 * r.width - clientX, r.top + (1 - v.y) / 2 * r.height - clientY);
      if (d <= bestD) { bestD = d; best = id; }
    }
    return best;
  }

  gizmoBusy(): boolean { return Boolean(this.gizmo?.axis) || this.gizmoDragging; }

  pickSurface(clientX: number, clientY: number): SurfaceHit | null {
    if (!this.gunMeshes.length) return null;
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - r.left) / r.width) * 2 - 1,
      -((clientY - r.top) / r.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.cam());
    const hits = this.raycaster.intersectObjects(this.gunMeshes, false);
    const hit = hits[0];
    if (!hit) return null;

    const local = this.gunRoot.worldToLocal(hit.point.clone());
    const n = hit.face
      ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize()
      : new THREE.Vector3(0, 1, 0);
    const localN = n.transformDirection(new THREE.Matrix4().copy(this.gunRoot.matrixWorld).invert()).normalize();
    return {
      offset: [local.x, local.y, local.z],
      normal: [localN.x, localN.y, localN.z],
    };
  }

  private cam(): THREE.PerspectiveCamera | THREE.OrthographicCamera {
    if (this.iconView) return this.iconCam;
    return this.view === 'free' ? this.camera : this.ortho;
  }

  setIconView(v: IconView | null): void {
    const was = this.iconView;
    this.iconView = v;
    this.orbit.enabled = !v;
    const DEG = Math.PI / 180;
    if (v) this.posed.quaternion.setFromEuler(new THREE.Euler(v.roll * DEG, v.turn * DEG, v.tilt * DEG, 'YZX'));
    else this.posed.quaternion.identity();
    this.posed.updateMatrixWorld(true);
    this.setLighting(v ? v.lighting : CHAR_LIGHTING);
    if (v) this.fitIcon();
    else if (was) this.frame();
  }

  private setLighting(l: Lighting): void {
    this.lighting = l;
    this.posed.traverse((o) => {
      const m = o as THREE.Mesh;
      const u = m.isMesh ? (m.material as THREE.ShaderMaterial).uniforms : undefined;
      if (!u?.keyDir) return;
      u.ambient.value.set(...(l.ambient as [number, number, number]));
      u.keyDir.value.set(...(l.keyDir as [number, number, number]));
      u.keyColour.value.set(...(l.keyColour as [number, number, number]));
    });
  }

  private fitIcon(): void {
    const v = this.iconView;
    if (!v || !this.gunMeshes.length) return;
    const cam = this.iconCam;
    cam.position.copy(new THREE.Vector3(1, Math.tan(THREE.MathUtils.degToRad(30)), 1).normalize().multiplyScalar(10));
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    fitToSilhouette(this.posed, cam, v.padding, 1);
    const half = cam.top / ICON_FRAME;
    const aspect = this.camera.aspect || 1;
    const h = aspect >= 1 ? half : half / aspect;
    cam.top = h; cam.bottom = -h;
    cam.right = h * aspect; cam.left = -h * aspect;
    cam.updateProjectionMatrix();
  }

  getView(): ViewName { return this.view; }

  setView(v: ViewName, muzzle?: Socket | null): void {
    const was = this.view;
    this.view = v;
    const o = this.orbit;
    if (v === 'free') {
      if (was !== 'free') o.state.radius *= 0.42 / Math.tan((this.camera.fov * Math.PI) / 360);
      o.minPhi = 0.05;
      o.apply();
      return;
    }
    const s = this.muzzleSign(muzzle);
    const rightTheta = s > 0 ? Math.PI / 2 : -Math.PI / 2;
    const at: Record<Exclude<ViewName, 'free'>, [number, number]> = {
      front: [s > 0 ? 0 : Math.PI, Math.PI / 2],
      back: [s > 0 ? Math.PI : 0, Math.PI / 2],
      right: [rightTheta, Math.PI / 2],
      left: [-rightTheta, Math.PI / 2],
      top: [rightTheta, 1e-4],
      bottom: [rightTheta, Math.PI - 1e-4],
    };
    o.minPhi = 1e-4;
    [o.state.theta, o.state.phi] = at[v];
    this.frame();
  }

  private muzzleSign(muzzle?: Socket | null): number {
    this.gunRoot.updateMatrixWorld(true);
    if (muzzle && muzzle.offset.some((n) => n !== 0)) {
      const x = new THREE.Vector3(muzzle.offset[0], muzzle.offset[1], muzzle.offset[2]).applyQuaternion(this.gunRoot.quaternion).x;
      if (Math.abs(x) > 1e-4) return Math.sign(x);
    }
    const pts: THREE.Vector3[] = [];
    const v = new THREE.Vector3();
    for (const m of this.gunMeshes) {
      const pos = m.geometry.getAttribute('position');
      if (!pos) continue;
      const step = Math.max(1, Math.floor(pos.count / 4000));
      for (let i = 0; i < pos.count; i += step) pts.push(v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).clone());
    }
    if (!pts.length) return 1;
    let lo = Infinity, hi = -Infinity;
    for (const p of pts) { lo = Math.min(lo, p.x); hi = Math.max(hi, p.x); }
    const band = (hi - lo) * 0.15;
    const height = (keep: (x: number) => boolean) => {
      let a = Infinity, b = -Infinity;
      for (const p of pts) if (keep(p.x)) { a = Math.min(a, p.y); b = Math.max(b, p.y); }
      return b > a ? b - a : 0;
    };
    return height((x) => x > hi - band) <= height((x) => x < lo + band) ? 1 : -1;
  }

  gunSize(): { x: number; y: number; z: number } | null {
    if (!this.gunMeshes.length) return null;
    this.gunRoot.updateMatrixWorld(true);
    const toModel = new THREE.Matrix4().copy(this.gunRoot.matrixWorld).invert();
    const box = new THREE.Box3();
    for (const m of this.gunMeshes) {
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      box.union(m.geometry.boundingBox!.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(toModel, m.matrixWorld)));
    }
    if (box.isEmpty()) return null;
    const s = box.getSize(new THREE.Vector3());
    return { x: s.x, y: s.y, z: s.z };
  }

  frame(): void {
    if (this.iconView) { this.fitIcon(); return; }
    if (!this.gunMeshes.length) return;
    const box = new THREE.Box3().setFromObject(this.gunRoot);
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    const extent = (this.view === 'free' ? Math.max(size.x, size.y, size.z) : this.viewExtent(size)) || 0.5;
    const fovV = (this.camera.fov * Math.PI) / 180;
    this.orbit.setTarget(centre);
    this.orbit.state.radius = (extent * 1.25) / (2 * Math.tan(fovV / 2));
    this.orbit.apply();
  }

  private viewExtent(size: THREE.Vector3): number {
    const aspect = this.camera.aspect || 1;
    const wide = this.view === 'front' || this.view === 'back' ? size.z : size.x;
    const tall = this.view === 'top' || this.view === 'bottom' ? size.z : size.y;
    return Math.max(wide / aspect, tall) * 0.75;
  }

  resize(): void {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    (this.ortho as THREE.OrthographicCamera & { __aspect?: number }).__aspect = w / h;
    this.orbit.apply();
    this.fitIcon();
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    if (this.gizmo) this.gizmo.camera = this.cam();
    this.sizeMarkers();
    this.renderer.render(this.scene, this.cam());
  };

  private sizeMarkers(): void {
    if (!this.markers.size) return;
    const cam = this.cam();
    const h = this.canvas.clientHeight || 1;
    const span = (cam as THREE.OrthographicCamera).isOrthographicCamera
      ? ((cam as THREE.OrthographicCamera).top - (cam as THREE.OrthographicCamera).bottom)
      : 2 * this.orbit.state.radius * Math.tan(((cam as THREE.PerspectiveCamera).fov * Math.PI) / 360);
    const scale = new THREE.Matrix4();
    const s = (4 * span / h) / 0.012;
    scale.makeScale(s, s, s);
    for (const obj of this.markers.values()) {
      const base = obj.userData.base as THREE.Matrix4 | undefined;
      if (!base) continue;
      obj.matrix.multiplyMatrices(base, scale);
      obj.matrixWorldNeedsUpdate = true;
    }
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.gizmo?.disconnect();
    this.orbit.dispose();
    disposeTree(this.scene);
    this.white?.dispose();
    this.renderer.dispose();
  }

  private whiteTexture(): THREE.Texture {
    if (this.white) return this.white;
    const t = new THREE.DataTexture(WHITE_PIXEL, 1, 1, THREE.RGBAFormat);
    t.needsUpdate = true;
    this.white = t;
    return t;
  }
}

function makeMarker(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(0.012, 12, 8);
  const mat = new THREE.MeshBasicMaterial({ color: 0x5b8cff, transparent: true, opacity: 0.65, depthTest: false });
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = 10;
  m.frustumCulled = false;
  return m;
}

export function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | THREE.Material[];
    for (const one of Array.isArray(mat) ? mat : [mat]) one?.dispose();
  });
}
