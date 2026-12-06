import * as THREE from 'three';

const HIP_TRACK = 'Bip01.position';
const ROOT_BONE = 'Dummy01';
const QUAT_TRACK = /\.quaternion$/;

function retargetRestDelta(clip: THREE.AnimationClip, clipRest: Map<string, THREE.Quaternion>, bodyRest: Map<string, THREE.Quaternion>) {
  const delta = new THREE.Quaternion();
  const q = new THREE.Quaternion();
  const inv = new THREE.Quaternion();
  for (const track of clip.tracks) {
    if (!QUAT_TRACK.test(track.name)) continue;
    const bone = track.name.replace(QUAT_TRACK, '');
    const br = bodyRest.get(bone), cr = clipRest.get(bone);
    if (!br || !cr) continue;
    inv.copy(cr).invert();
    delta.copy(br).multiply(inv);
    if (Math.abs(delta.w) > 0.99999) continue;
    const v = track.values;
    for (let i = 0; i < v.length; i += 4) {
      q.set(v[i], v[i + 1], v[i + 2], v[i + 3]).premultiply(delta);
      v[i] = q.x; v[i + 1] = q.y; v[i + 2] = q.z; v[i + 3] = q.w;
    }
  }
}

export interface NormalisedClip { clip: THREE.AnimationClip; rootRotationX: number; best: boolean; propMeta?: PropMeta; }

export interface SkeletonBind {
  order: string[];
  parentName: Map<string, string>;
  bindLocal: Map<string, THREE.Quaternion>;
  bindWorld: Map<string, THREE.Quaternion>;
  bindPos?: Map<string, THREE.Vector3>;
  nodeParent?: Map<string, string>;
}

function bindWorldFromSkin(root: THREE.Object3D): Map<string, THREE.Quaternion> {
  const m = new Map<string, THREE.Quaternion>();
  const p = new THREE.Vector3(), s = new THREE.Vector3();
  root.traverse((o) => {
    const sm = o as THREE.SkinnedMesh;
    if (!sm.isSkinnedMesh || !sm.skeleton) return;
    sm.skeleton.bones.forEach((bone, i) => {
      if (!bone.name) return;
      const q = new THREE.Quaternion();
      sm.skeleton.boneInverses[i].clone().invert().decompose(p, q, s);
      m.set(bone.name, q);
    });
  });
  return m;
}

export function captureSkeletonBind(root: THREE.Object3D): SkeletonBind {
  root.updateMatrixWorld(true);
  const order: string[] = [];
  const parentName = new Map<string, string>();
  const bindLocal = new Map<string, THREE.Quaternion>();
  const bindWorld = new Map<string, THREE.Quaternion>();
  const bindPos = new Map<string, THREE.Vector3>();
  const nodeParent = new Map<string, string>();
  root.traverse((o) => { if (o.name) bindWorld.set(o.name, o.getWorldQuaternion(new THREE.Quaternion())); });
  root.traverse((o) => { if (o.name && o.parent?.name && !nodeParent.has(o.name)) nodeParent.set(o.name, o.parent.name); });
  for (const [name, q] of bindWorldFromSkin(root)) bindWorld.set(name, q);
  root.traverse((o) => {
    if (!(o as THREE.Bone).isBone || !o.name) return;
    order.push(o.name);
    if (o.parent?.name) parentName.set(o.name, o.parent.name);
    bindLocal.set(o.name, o.quaternion.clone());
    bindPos.set(o.name, o.position.clone());
  });
  return { order, parentName, bindLocal, bindWorld, bindPos, nodeParent };
}

const IDENTITY_Q = new THREE.Quaternion();
const GLB_PROP_FIX = new THREE.Matrix4().makeRotationX(Math.PI / 2);
const boneWorldMap = (root: THREE.Object3D) => {
  const m = new Map<string, THREE.Quaternion>();
  root.updateMatrixWorld(true);
  root.traverse((o) => { if (o.name && (o as THREE.Bone).isBone) m.set(o.name, o.getWorldQuaternion(new THREE.Quaternion())); });
  return m;
};

