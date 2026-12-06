import { THREE } from '../render/three-core';
import { clipFrameTicks, clipTickSpan } from '@core/anim/xedit';

export interface MixerLike {
  clip: { clip: { duration: number; tracks: Array<{ name: string }> } } | null;
  bodyRig(): { root: THREE.Object3D } | null | undefined;
  setTime(t: number): void;
  time(): number;
  duration(): number;
}

export interface Pose { quat: THREE.Quaternion; pos: THREE.Vector3 }

export interface BoneKey { tick: number; rot: THREE.Quaternion; pos: THREE.Vector3; auto?: boolean }

export const PROP_HAND: ReadonlyArray<readonly [string, string]> = [
  ['Bip01_Prop1', 'Bip01_R_Hand'],
  ['Bip01_Prop2', 'Bip01_L_Hand'],
];

export interface ClipPoseHost {
  rigs: MixerLike;
  editText: string | null;
  editSetName(): string | null;
  onPlaying?: (playing: boolean) => void;
  onFrame?: (time: number, duration: number) => void;
  onBoneEdit?: () => void;
}

export class ClipPose {
  private boneBase = new Map<string, Pose>();
  private propRest = new Map<string, Pose>();
  private propClipRel = new Map<string, THREE.Matrix4>();
  private poleTargets = new Map<string, THREE.Vector3>();

  private boneKeys = new Map<string, BoneKey[]>();
  private liveEdits = new Map<string, { rot: THREE.Quaternion; pos: THREE.Vector3 }>();
  private autoKey = true;

  private bodyBones = new Map<string, THREE.Object3D>();

  editMode = false;
  playing = false;
  finished = false;
  looping = true;

  lengthScale = 1;
  clipEnd: number | null = null;
  private holdTick: number | null = null;
  private framesCache: number[] | null = null;

  constructor(private host: ClipPoseHost) {}

  private get rigs(): MixerLike { return this.host.rigs; }

