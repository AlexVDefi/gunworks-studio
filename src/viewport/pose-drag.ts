import { THREE } from '../render/three-core';
import {
  aimTip, aimHandlePos, computePoleDir, cursorOnPlane, solveIk, spineChainOf,
  L_ARM, L_LEG, R_ARM, R_LEG,
  type Bones, type Handle,
} from './pose-ik';

interface Pin {
  chain: string[];
  target: THREE.Vector3;
  pole: THREE.Vector3;
  l1: number;
  l2: number;
  endQuat: THREE.Quaternion;
}

export interface Drag {
  mode: Handle['role'];
  grab: string;
  affected: string[];
  chain?: string[];
  l1: number;
  l2: number;
  handTarget?: THREE.Vector3;
  endQuat?: THREE.Quaternion;
  planePt?: THREE.Vector3;
  offset?: THREE.Vector3;
  pins?: Pin[];
  ikAxis0?: THREE.Vector3;
  axisLock?: THREE.Vector3;
  twistDir?: number;
  lastX?: number;
  lastY?: number;
  downX: number;
  downY: number;
  moved: boolean;
}

function pinChainsOf(bones: Bones, handle: Handle): string[][] {
  const has = (c: string[]) => c.every((n) => bones.has(n));
  if (handle.role === 'move') return [R_LEG, L_LEG, R_ARM, L_ARM].filter(has);
  if (handle.bone === 'Bip01_Spine') return [R_ARM, L_ARM, R_LEG, L_LEG].filter(has);
  if (handle.bone === 'Bip01_Spine1') return [R_ARM, L_ARM].filter(has);
  return [];
}

function buildPins(bones: Bones, chains: string[][]): Pin[] {
  return chains.filter((c) => c.every((n) => bones.has(n))).map((chain) => {
    const [up, mid, end] = chain.map((n) => bones.get(n)!);
    const R = up.getWorldPosition(new THREE.Vector3());
    const M = mid.getWorldPosition(new THREE.Vector3());
    const E = end.getWorldPosition(new THREE.Vector3());
    return {
      chain,
      target: E,
      pole: computePoleDir(bones, chain, R, E, M),
      l1: R.distanceTo(M),
      l2: M.distanceTo(E),
      endQuat: end.getWorldQuaternion(new THREE.Quaternion()),
    };
  });
}

function applyPin(bones: Bones, p: Pin): void {
  solveIk(bones, p.chain, p.target, p.pole, p.l1, p.l2);
  const end = bones.get(p.chain[2]);
  if (end?.parent) {
    end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(p.endQuat));
    end.updateMatrixWorld(true);
  }
}

function affectedForHandle(bones: Bones, handle: Handle): string[] {
  if (handle.role === 'free') return [handle.bone];
  if ((handle.role === 'ik' || handle.role === 'pole') && handle.chain) return [...handle.chain];
  const pinned = pinChainsOf(bones, handle).flat();
  const driven = handle.role === 'move'
    ? ['Bip01_Pelvis', ...pinned]
    : [...spineChainOf(bones, handle.bone), ...pinned];
  return [...new Set(driven)].filter((n) => bones.has(n));
}