function retargetWorld(clip: THREE.AnimationClip, clipScene: THREE.Object3D, body: SkeletonBind): { clip: THREE.AnimationClip; mappedSet: Set<string>; times: number[] } {
  const clipBindWorld = bindWorldFromSkin(clipScene);
  const timeSet = new Set<number>();
  for (const t of clip.tracks) if (QUAT_TRACK.test(t.name)) for (const time of t.times) timeSet.add(time);
  const times = [...timeSet].sort((a, b) => a - b);
  if (!times.length) return { clip, mappedSet: new Set(), times: [] };

  const mixer = new THREE.AnimationMixer(clipScene);
  mixer.clipAction(clip).play();

  const mapped = body.order.filter((n) => clipBindWorld.has(n));
  const values = new Map<string, number[]>();
  for (const n of mapped) values.set(n, []);

  const world = new Map<string, THREE.Quaternion>();
  const delta = new THREE.Quaternion(), target = new THREE.Quaternion(), invBind = new THREE.Quaternion(), local = new THREE.Quaternion();

  for (const time of times) {
    mixer.setTime(time);
    const clipNow = boneWorldMap(clipScene);
    world.clear();
    for (const b of body.order) {
      const parent = body.parentName.get(b);
      const pw = (parent && (world.get(parent) || body.bindWorld.get(parent))) || IDENTITY_Q;
      const cBind = clipBindWorld.get(b), cNow = clipNow.get(b), bBind = body.bindWorld.get(b);
      if (cBind && cNow && bBind) {
        invBind.copy(cBind).invert();
        delta.copy(cNow).multiply(invBind);
        target.copy(delta).multiply(bBind);
        world.set(b, target.clone());
        local.copy(pw).invert().multiply(target);
        values.get(b)!.push(local.x, local.y, local.z, local.w);
      } else {
        world.set(b, pw.clone().multiply(body.bindLocal.get(b)!));
      }
    }
  }
  mixer.stopAllAction(); mixer.uncacheRoot(clipScene);
  const tracks = mapped.map((n) => new THREE.QuaternionKeyframeTrack(n + '.quaternion', times, values.get(n)!));
  return { clip: new THREE.AnimationClip(clip.name, clip.duration, tracks), mappedSet: new Set(mapped), times };
}

export interface PropMeta { rawClip: THREE.AnimationClip; clipScene: THREE.Object3D; body: SkeletonBind; mappedSet: Set<string>; times: number[]; }

export function retargetAttachments(meta: PropMeta, bodyRoot: THREE.Object3D, poseBodyAt: (t: number) => void): THREE.KeyframeTrack[] {
  const { rawClip, clipScene, body, mappedSet, times } = meta;
  const nodes = [...new Set(rawClip.tracks
    .map((t) => /^(.+)\.(?:quaternion|position)$/.exec(t.name)?.[1])
    .filter((n): n is string => !!n && !mappedSet.has(n) && body.bindWorld.has(n)))];
  const active = nodes.filter((n) => clipScene.getObjectByName(n) && bodyRoot.getObjectByName(n)?.parent);
  if (!active.length) return [];

  const clipMixer = new THREE.AnimationMixer(clipScene);
  clipMixer.clipAction(rawClip).play();

  const posVals = new Map(active.map((n) => [n, [] as number[]]));
  const quatVals = new Map(active.map((n) => [n, [] as number[]]));
  const rootInvBody = new THREE.Matrix4(), rootInvClip = new THREE.Matrix4();
  const clipRel = new THREE.Matrix4(), parentRel = new THREE.Matrix4(), localM = new THREE.Matrix4();
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  for (const time of times) {
    clipMixer.setTime(time); clipScene.updateMatrixWorld(true);
    poseBodyAt(time); bodyRoot.updateMatrixWorld(true);
    rootInvBody.copy(bodyRoot.matrixWorld).invert();
    rootInvClip.copy(clipScene.matrixWorld).invert();
    for (const n of active) {
      const parent = bodyRoot.getObjectByName(n)!.parent!;
      clipRel.copy(rootInvClip).multiply(clipScene.getObjectByName(n)!.matrixWorld).multiply(GLB_PROP_FIX);
      parentRel.copy(rootInvBody).multiply(parent.matrixWorld);
      localM.copy(parentRel).invert().multiply(clipRel);
      localM.decompose(p, q, s);
      posVals.get(n)!.push(p.x, p.y, p.z);
      quatVals.get(n)!.push(q.x, q.y, q.z, q.w);
    }
  }
  clipMixer.stopAllAction(); clipMixer.uncacheRoot(clipScene);
  const out: THREE.KeyframeTrack[] = [];
  for (const n of active) {
    out.push(new THREE.VectorKeyframeTrack(n + '.position', times, posVals.get(n)!));
    out.push(new THREE.QuaternionKeyframeTrack(n + '.quaternion', times, quatVals.get(n)!));
  }
  return out;
}

function clipUnitScale(clipScene: THREE.Object3D, body: SkeletonBind): number | null {
  const ratios: number[] = [];
  clipScene.traverse((o) => {
    const rest = body.bindPos?.get(o.name);
    if (!rest) return;
    const a = rest.length(), b = o.position.length();
    if (a > 1e-4 && b > 1e-4) ratios.push(a / b);
  });
  if (ratios.length < 4) return null;
  ratios.sort((x, y) => x - y);
  return ratios[ratios.length >> 1];
}

const FBX_TURN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
const FBX_TURN_INV = FBX_TURN.clone().invert();

