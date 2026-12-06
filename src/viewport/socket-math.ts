import { THREE, partMatrix } from '../render/three-core';
import type { Socket } from './weapon-engine';

const DEG = 180 / Math.PI;
const HAND_FLIP = new THREE.Matrix4().makeScale(1, 1, -1);

const round = (n: number, places = 4): number => {
  const f = 10 ** places;
  const r = Math.round(n * f) / f;
  return Object.is(r, -0) ? 0 : r;
};

export function socketFromMatrix(mThree: THREE.Matrix4): Socket {
  const pz = HAND_FLIP.clone().multiply(mThree).multiply(HAND_FLIP);

  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  pz.decompose(pos, quat, scl);

  const euler = new THREE.Euler().setFromQuaternion(quat, 'XYZ');
  const uniform = (scl.x + scl.y + scl.z) / 3;

  return {
    offset: [round(pos.x), round(pos.y), round(pos.z)],
    rotate: [round(euler.x * DEG, 3), round(euler.y * DEG, 3), round(euler.z * DEG, 3)],
    ...(Math.abs(uniform - 1) > 1e-4 ? { scale: round(uniform) } : {}),
  };
}

export const matrixFromSocket = (s: Socket): THREE.Matrix4 => partMatrix(s, null);

export function socketAtSurface(
  hitLocal: [number, number, number],
  normalLocal: [number, number, number],
  barrelAxisLocal: [number, number, number],
  upLocal: [number, number, number],
  centred = false,
): Socket {
  const barrel = new THREE.Vector3(...barrelAxisLocal).normalize();
  const across = (v: THREE.Vector3) => v.sub(barrel.clone().multiplyScalar(v.dot(barrel)));
  const up = across(new THREE.Vector3(...upLocal));
  const out = across(new THREE.Vector3(...normalLocal));

  const m = new THREE.Matrix4();
  const at = new THREE.Vector3(...hitLocal);
  if (up.lengthSq() > 1e-8 && out.lengthSq() > 1e-8) {
    up.normalize(); out.normalize();
    const width = new THREE.Vector3().crossVectors(barrel, up);
    if (centred && Math.abs(out.dot(width)) > 0.7) {
      at.sub(width.clone().multiplyScalar(at.dot(width)));
    } else {
      const roll = Math.atan2(barrel.dot(new THREE.Vector3().crossVectors(up, out)), up.dot(out));
      m.makeRotationAxis(barrel, roll);
    }
  }
  m.setPosition(at);
  return socketFromMatrix(m);
}

export function gunUpOf(size: { x: number; y: number; z: number }): [number, number, number] {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...displayRotationFor(size), 'XYZ')).invert();
  const v = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
  return [round(v.x), round(v.y), round(v.z)];
}

export function barrelAxisOf(size: { x: number; y: number; z: number }): [number, number, number] {
  if (size.x >= size.y && size.x >= size.z) return [1, 0, 0];
  if (size.y >= size.x && size.y >= size.z) return [0, 1, 0];
  return [0, 0, 1];
}

export function displayRotationFor(size: { x: number; y: number; z: number }): [number, number, number] {
  const order = (['x', 'y', 'z'] as const)
    .map((k) => [k, size[k]] as const)
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => k);

  const rows = order.map((k) => (k === 'x' ? [1, 0, 0] : k === 'y' ? [0, 1, 0] : [0, 0, 1]));
  const m = new THREE.Matrix4().set(
    rows[0][0], rows[0][1], rows[0][2], 0,
    rows[1][0], rows[1][1], rows[1][2], 0,
    rows[2][0], rows[2][1], rows[2][2], 0,
    0, 0, 0, 1,
  );
  if (m.determinant() < 0) {
    m.elements[2] *= -1; m.elements[6] *= -1; m.elements[10] *= -1;
  }

  m.premultiply(new THREE.Matrix4().makeRotationX(Math.PI));

  const e = new THREE.Euler().setFromRotationMatrix(m, 'XYZ');
  return [e.x, e.y, e.z];
}

export interface SocketCheck { id: string; ok: boolean; label: string }

export function checkSocket(s: Socket, insideMesh: boolean): SocketCheck[] {
  const scale = s.scale ?? 1;
  return [
    { id: 'placed', ok: insideMesh, label: 'Sits on the gun' },
    {
      id: 'scale',
      ok: Math.abs(scale) > 1e-4,
      label: scale === 0 ? 'Scale is zero, so the part would be invisible' : 'Part is its normal size',
    },
    {
      id: 'finite',
      ok: s.offset.every(Number.isFinite) && s.rotate.every(Number.isFinite),
      label: 'Position and angles are real numbers',
    },
    {
      id: 'sane',
      ok: s.offset.every((n) => Math.abs(n) < 10),
      label: 'Close enough to the gun to be seen',
    },
  ];
}