export function startDrag(
  bones: Bones,
  raycaster: THREE.Raycaster,
  camera: THREE.Camera,
  poleTargets: Map<string, THREE.Vector3>,
  handle: Handle,
  at: { clientX: number; clientY: number },
): Drag | null {
  const bone = bones.get(handle.bone);
  const chain = handle.chain;
  const base = {
    grab: handle.bone,
    downX: at.clientX,
    downY: at.clientY,
    moved: false,
    twistDir: computeTwistDir(camera, bones.get(handle.bone)),
  };

  if ((handle.role === 'ik' || handle.role === 'pole') && chain && chain.every((n) => bones.has(n))) {
    const [up, mid, end] = chain.map((n) => bones.get(n)!);
    const R = up.getWorldPosition(new THREE.Vector3());
    const M = mid.getWorldPosition(new THREE.Vector3());
    const E = end.getWorldPosition(new THREE.Vector3());
    const P0 = handle.role === 'pole' ? M : E;
    const C0 = cursorOnPlane(raycaster, camera, P0);
    const drag: Drag = {
      ...base,
      mode: handle.role,
      affected: [...chain],
      chain,
      l1: R.distanceTo(M),
      l2: M.distanceTo(E),
      handTarget: handle.role === 'pole' ? E.clone() : undefined,
      endQuat: handle.role === 'pole' ? end.getWorldQuaternion(new THREE.Quaternion()) : undefined,
      planePt: P0.clone(),
      offset: C0 ? P0.clone().sub(C0) : new THREE.Vector3(),
    };
    if (handle.role === 'ik') {
      poleTargets.set(chain[2], computePoleDir(bones, chain, R, E, M));
      drag.ikAxis0 = E.clone().sub(R).normalize();
    }
    drag.twistDir = computeTwistDir(camera, bones.get(handle.bone));
    return drag;
  }

  if (!bone) return null;

  if (handle.role === 'move' || handle.role === 'free') {
    const P0 = bone.getWorldPosition(new THREE.Vector3());
    const C0 = cursorOnPlane(raycaster, camera, P0);
    return {
      ...base,
      mode: handle.role,
      affected: handle.role === 'free' ? [handle.bone] : affectedForHandle(bones, handle),
      l1: 0,
      l2: 0,
      planePt: P0.clone(),
      offset: C0 ? P0.clone().sub(C0) : new THREE.Vector3(),
      pins: handle.role === 'move' ? buildPins(bones, pinChainsOf(bones, handle)) : undefined,
    };
  }

  const P0 = aimHandlePos(bone);
  const C0 = cursorOnPlane(raycaster, camera, P0);
  const pins = buildPins(bones, pinChainsOf(bones, handle));
  return {
    ...base,
    mode: 'aim',
    chain: spineChainOf(bones, handle.bone),
    affected: affectedForHandle(bones, handle),
    l1: 0,
    l2: 0,
    planePt: P0.clone(),
    offset: C0 ? P0.clone().sub(C0) : new THREE.Vector3(),
    pins: pins.length ? pins : undefined,
    lastX: at.clientX,
    lastY: at.clientY,
  };
}

function updateAim(bones: Bones, camera: THREE.Camera, d: Drag, at: { clientX: number; clientY: number }): void {
  const bone = bones.get(d.grab);
  const chain = (d.chain ?? [d.grab]).map((n) => bones.get(n)).filter(Boolean) as THREE.Bone[];
  const dx = at.clientX - (d.lastX ?? at.clientX);
  const dy = at.clientY - (d.lastY ?? at.clientY);
  d.lastX = at.clientX;
  d.lastY = at.clientY;
  if (!bone || !chain.length || (!dx && !dy)) return;

  const J = bone.getWorldPosition(new THREE.Vector3());
  const tip = aimTip(bone).sub(J);
  const camRight = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const camUp = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const wantMove = camRight.multiplyScalar(dx).add(camUp.multiplyScalar(-dy));
  const axis = new THREE.Vector3().crossVectors(tip, wantMove);
  if (tip.lengthSq() < 1e-9 || axis.lengthSq() < 1e-12) return;
  axis.normalize();

  const q = new THREE.Quaternion().setFromAxisAngle(axis, Math.hypot(dx, dy) * 0.006 / chain.length);
  for (const b of chain) {
    const pWorld = b.parent ? b.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
    b.quaternion.copy(pWorld.invert().multiply(q).multiply(b.getWorldQuaternion(new THREE.Quaternion())));
    b.updateMatrixWorld(true);
  }
  for (const p of d.pins ?? []) applyPin(bones, p);
}