  buildBoneMap(): void {
    this.bodyBones.clear();
    const root = this.rigs.bodyRig()?.root;
    if (!root) return;
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      const b = o as THREE.Bone;
      if (b.isBone && b.name) this.bodyBones.set(b.name, b);
    });
    for (const [prop] of PROP_HAND) {
      if (!this.bodyBones.has(prop)) {
        const o = root.getObjectByName(prop);
        if (o) this.bodyBones.set(prop, o);
      }
    }
  }

  captureRest(): void {
    this.propRest.clear();
    this.propClipRel.clear();
    for (const [name, bone] of this.bodyBones) {
      this.propRest.set(name, { quat: bone.quaternion.clone(), pos: bone.position.clone() });
    }
  }

  onClipChanged(editText: string | null): void {
    if (this.editMode) this.exitEditMode();
    this.host.editText = editText;
    this.boneKeys.clear();
    this.liveEdits.clear();
    this.framesCache = null;
    this.holdTick = null;
    this.lengthScale = 1;
    this.clipEnd = null;
  }

  seek(frac: number): void {
    const posing = this.editMode || this.previewActive();
    const [lo, hi] = this.clipTickRange();
    const se = this.scaledEnd();
    const dur = this.rigs.duration();
    const tick = lo + Math.max(0, Math.min(1, frac)) * (hi - lo);
    const af = se > lo ? Math.min(1, (tick - lo) / (se - lo)) : 0;
    if (posing) this.restoreBase();
    this.rigs.setTime(Math.min(af * dur, dur * (1 - 1e-6)));
    this.holdTick = tick > se ? Math.min(tick, hi) : null;
    if (posing) {
      if (this.editMode) this.liveEdits.clear();
      this.captureBoneBase();
      this.applyBoneOverrides();
    }
  }

  seekTick(tick: number): void {
    const [lo, hi] = this.clipTickRange();
    this.seek(hi > lo ? (tick - lo) / (hi - lo) : 0);
    this.host.onFrame?.(this.rigs.time(), this.rigs.duration());
  }

  pausePlayback(): void {
    if (this.playing || this.finished) {
      this.playing = false;
      this.finished = false;
      this.host.onPlaying?.(false);
    }
  }

  stepFrame(dir: number): void {
    const [lo, hi] = this.clipTickRange();
    const fc = this.clipFramesUnfiltered().length;
    const step = fc > 1 ? (this.scaledEnd() - lo) / (fc - 1) : Math.max(1, hi - lo);
    const idx = Math.round((this.snapTick(this.currentTick()) - lo) / step);
    this.pausePlayback();
    this.seekTick(Math.round(Math.max(lo, Math.min(hi, lo + (idx + (dir < 0 ? -1 : 1)) * step))));
  }

  seekClipEdge(end: boolean): void {
    const [lo, hi] = this.clipTickRange();
    this.pausePlayback();
    this.seekTick(end ? hi : lo);
  }

  enterEditMode(): void {
    if (!this.host.editText || this.editMode) return;
    this.editMode = true;
    this.playing = false;
    this.finished = false;
    this.host.onPlaying?.(false);
    this.buildBoneMap();
    if (this.boneBase.size) this.restoreBase();
    this.rigs.setTime(this.rigs.time());
    this.propClipRel.clear();
    this.captureBoneBase();
    this.applyBoneOverrides();
  }

  exitEditMode(): void {
    if (!this.editMode) return;
    this.editMode = false;
    this.restoreBase();
    this.rigs.setTime(this.rigs.time());
    if (this.clipHasBoneEdits()) {
      this.captureBoneBase();
      this.applyBoneOverrides();
      this.playing = true;
      this.finished = false;
      this.host.onPlaying?.(true);
    } else {
      this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    }
  }

  private previewActive(): boolean { return !this.editMode && this.clipHasBoneEdits(); }
  private clipHasBoneEdits(): boolean { return this.boneKeys.size > 0; }

  private captureBoneBase(): void {
    this.boneBase.clear();
    this.poleTargets.clear();
    for (const [name, bone] of this.bodyBones) {
      this.boneBase.set(name, { quat: bone.quaternion.clone(), pos: bone.position.clone() });
    }

    const root = this.rigs.bodyRig()?.root;
    if (!root) return;
    root.updateMatrixWorld(true);
    const rel = new THREE.Matrix4();
    for (const [prop, hand] of PROP_HAND) {
      if (this.propClipRel.has(prop)) continue;
      const pb = this.bodyBones.get(prop);
      const hb = this.bodyBones.get(hand);
      if (!pb || !hb) continue;
      rel.copy(hb.matrixWorld).invert().multiply(pb.matrixWorld);
      if (!this.clipAnimatesProp(prop)) rel.setPosition(0, 0, 0);
      this.propClipRel.set(prop, rel.clone());
    }
  }

  private restoreBase(): void {
    for (const [name, bone] of this.bodyBones) {
      const b = this.boneBase.get(name);
      if (b) { bone.quaternion.copy(b.quat); bone.position.copy(b.pos); }
    }
  }

  applyBoneOverrides(): void {
    const tick = this.playing ? this.currentTick() : this.snapTick(this.currentTick());
    for (const [name, bone] of this.bodyBones) {
      const base = this.boneBase.get(name);
      if (!base) continue;
      const d = this.sampleBoneDelta(name, tick);
      if (d) {
        bone.quaternion.copy(base.quat).multiply(d.rot);
        bone.position.copy(base.pos).add(d.pos);
      } else {
        bone.quaternion.copy(base.quat);
        bone.position.copy(base.pos);
      }
    }
    this.posePropFollow();
  }

  private clipAnimatesProp(prop: string): boolean {
    const tracks = this.rigs.clip?.clip.tracks;
    if (!tracks) return false;
    return tracks.some((t) => {
      const n = t.name.replace(/\.[^.]+$/, '');
      return n === prop || n.endsWith(`/${prop}`);
    });
  }

  followPoseOf(prop: string): Pose | null {
    const hand = PROP_HAND.find(([p]) => p === prop)?.[1];
    if (!hand) return null;
    const pb = this.bodyBones.get(prop);
    const hb = this.bodyBones.get(hand);
    const off = this.propClipRel.get(prop);
    if (!pb || !hb || !off || !pb.parent) return null;
    const target = new THREE.Matrix4().multiplyMatrices(hb.matrixWorld, off);
    const local = new THREE.Matrix4().copy(pb.parent.matrixWorld).invert().multiply(target);
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    local.decompose(p, q, s);
    return { quat: q, pos: p };
  }

  private posePropFollow(): void {
    const root = this.rigs.bodyRig()?.root;
    if (!root) return;
    root.updateMatrixWorld(true);
    const tick = this.playing ? this.currentTick() : this.snapTick(this.currentTick());
    for (const [prop] of PROP_HAND) {
      const pose = this.followPoseOf(prop);
      if (!pose) continue;
      const pb = this.bodyBones.get(prop)!;
      pb.quaternion.copy(pose.quat);
      pb.position.copy(pose.pos);
      const d = this.sampleBoneDelta(prop, tick);
      if (d) { pb.quaternion.multiply(d.rot); pb.position.add(d.pos); }
    }
    root.updateMatrixWorld(true);
  }

  private origTickRange(): [number, number] {
    if (!this.host.editText) return [0, 0];
    try { return clipTickSpan(this.host.editText, this.host.editSetName()); } catch { return [0, 0]; }
  }

  private scaledEnd(): number {
    const [lo, hi] = this.origTickRange();
    return Math.round(lo + (hi - lo) * this.lengthScale);
  }

  clipTickRange(): [number, number] {
    const [lo] = this.origTickRange();
    return [lo, this.clipEnd ?? this.scaledEnd()];
  }

  currentTick(): number {
    const [lo, hi] = this.clipTickRange();
    const se = this.scaledEnd();
    const dur = this.rigs.duration();
    if (this.holdTick != null) return Math.round(Math.max(lo, Math.min(this.holdTick, hi)));
    const af = dur > 1e-6 ? Math.max(0, Math.min(1, this.rigs.time() / dur)) : 0;
    return Math.round(Math.min(lo + af * (se - lo), hi));
  }

  playheadFrac(): number {
    const [lo, hi] = this.clipTickRange();
    if (hi <= lo) return 0;
    const t = Math.max(lo, Math.min(hi, this.snapTick(this.currentTick())));
    return Math.max(0, Math.min(1, (t - lo) / (hi - lo)));
  }

  private sampleList(keys: BoneKey[], tick: number): { rot: THREE.Quaternion; pos: THREE.Vector3 } {
    if (keys.length === 1 || tick <= keys[0].tick) return keys[0];
    const last = keys[keys.length - 1];
    if (tick >= last.tick) return last;
    for (let i = 0; i < keys.length - 1; i++) {
      const a = keys[i], b = keys[i + 1];
      if (a.tick <= tick && tick <= b.tick) {
        const f = b.tick > a.tick ? (tick - a.tick) / (b.tick - a.tick) : 0;
        return { rot: a.rot.clone().slerp(b.rot, f), pos: a.pos.clone().lerp(b.pos, f) };
      }
    }
    return last;
  }

  private sampleBoneDelta(name: string, tick: number): { rot: THREE.Quaternion; pos: THREE.Vector3 } | null {
    const pend = this.liveEdits.get(name);
    if (pend) return pend;
    const keys = this.boneKeys.get(name);
    return keys && keys.length ? this.sampleList(keys, tick) : null;
  }

  private keyIsIdentity(rot: THREE.Quaternion, pos: THREE.Vector3): boolean {
    return Math.abs(rot.w) > 0.9999995 && pos.lengthSq() < 1e-12;
  }

  private framesUnfilteredCached(): number[] {
    if (this.framesCache == null) this.framesCache = this.clipFramesUnfiltered();
    return this.framesCache;
  }

  snapTick(tick: number): number {
    const [lo, hi] = this.clipTickRange();
    const cands = this.framesUnfilteredCached().concat([lo, hi]);
    return cands.length
      ? cands.reduce((b, x) => (Math.abs(x - tick) < Math.abs(b - tick) ? x : b), cands[0])
      : Math.round(tick);
  }

  clipFrames(): number[] {
    if (!this.host.editText) return [];
    const [lo, hi] = this.clipTickRange();
    try {
      return clipFrameTicks(this.host.editText, this.host.editSetName())
        .map((f) => Math.round(lo + (f - lo) * this.lengthScale))
        .filter((t) => t <= hi);
    } catch { return []; }
  }

  private clipFramesUnfiltered(): number[] {
    if (!this.host.editText) return [];
    const [lo] = this.origTickRange();
    try {
      return clipFrameTicks(this.host.editText, this.host.editSetName())
        .map((f) => Math.round(lo + (f - lo) * this.lengthScale));
    } catch { return []; }
  }

  setKey(name: string, tick: number, rot: THREE.Quaternion, pos: THREE.Vector3, keepIdentity = false, auto = false): void {
    const at = this.snapTick(tick);
    const list = this.boneKeys.get(name) ?? [];
    const i = list.findIndex((x) => x.tick === at);
    const isAuto = auto ? (i >= 0 ? list[i].auto === true : true) : false;
    const k: BoneKey = { tick: at, rot: rot.clone(), pos: pos.clone(), auto: isAuto };
    if (i >= 0) list[i] = k;
    else { list.push(k); list.sort((a, b) => a.tick - b.tick); }
    if (!keepIdentity && list.length === 1 && this.keyIsIdentity(k.rot, k.pos)) this.boneKeys.delete(name);
    else this.boneKeys.set(name, list);
  }

  writeEdit(name: string, rot: THREE.Quaternion, pos: THREE.Vector3, auto = false): void {
    if (this.autoKey) {
      this.liveEdits.delete(name);
      this.setKey(name, this.currentTick(), rot, pos, false, auto);
    } else {
      this.liveEdits.set(name, { rot: rot.clone(), pos: pos.clone() });
    }
    this.host.onBoneEdit?.();
  }

  autoKeyOn(): boolean { return this.autoKey; }
  setAutoKey(on: boolean): void { this.autoKey = on; }

  keys(): ReadonlyMap<string, BoneKey[]> { return this.boneKeys; }
  bones(): ReadonlyMap<string, THREE.Object3D> { return this.bodyBones; }
  basePoseOf(name: string): Pose | undefined { return this.boneBase.get(name); }
  poleTargetsMap(): Map<string, THREE.Vector3> { return this.poleTargets; }
}
