import { THREE } from '../render/three-core';

export type Bones = Map<string, THREE.Bone>;

export type HandleRole = 'ik' | 'pole' | 'aim' | 'move' | 'free';

export interface Handle {
  bone: string;
  label: string;
  role: HandleRole;
  chain?: string[];
}

export const R_ARM = ['Bip01_R_UpperArm', 'Bip01_R_Forearm', 'Bip01_R_Hand'];
export const L_ARM = ['Bip01_L_UpperArm', 'Bip01_L_Forearm', 'Bip01_L_Hand'];
export const R_LEG = ['Bip01_R_Thigh', 'Bip01_R_Calf', 'Bip01_R_Foot'];
export const L_LEG = ['Bip01_L_Thigh', 'Bip01_L_Calf', 'Bip01_L_Foot'];

export const SPINE_COLUMN = ['Bip01_Spine', 'Bip01_Spine1', 'Bip01_Neck', 'Bip01_Head'];

export const POSE_HANDLES: Handle[] = [
  { bone: 'Bip01_R_Hand', label: 'R hand', role: 'ik', chain: R_ARM },
  { bone: 'Bip01_R_Forearm', label: 'R elbow', role: 'pole', chain: R_ARM },
  { bone: 'Bip01_L_Hand', label: 'L hand', role: 'ik', chain: L_ARM },
  { bone: 'Bip01_L_Forearm', label: 'L elbow', role: 'pole', chain: L_ARM },
  { bone: 'Bip01_R_Foot', label: 'R foot', role: 'ik', chain: R_LEG },
  { bone: 'Bip01_R_Calf', label: 'R knee', role: 'pole', chain: R_LEG },
  { bone: 'Bip01_L_Foot', label: 'L foot', role: 'ik', chain: L_LEG },
  { bone: 'Bip01_L_Calf', label: 'L knee', role: 'pole', chain: L_LEG },
  { bone: 'Bip01_Head', label: 'head', role: 'aim' },
  { bone: 'Bip01_Spine1', label: 'chest', role: 'aim' },
  { bone: 'Bip01_Spine', label: 'spine', role: 'aim' },
  { bone: 'Bip01_Pelvis', label: 'hips', role: 'move' },
  { bone: 'Bip01_Prop1', label: 'gun hand', role: 'free' },
  { bone: 'Bip01_Prop2', label: 'off hand', role: 'free' },
];

export const PROP_HAND: [string, string][] = [
  ['Bip01_Prop1', 'Bip01_R_Hand'],
  ['Bip01_Prop2', 'Bip01_L_Hand'],
];

export const isPropBone = (name: string): boolean => PROP_HAND.some(([p]) => p === name);

export const FINGER_HANDLES: Handle[] = [
  { bone: 'Bip01_R_Finger0', label: 'R thumb', role: 'aim' },
  { bone: 'Bip01_R_Finger1', label: 'R fingers', role: 'aim' },
  { bone: 'Bip01_L_Finger0', label: 'L thumb', role: 'aim' },
  { bone: 'Bip01_L_Finger1', label: 'L fingers', role: 'aim' },
];

export const firstBoneChild = (bone: THREE.Object3D): THREE.Bone | null =>
  (bone.children.find((c) => (c as THREE.Bone).isBone) as THREE.Bone) ?? null;

export function aimTip(bone: THREE.Bone): THREE.Vector3 {
  bone.updateWorldMatrix(true, false);
  const J = bone.getWorldPosition(new THREE.Vector3());
  const child = firstBoneChild(bone);
  const raw = child ? child.getWorldPosition(new THREE.Vector3()).sub(J)
    : bone.parent ? J.clone().sub(bone.parent.getWorldPosition(new THREE.Vector3())) : new THREE.Vector3(0, 1, 0);
  if (raw.lengthSq() < 1e-9) raw.set(0, 1, 0);
  const len = Math.max(raw.length(), 0.2);
  return J.add(raw.normalize().multiplyScalar(len));
}

export function aimHandlePos(bone: THREE.Bone): THREE.Vector3 {
  bone.updateWorldMatrix(true, false);
  const J = bone.getWorldPosition(new THREE.Vector3());
  const child = firstBoneChild(bone);
  return child ? J.add(child.getWorldPosition(new THREE.Vector3())).multiplyScalar(0.5) : J;
}