export function updateDrag(
  bones: Bones,
  raycaster: THREE.Raycaster,
  camera: THREE.Camera,
  poleTargets: Map<string, THREE.Vector3>,
  d: Drag,
  at: { clientX: number; clientY: number },
): void {
  if (Math.hypot(at.clientX - d.downX, at.clientY - d.downY) > 2) d.moved = true;

  if (d.mode === 'aim') { updateAim(bones, camera, d, at); return; }

  const C = cursorOnPlane(raycaster, camera, d.planePt!);
  if (!C) return;
  const target = C.add(d.offset!);

  if (d.axisLock && d.planePt) {
    const t = d.axisLock.dot(target.clone().sub(d.planePt));
    target.copy(d.planePt).addScaledVector(d.axisLock, t);
  }

  if (d.mode === 'move' || d.mode === 'free') {
    const bone = bones.get(d.grab);
    if (!bone?.parent) return;
    bone.position.copy(bone.parent.worldToLocal(target.clone()));
    bone.updateMatrixWorld(true);
    for (const p of d.pins ?? []) applyPin(bones, p);
    return;
  }

  if (d.mode === 'ik') {
    const pole0 = poleTargets.get(d.chain![2]) ?? new THREE.Vector3(0, 0, 1);
    const R = bones.get(d.chain![0])!.getWorldPosition(new THREE.Vector3());
    const axis1 = target.clone().sub(R);
    const pole = pole0.clone();
    if (d.ikAxis0 && axis1.lengthSq() > 1e-9) {
      pole.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(d.ikAxis0, axis1.normalize()));
    }
    solveIk(bones, d.chain!, target, pole, d.l1, d.l2);
    return;
  }

  const R = bones.get(d.chain![0])!.getWorldPosition(new THREE.Vector3());
  const poleDir = computePoleDir(bones, d.chain!, R, d.handTarget!, target);
  poleTargets.set(d.chain![2], poleDir);
  solveIk(bones, d.chain!, d.handTarget!, poleDir, d.l1, d.l2);
  const end = bones.get(d.chain![2]);
  if (end?.parent && d.endQuat) {
    end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(d.endQuat));
    end.updateMatrixWorld(true);
  }
}

export type TwistAxis = 'view' | 'x' | 'y' | 'z';

export function computeTwistDir(camera: THREE.Camera, bone: THREE.Bone | undefined): number {
  if (!bone) return 1;
  bone.updateWorldMatrix(true, false);
  const pivot = bone.getWorldPosition(new THREE.Vector3());
  const axis = pivot.clone().sub(camera.getWorldPosition(new THREE.Vector3())).normalize();
  const child = bone.children.find((c) => (c as THREE.Bone).isBone) as THREE.Bone | undefined;
  const r = (child ? child.getWorldPosition(new THREE.Vector3()) : bone.localToWorld(new THREE.Vector3(0, 1, 0))).sub(pivot);
  const camUp = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  return new THREE.Vector3().crossVectors(axis, r).dot(camUp) >= 0 ? 1 : -1;
}

export function applyTwist(camera: THREE.Camera, bone: THREE.Bone | undefined, angle: number, axis: TwistAxis): void {
  if (!bone || !angle) return;
  bone.updateWorldMatrix(true, false);
  if (axis === 'view') {
    const a = bone.getWorldPosition(new THREE.Vector3()).sub(camera.getWorldPosition(new THREE.Vector3())).normalize();
    if (a.lengthSq() < 1e-9) return;
    const q = new THREE.Quaternion().setFromAxisAngle(a, angle);
    const pWorld = bone.parent ? bone.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
    const bWorld = bone.getWorldQuaternion(new THREE.Quaternion());
    bone.quaternion.copy(pWorld.invert().multiply(q).multiply(bWorld));
  } else {
    const a = axis === 'x' ? new THREE.Vector3(1, 0, 0) : axis === 'y' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
    bone.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(a, angle));
  }
  bone.updateMatrixWorld(true);
}

export interface BoneDelta {
  bone: string;
  rot: THREE.Quaternion;
  pos: THREE.Vector3;
  derived: boolean;
}

export function dragDeltas(bones: Bones, d: Drag, base: Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>): BoneDelta[] {
  const pinned = new Set(d.pins?.flatMap((p) => p.chain) ?? []);
  const out: BoneDelta[] = [];
  for (const name of d.affected) {
    const bone = bones.get(name);
    const b = base.get(name);
    if (!bone || !b) continue;
    out.push({
      bone: name,
      rot: b.quat.clone().invert().multiply(bone.quaternion),
      pos: bone.position.clone().sub(b.pos),
      derived: pinned.has(name),
    });
  }
  return out;
}
