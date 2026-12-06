import { glbToGltf, isolateSubMesh, bytesToTexture } from '../render/loaders';
import { THREE, makeMaterial, makeSkinnedMaterial, makeOrbit, partMatrix, CHAR_LIGHTING } from '../render/three-core';
import { boneRestMap, captureSkeletonBind, normaliseClip, retargetAttachments, type SkeletonBind } from '../render/anim';
import { RigSet } from '../render/rigset';
import { PLACE_BONE, propsAt, type PropPlace } from '@core/anim/markers';
import type { ClipEvent } from '@core/model/project';
import { disposeTree, type MeshInput, type Socket } from './weapon-engine';
import { PoseController, type StoredEdit } from './pose-controller';
import { sampleEdits } from './pose-sample';
import { editTickOf, snapTick, type Keyframes } from '@core/anim/pose-edit';

const RIGHT_PROP = 'Bip01_Prop1';
export const WEAPON_HAND_BONE = RIGHT_PROP;

export const RELOAD_HAND_BONE = PLACE_BONE.righthand;

export interface HoldSpec { bone: string; socket: Socket | null }

const BONE_FOR: Record<Exclude<PropPlace, 'gun' | 'hidden'>, string> = PLACE_BONE;

export interface BodyInput { glb: Uint8Array; skinTexture: Uint8Array }

export interface PoseClip {
  lengthSeconds: number;
  frames: number;
  lengthScale: number;
  endTick: number | null;
}

export interface SocketPair { parent: Socket | null; self: Socket | null }

export interface PropInput extends MeshInput {
  item: string;
  gunSocket?: SocketPair | null;
  handSocket?: Partial<Record<Exclude<PropPlace, 'gun' | 'hidden'>, Socket | null>>;
}

const WHITE_PIXEL = new Uint8Array([255, 255, 255, 255]);

export class RigEngine {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(35, 1, 0.01, 100);
  private renderer: THREE.WebGLRenderer;
  private orbit: ReturnType<typeof makeOrbit>;
  private rigs = new RigSet(this.scene);
  private raf = 0;
  private disposed = false;

  private bodySkel: SkeletonBind | null = null;
  private bodyRest: Map<string, THREE.Quaternion> | null = null;
  private bodyMeshes: THREE.SkinnedMesh[] = [];
  private gunHolder: THREE.Object3D | null = null;
  private props = new Map<string, THREE.Object3D>();
  private events: ClipEvent[] = [];
  private white: THREE.Texture | null = null;

  private playing = false;
  private lastFrame = 0;
  private speed = 1;
  private looping = false;

  onTime: ((t01: number) => void) | null = null;

  onClipBound: ((info: { tracks: number; bound: number; missing: string[] }) => void) | null = null;

  status(): { bound: number; tracks: number; time: number; duration: number; playing: boolean; props: string } {
    const clip = this.rigs.clip?.clip;
    return {
      bound: this.lastBound,
      tracks: clip?.tracks.length ?? 0,
      time: this.rigs.time(),
      duration: this.rigs.duration(),
      playing: this.playing,
      props: this.pose.propReport(),
    };
  }

  private lastBound = 0;

  private queue: Promise<unknown> = Promise.resolve();
  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private gunInput: { mesh: MeshInput; hold: HoldSpec | null } | null = null;
  private propInputs = new Map<string, PropInput>();

  readonly pose: PoseController;

