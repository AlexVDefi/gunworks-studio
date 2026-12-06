import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { RigSet } from '../src/render/rigset';

const DEG = 180 / Math.PI;
const TURN = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, 0));
const REST = new THREE.Quaternion();

const angleTo = (q: THREE.Quaternion, target: THREE.Quaternion): number =>
  2 * Math.acos(Math.min(1, Math.abs(q.dot(target)))) * DEG;

function clipWith(kind: 'moving' | 'constant'): THREE.AnimationClip {
  const end = kind === 'moving' ? TURN : REST;
  return new THREE.AnimationClip('c', 1, [
    new THREE.QuaternionKeyframeTrack('Bip01_Prop1.quaternion', [0, 1], [
      REST.x, REST.y, REST.z, REST.w,
      end.x, end.y, end.z, end.w,
    ]),
  ]);
}

function rig(kind: 'moving' | 'constant') {
  const root = new THREE.Object3D();
  root.name = 'root';
  const bone = new THREE.Object3D();
  bone.name = 'Bip01_Prop1';
  root.add(bone);

  const set = new RigSet(new THREE.Scene());
  set.add('body', root);
  set.setClip({ clip: clipWith(kind), rootRotationX: 0, best: true });
  return { set, bone };
}

describe('putting a hand-posed bone back on the clip', () => {
  it('setTime alone does NOT undo a direct write', () => {
    const { set, bone } = rig('moving');
    set.setTime(0.5);
    const posed = bone.quaternion.clone();

    bone.quaternion.copy(REST);
    set.setTime(0.5);

    expect(angleTo(bone.quaternion, posed)).toBeGreaterThan(1);
  });

  it('repose DOES undo a direct write', () => {
    const { set, bone } = rig('moving');
    set.setTime(0.5);
    const posed = bone.quaternion.clone();

    bone.quaternion.copy(REST);
    set.repose(0.5);

    expect(angleTo(bone.quaternion, posed)).toBeLessThan(0.05);
  });

  it('repose rescues a CONSTANT track too, which is what nudging the time cannot do', () => {
    const { set, bone } = rig('constant');
    set.setTime(0);
    const posed = bone.quaternion.clone();

    bone.quaternion.copy(TURN);
    set.setTime(1e-3);
    set.setTime(0);
    expect(angleTo(bone.quaternion, posed), 'a nudge cannot move a constant track').toBeGreaterThan(1);

    set.repose(0);
    expect(angleTo(bone.quaternion, posed)).toBeLessThan(0.05);
  });
});