export function aimBoneChildAt(bone: THREE.Bone, target: THREE.Vector3): void {
  bone.updateWorldMatrix(true, false);
  const J = bone.getWorldPosition(new THREE.Vector3());
  const child = firstBoneChild(bone);
  const tip = child ? child.getWorldPosition(new THREE.Vector3())
    : J.clone().add(bone.parent ? J.clone().sub(bone.parent.getWorldPosition(new THREE.Vector3())).normalize().multiplyScalar(0.12) : new THREE.Vector3(0, 0.12, 0));
  const aim0 = tip.sub(J).normalize(), aim1 = target.clone().sub(J).normalize();
  if (aim0.lengthSq() < 1e-9 || aim1.lengthSq() < 1e-9) return;
  const wDelta = new THREE.Quaternion().setFromUnitVectors(aim0, aim1);
  const pWorld = bone.parent ? bone.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
  const bWorld = bone.getWorldQuaternion(new THREE.Quaternion());
  bone.quaternion.copy(pWorld.invert().multiply(wDelta.multiply(bWorld)));
  bone.updateMatrixWorld(true);
}

export function characterForward(bones: Bones): THREE.Vector3 {
  const f = new THREE.Vector3();
  for (const [foot, toe] of [['Bip01_L_Foot', 'Bip01_L_Toe0'], ['Bip01_R_Foot', 'Bip01_R_Toe0']]) {
    const fb = bones.get(foot), tb = bones.get(toe);
    if (fb && tb) f.add(tb.getWorldPosition(new THREE.Vector3()).sub(fb.getWorldPosition(new THREE.Vector3())));
  }
  f.y = 0;
  return f.lengthSq() < 1e-9 ? new THREE.Vector3(0, 0, 1) : f.normalize();
}

export function computePoleDir(bones: Bones, chain: string[], hip: THREE.Vector3, foot: THREE.Vector3, mid: THREE.Vector3): THREE.Vector3 {
  const axis = foot.clone().sub(hip);
  if (axis.lengthSq() < 1e-9) axis.set(0, -1, 0);
  axis.normalize();
  let d = mid.clone().sub(hip);
  d.addScaledVector(axis, -d.dot(axis));
  if (d.lengthSq() < 1e-4) {
    d = characterForward(bones).multiplyScalar(chain[0].includes('Thigh') ? 1 : -1);
    d.addScaledVector(axis, -d.dot(axis));
  }
  return d.lengthSq() < 1e-9 ? new THREE.Vector3(0, 0, 1) : d.normalize();
}

export function solveIk(bones: Bones, chain: string[], T: THREE.Vector3, poleDir: THREE.Vector3, l1: number, l2: number): void {
  const up = bones.get(chain[0]), mid = bones.get(chain[1]);
  if (!up || !mid) return;
  const R = up.getWorldPosition(new THREE.Vector3());
  const reach = (l1 + l2) * 0.999, near = Math.abs(l1 - l2) + 1e-3;
  let target = T.clone();
  let toT = target.clone().sub(R);
  let dist = toT.length();
  const axis = dist > 1e-6 ? toT.clone().normalize() : new THREE.Vector3(0, -1, 0);
  if (dist > reach) { target = R.clone().addScaledVector(axis, reach); dist = reach; }
  else if (dist < near) { target = R.clone().addScaledVector(axis, near); dist = near; }

  let pole = poleDir.clone();
  pole.addScaledVector(axis, -pole.dot(axis));
  if (pole.lengthSq() < 1e-7) {
    pole = characterForward(bones).multiplyScalar(chain[0].includes('Thigh') ? 1 : -1);
    pole.addScaledVector(axis, -pole.dot(axis));
    if (pole.lengthSq() < 1e-7) pole.crossVectors(axis, new THREE.Vector3(0, 1, 0));
  }
  pole.normalize();

  const a = Math.acos(Math.min(1, Math.max(-1, (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist))));
  const Mnew = R.clone().addScaledVector(axis, Math.cos(a) * l1).addScaledVector(pole, Math.sin(a) * l1);
  aimBoneChildAt(up, Mnew);
  aimBoneChildAt(mid, target);
}

export function cursorOnPlane(raycaster: THREE.Raycaster, camera: THREE.Camera, through: THREE.Vector3): THREE.Vector3 | null {
  const n = camera.getWorldDirection(new THREE.Vector3());
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, through);
  const hit = new THREE.Vector3();
  return raycaster.ray.intersectPlane(plane, hit) ? hit : null;
}

export function spineChainOf(bones: Bones, bone: string): string[] {
  const k = SPINE_COLUMN.indexOf(bone);
  return k >= 0 ? SPINE_COLUMN.slice(k).filter((n) => bones.has(n)) : [bone];
}