  private keyframes: Keyframes = {};
  private keyClip: PoseClip | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setClearColor(0x14141a, 1);
    this.orbit = makeOrbit(() => this.camera, canvas, new THREE.Vector3(0, 0.9, 0));
    this.orbit.state.radius = 2.6;
    this.orbit.apply();
    this.pose = new PoseController(canvas, this.camera, this.scene, this.orbit);
    this.resize();
    this.loop();
  }

  setPoseKeys(keyframes: Keyframes, clip: PoseClip | null): void {
    this.keyframes = keyframes;
    this.keyClip = clip;
    this.repose();
  }

  private editsNow(): StoredEdit[] {
    const c = this.keyClip;
    if (!c) return [];
    const raw = editTickOf(this.time01(), c.lengthSeconds, c.lengthScale, c.endTick);
    const sampled = sampleEdits(this.keyframes, this.playing ? raw : snapTick(raw, c.lengthSeconds, c.frames));
    const live = this.pose.liveEdits();
    if (!live.length) return sampled;
    const byBone = new Map(sampled.map((e) => [e.bone, e]));
    for (const e of live) byBone.set(e.bone, e);
    return [...byBone.values()];
  }

  setPosing(on: boolean): void {
    if (this.pose.isEnabled() === on) return;
    if (!on) { this.pose.setEnabled(false); return; }

    this.playing = false;
    this.pose.restoreBase();
    this.rigs.repose(this.rigs.time());
    this.pose.setEnabled(true);
    this.pose.captureBase();
    this.pose.applyEdits(this.editsNow());
  }

  private posingActive(): boolean {
    return this.pose.isEnabled() || Object.keys(this.keyframes).length > 0;
  }

  private repose(): void {
    if (!this.posingActive()) { this.rigs.repose(this.rigs.time()); return; }
    this.pose.restoreBase();
    this.rigs.repose(this.rigs.time());
    this.pose.captureBase();
    this.pose.applyEdits(this.editsNow());
  }

  private reportBinding(clip: THREE.AnimationClip): void {
    const root = this.rigs.bodyRig()?.root;
    if (!root) return;
    const missing: string[] = [];
    let bound = 0;
    for (const t of clip.tracks) {
      const parsed = THREE.PropertyBinding.parseTrackName(t.name);
      const node = THREE.PropertyBinding.findNode(root, parsed.nodeName);
      if (node) bound++;
      else if (missing.length < 8) missing.push(parsed.nodeName);
    }
    this.lastBound = bound;
    this.onClipBound?.({ tracks: clip.tracks.length, bound, missing });
  }

  private reposeSampled(advance: () => void): void {
    if (!this.posingActive()) { advance(); return; }
    this.pose.restoreBase();
    advance();
    this.pose.captureBase();
    this.pose.applyEdits(this.editsNow());
  }

  setBody(input: BodyInput | null): Promise<void> {
    return this.enqueue(async () => {
      await this.loadBody(input);
      if (this.gunInput) await this.mountGun(this.gunInput.mesh, this.gunInput.hold);
      for (const p of this.propInputs.values()) await this.mountProp(p);
      this.applyProps(this.time01());
    });
  }

  private async loadBody(input: BodyInput | null): Promise<void> {
    this.rigs.removeKind('body');
    this.bodySkel = null;
    this.bodyRest = null;
    this.bodyMeshes = [];
    if (this.gunHolder?.parent) this.gunHolder.parent.remove(this.gunHolder);
    this.gunHolder = null;
    for (const o of this.props.values()) o.parent?.remove(o);
    this.props.clear();
    if (!input) return;

    const gltf = await glbToGltf(input.glb);
    const root = gltf.scene;
    const tex = await bytesToTexture(input.skinTexture, false);
    const mat = makeSkinnedMaterial(tex, CHAR_LIGHTING, true);
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals();
      m.material = mat;
      m.frustumCulled = false;
    });

    this.bodySkel = captureSkeletonBind(root);
    this.bodyRest = boneRestMap(root);
    this.bodyMeshes = [];
    root.traverse((o) => { const sm = o as THREE.SkinnedMesh; if (sm.isSkinnedMesh) this.bodyMeshes.push(sm); });
    this.rigs.add('body', root);
    this.groundToClip();
    this.frameBody(root);
    this.pose.attach(root);
  }

  setClip(glb: Uint8Array | null, sourceFormat = 'x'): Promise<void> {
    return this.enqueue(async () => {
      if (!glb) { this.rigs.setClip(null); return; }
      const gltf = await glbToGltf(glb);
      const raw = gltf.animations[0];
      if (!raw) { this.rigs.setClip(null); return; }

      const norm = normaliseClip(raw, sourceFormat, {
        clipScene: gltf.scene,
        bodySkel: this.bodySkel ?? undefined,
        clipRest: boneRestMap(gltf.scene),
        bodyRest: this.bodyRest ?? undefined,
      });
      this.rigs.setClip(norm);

      this.reportBinding(norm.clip);
      this.pose.resetToRest();

      const bodyRoot = this.rigs.bodyRig()?.root;
      if (norm.propMeta && bodyRoot) {
        const baked = retargetAttachments(norm.propMeta, bodyRoot, (t) => this.rigs.setTime(t));
        const propTracks = baked.filter((t) => /^Bip01_Prop\d\./.test(t.name));
        if (propTracks.length) { norm.clip.tracks.push(...propTracks); this.rigs.setClip(norm); }
      }

      this.pose.setClipTracks(norm.clip.tracks.map((t) => t.name));

      this.groundToClip();
      this.rigs.setLoop(true);
      this.rigs.restart();
      this.seek(0);
    });
  }

  private groundToClip(): void {
    const body = this.rigs.bodyRig();
    if (!body || !this.bodyMeshes.length) return;
    const hasClip = Boolean(this.rigs.clip);
    const saved = this.rigs.time();
    const dur = this.rigs.duration() || 1;
    const K = hasClip ? 10 : 0;
    let minY = Infinity;
    for (let i = 0; i <= K; i++) {
      if (hasClip) this.rigs.setTime((i / Math.max(K, 1)) * dur);
      body.root.updateMatrixWorld(true);
      const y = this.skinnedMinY();
      if (y < minY) minY = y;
    }
    if (hasClip) { this.rigs.setTime(saved); body.root.updateMatrixWorld(true); }
    if (!Number.isFinite(minY)) return;
    this.rigs.setGroundOffset(this.rigs.groundOffset - minY);
  }

  private skinnedMinY(): number {
    let m = Infinity;
    const v = new THREE.Vector3();
    for (const sm of this.bodyMeshes) {
      const pos = sm.geometry.getAttribute('position');
      if (!pos) continue;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos as THREE.BufferAttribute, i);
        sm.applyBoneTransform(i, v);
        v.applyMatrix4(sm.matrixWorld);
        if (v.y < m) m = v.y;
      }
    }
    return m;
  }

  private frameBody(root: THREE.Object3D): void {
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    this.orbit.setTarget(new THREE.Vector3(0, c.y, 0));
    this.orbit.state.radius = Math.max(size.y, 1) * 1.9;
    this.orbit.apply();
  }

  setGun(input: MeshInput | null, hold: HoldSpec | null): Promise<void> {
    this.gunInput = input ? { mesh: input, hold } : null;
    return this.enqueue(() => this.mountGun(input, hold));
  }

  private async mountGun(input: MeshInput | null, hold: HoldSpec | null): Promise<void> {
    this.detachGun();
    if (!input) return;
    const bone = this.bone(hold?.bone ?? RIGHT_PROP);
    if (!bone) { console.warn(`[RigEngine] no ${hold?.bone ?? RIGHT_PROP} bone on this rig; the gun cannot be held`); return; }

    const obj = await this.loadMesh(input);
    const holder = new THREE.Object3D();
    holder.matrixAutoUpdate = false;
    holder.matrix.copy(partMatrix(null, hold?.socket ?? null));
    holder.add(obj);
    bone.add(holder);
    this.gunHolder = holder;
  }

  private detachGun(): void {
    if (this.gunHolder?.parent) this.gunHolder.parent.remove(this.gunHolder);
    this.gunHolder = null;
  }

  setPropTimeline(events: ClipEvent[]): void {
    this.events = events;
    this.applyProps(this.time01());
  }

  setProp(input: PropInput): Promise<void> {
    this.propInputs.set(input.item, input);
    return this.enqueue(() => this.mountProp(input));
  }

  private async mountProp(input: PropInput): Promise<void> {
    const old = this.props.get(input.item);
    if (old?.parent) old.parent.remove(old);
    this.props.delete(input.item);
    const obj = await this.loadMesh(input);
    const holder = new THREE.Object3D();
    holder.matrixAutoUpdate = false;
    holder.userData.gunSocket = input.gunSocket ?? null;
    holder.userData.handSocket = input.handSocket ?? {};
    holder.add(obj);
    holder.visible = false;
    this.scene.add(holder);
    this.props.set(input.item, holder);
    this.applyProps(this.time01());
  }

  removeProp(item: string): void {
    this.propInputs.delete(item);
    const o = this.props.get(item);
    if (o?.parent) o.parent.remove(o);
    this.props.delete(item);
  }

  private applyProps(t01: number): void {
    if (!this.props.size) return;
    const shots = new Map(propsAt(this.events, t01).map((s) => [s.item, s.place]));

    for (const [item, holder] of this.props) {
      const place = shots.get(item);
      if (!place) { holder.visible = false; continue; }

      const target = place === 'gun'
        ? (this.gunHolder ?? this.scene)
        : (this.bone(BONE_FOR[place]) ?? this.scene);

      if (holder.parent !== target || holder.userData.place !== place) {
        target.add(holder);
        const sockets = (holder.userData.handSocket ?? {}) as Partial<Record<string, Socket | null>>;
        const gun = (holder.userData.gunSocket ?? null) as SocketPair | null;
        holder.matrix.copy(place === 'gun'
          ? partMatrix(gun?.parent ?? null, gun?.self ?? null)
          : partMatrix(null, sockets[place] ?? null));
        holder.userData.place = place;
      }
      holder.visible = true;
    }
  }

  play(): void {
    if (!this.looping && this.time01() >= 0.999) this.seek(0);
    this.playing = true;
    this.lastFrame = performance.now();
  }
  pause(): void { this.playing = false; }
  get isPlaying(): boolean { return this.playing; }

  setSpeed(s: number): void { this.speed = Math.max(0.05, Math.min(4, s)); }
  setLoop(on: boolean): void { this.looping = on; }
  replay(): void { this.seek(0); this.play(); }

  seek(t01: number): void {
    const t = Math.max(0, Math.min(1, t01));
    this.playing = false;
    this.pose.clearLive();
    const active = this.posingActive();
    if (active) this.pose.restoreBase();
    const dur = this.rigs.duration();
    this.rigs.setTime(Math.min(t * dur, dur * (1 - 1e-6)));
    if (active) { this.pose.captureBase(); this.pose.applyEdits(this.editsNow()); }
    this.applyProps(t);
    this.onTime?.(t);
  }

  time01(): number {
    const d = this.rigs.duration();
    return d > 0 ? Math.max(0, Math.min(1, this.rigs.time() / d)) : 0;
  }

  durationSeconds(): number { return this.rigs.duration(); }

  private bone(name: string): THREE.Object3D | null {
    const body = this.rigs.bodyRig();
    if (!body) return null;
    return body.root.getObjectByName(name) ?? body.root.getObjectByName(RIGHT_PROP) ?? null;
  }

  private async loadMesh(input: MeshInput): Promise<THREE.Object3D> {
    const gltf = await glbToGltf(input.glb);
    const obj = gltf.scene;
    isolateSubMesh(obj, input.subMesh ?? null);
    const tex = input.texture ? await bytesToTexture(input.texture, false) : this.whiteTexture();
    const mat = makeMaterial(tex, CHAR_LIGHTING, true);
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

  private whiteTexture(): THREE.Texture {
    if (!this.white) {
      this.white = new THREE.DataTexture(WHITE_PIXEL, 1, 1, THREE.RGBAFormat);
      this.white.needsUpdate = true;
    }
    return this.white;
  }

  resize(): void {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private loop = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    if (this.playing) {
      const dt = Math.min(0.1, (now - this.lastFrame) / 1000) * this.speed;
      this.reposeSampled(() => this.rigs.update(dt));
      let t = this.time01();
      if (this.looping && t >= 0.999) { this.reposeSampled(() => this.rigs.setTime(0)); t = 0; }
      this.applyProps(t);
      this.onTime?.(t);
    } else if (this.pose.isEnabled()) {
      this.pose.refresh();
    }
    this.lastFrame = now;
    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.pose.dispose();
    this.orbit.dispose?.();
    disposeTree(this.scene);
    this.white?.dispose();
    this.renderer.dispose();
  }
}
