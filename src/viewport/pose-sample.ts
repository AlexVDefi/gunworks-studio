import { spanAt, type Keyframes } from '@core/anim/pose-edit';
import { THREE } from '../render/three-core';
import type { StoredEdit } from './pose-controller';

const DEG_TO_RAD = Math.PI / 180;
const quatOf = (e: readonly number[], out: THREE.Quaternion): THREE.Quaternion =>
  out.setFromEuler(new THREE.Euler(e[0] * DEG_TO_RAD, e[1] * DEG_TO_RAD, e[2] * DEG_TO_RAD, 'XYZ'));

const EPS = 1e-6;

const isRest = (q: THREE.Quaternion, p: THREE.Vector3): boolean =>
  Math.abs(q.w) > 1 - 1e-7 && p.lengthSq() < EPS * EPS;

export function sampleEdits(keyframes: Keyframes, tick: number): StoredEdit[] {
  const out: StoredEdit[] = [];
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), pos = new THREE.Vector3();
  for (const bone of Object.keys(keyframes)) {
    const keys = keyframes[bone];
    if (!keys?.length) continue;
    const span = spanAt(keys, tick);
    if (!span) continue;
    quatOf(span.a.rot, qa);
    if (span.f > 0) {
      quatOf(span.b.rot, qb);
      qa.slerp(qb, span.f);
      pos.set(span.a.pos[0], span.a.pos[1], span.a.pos[2])
        .lerp(new THREE.Vector3(span.b.pos[0], span.b.pos[1], span.b.pos[2]), span.f);
    } else {
      pos.set(span.a.pos[0], span.a.pos[1], span.a.pos[2]);
    }
    if (isRest(qa, pos)) continue;
    const e = new THREE.Euler().setFromQuaternion(qa, 'XYZ');
    out.push({ bone, rot: [e.x, e.y, e.z], pos: [pos.x, pos.y, pos.z] });
  }
  return out;
}