function reframeFbxClip(clip: THREE.AnimationClip, clipScene: THREE.Object3D | undefined, unit: number, body?: SkeletonBind) {
  clip.tracks = clip.tracks.filter((t) => !t.name.endsWith('.scale'));
  const keyed = new Set(clip.tracks.map((t) => t.name.slice(0, t.name.lastIndexOf('.'))));
  const q = new THREE.Quaternion(), p = new THREE.Vector3();
  for (const t of clip.tracks) {
    const dot = t.name.lastIndexOf('.'), bone = t.name.slice(0, dot), prop = t.name.slice(dot + 1), v = t.values;
    const nodes = body?.nodeParent, parent = nodes?.get(bone) ?? body?.parentName.get(bone) ?? clipScene?.getObjectByName(bone)?.parent?.name;
    const under = bone !== ROOT_BONE && (!parent || (!!nodes && !nodes.has(parent)) || parent === ROOT_BONE || keyed.has(parent));
    if (prop === 'quaternion') {
      for (let i = 0; i < v.length; i += 4) {
        q.set(v[i], v[i + 1], v[i + 2], v[i + 3]).multiply(FBX_TURN);
        if (under) q.premultiply(FBX_TURN_INV);
        v[i] = q.x; v[i + 1] = q.y; v[i + 2] = q.z; v[i + 3] = q.w;
      }
    } else if (prop === 'position') {
      const turn = under && !bone.startsWith('Translation_Data');
      for (let i = 0; i < v.length; i += 3) {
        p.set(v[i], v[i + 1], v[i + 2]).multiplyScalar(unit);
        if (turn) p.applyQuaternion(FBX_TURN_INV);
        v[i] = p.x; v[i + 1] = p.y; v[i + 2] = p.z;
      }
    }
  }
}

function restoreDedupedBoneNames(clip: THREE.AnimationClip, clipScene: THREE.Object3D) {
  const renames = new Map<string, string>();
  clipScene.traverse((o) => {
    const m = /^(.+)_\d+$/.exec(o.name);
    if (!m || !(o as THREE.Bone).isBone) return;
    const holder = clipScene.getObjectByName(m[1]);
    if (holder && !(holder as THREE.Bone).isBone) renames.set(o.name, m[1]);
  });
  for (const [from, to] of renames) {
    const holder = clipScene.getObjectByName(to)!;
    holder.name = to + '_Armature';
    clipScene.getObjectByName(from)!.name = to;
  }
  if (renames.size) for (const t of clip.tracks) { const dot = t.name.lastIndexOf('.'), to = renames.get(t.name.slice(0, dot)); if (to) t.name = to + t.name.slice(dot); }
}

export function normaliseClip(
  clip: THREE.AnimationClip,
  format: string,
  ctx: { clipRest?: Map<string, THREE.Quaternion>; bodyRest?: Map<string, THREE.Quaternion>; clipScene?: THREE.Object3D; bodySkel?: SkeletonBind } = {},
): NormalisedClip {
  const fmt = String(format).toLowerCase();
  if ((fmt === 'glb' || fmt === 'gltf') && ctx.clipScene?.getObjectByName(ROOT_BONE)) {
    const c = clip.clone();
    restoreDedupedBoneNames(c, ctx.clipScene);
    reframeFbxClip(c, ctx.clipScene, 0.01, ctx.bodySkel);
    return { clip: c, rootRotationX: 0, best: false };
  }
  if (fmt === 'glb' || fmt === 'gltf') {
    if (ctx.clipScene && ctx.bodySkel) {
      const rw = retargetWorld(clip, ctx.clipScene, ctx.bodySkel);
      const propMeta: PropMeta = { rawClip: clip, clipScene: ctx.clipScene, body: ctx.bodySkel, mappedSet: rw.mappedSet, times: rw.times };
      return { clip: rw.clip, rootRotationX: 0, best: false, propMeta };
    }
    const c = clip.clone();
    c.tracks = c.tracks.filter((t) => QUAT_TRACK.test(t.name));
    if (ctx.clipRest && ctx.bodyRest) {
      retargetRestDelta(c, ctx.clipRest, ctx.bodyRest);
      return { clip: c, rootRotationX: 0, best: false };
    }
    return { clip: c, rootRotationX: -Math.PI / 2, best: false };
  }
  if (fmt === 'fbx') {
    const c = clip.clone();
    const hasRoot = ctx.clipScene ? !!ctx.clipScene.getObjectByName(ROOT_BONE) : c.tracks.some((t) => t.name.startsWith(ROOT_BONE + '.'));
    if (!hasRoot) {
      c.tracks = c.tracks.filter((t) => t.name !== HIP_TRACK);
      return { clip: c, rootRotationX: -Math.PI / 2, best: false };
    }
    reframeFbxClip(c, ctx.clipScene, (ctx.clipScene && ctx.bodySkel ? clipUnitScale(ctx.clipScene, ctx.bodySkel) : null) ?? 0.01, ctx.bodySkel);
    return { clip: c, rootRotationX: 0, best: false };
  }
  return { clip, rootRotationX: 0, best: true };
}

export function boneRestMap(root: THREE.Object3D): Map<string, THREE.Quaternion> {
  const m = new Map<string, THREE.Quaternion>();
  root.traverse((o) => { if ((o as THREE.Bone).isBone) m.set(o.name, o.quaternion.clone()); });
  return m;
}

export function normalizeClothingRig(root: THREE.Object3D) {
  root.traverse((o) => { if (o.name) o.name = o.name.replace(/^(Dummy01|Bip01)(?:\.\d+|\d{2,})$/, '$1'); });
}
