import { describe, expect, it } from 'vitest';
import { THREE } from '../src/render/three-core';
import { sampleEdits } from '../src/viewport/pose-sample';
import { sampleBoneKeys } from '../core/anim/bake';
import { eulerToQuat } from '../core/anim/xedit';
import type { Keyframes } from '../core/anim/pose-edit';

const BONE = 'Bip01_Spine';
const ZERO: [number, number, number] = [0, 0, 0];

const keyOf = (rot: [number, number, number]): Keyframes => ({ [BONE]: [{ tick: 0, rot, pos: ZERO }] });

function bakedQuat(keys: Keyframes): THREE.Quaternion {
  const s = sampleBoneKeys(keys[BONE], 0);
  const q = eulerToQuat(s.rot[0], s.rot[1], s.rot[2], 'XYZ');
  return new THREE.Quaternion(q[1], q[2], q[3], q[0]);
}

function previewQuat(keys: Keyframes): THREE.Quaternion {
  const [edit] = sampleEdits(keys, 0);
  if (!edit) return new THREE.Quaternion();
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(edit.rot[0], edit.rot[1], edit.rot[2], 'XYZ'));
}

const degreesApart = (a: THREE.Quaternion, b: THREE.Quaternion): number =>
  (2 * Math.acos(Math.min(1, Math.abs(a.dot(b))))) * 180 / Math.PI;

describe('a stored key means one rotation', () => {
  it.each([5, 25, 90])('%s on X: the preview shows what the bake will write', (deg) => {
    const keys = keyOf([deg, 0, 0]);
    const apart = degreesApart(bakedQuat(keys), previewQuat(keys));
    expect(apart, `the viewport and the exported clip are ${apart.toFixed(1)} degrees apart`).toBeLessThan(0.01);
  });

  it('reads a key of 90 as a quarter turn, not 90 radians', () => {
    const q = bakedQuat(keyOf([90, 0, 0]));
    expect(degreesApart(q, new THREE.Quaternion())).toBeCloseTo(90, 3);
    expect(degreesApart(previewQuat(keyOf([90, 0, 0])), new THREE.Quaternion())).toBeCloseTo(90, 3);
  });
});
