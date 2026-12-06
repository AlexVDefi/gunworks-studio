import * as THREE from 'three';
import type { TransformControls } from 'three/addons/controls/TransformControls.js';

export function axisDragAngle(axis: THREE.Vector3, eye: THREE.Vector3, start: THREE.Vector3, end: THREE.Vector3, speed: number): number {
  const facing = axis.dot(eye);
  if (Math.abs(facing) < 0.3) {
    const along = axis.clone().cross(eye).normalize();
    return end.clone().sub(start).dot(along) * speed;
  }
  const s = start.clone().addScaledVector(eye, -start.dot(axis) / facing);
  const e = end.clone().addScaledVector(eye, -end.dot(axis) / facing);
  return Math.atan2(s.clone().cross(e).dot(axis), s.dot(e));
}

interface Internals {
  axis: string | null; mode: string; space: string; object?: THREE.Object3D; dragging: boolean; camera: THREE.Camera;
  rotationSnap: number | null; eye: THREE.Vector3; pointStart: THREE.Vector3; pointEnd: THREE.Vector3;
  worldPositionStart: THREE.Vector3; worldQuaternionStart: THREE.Quaternion; rotationAxis: THREE.Vector3; rotationAngle: number;
  _plane: THREE.Object3D; _quaternionStart: THREE.Quaternion; _parentQuaternionInv: THREE.Quaternion;
  getRaycaster(): THREE.Raycaster; dispatchEvent(e: { type: string }): void;
  pointerMove(pointer: { x: number; y: number; button: number } | null): void;
}

const UNIT: Record<string, THREE.Vector3> = { X: new THREE.Vector3(1, 0, 0), Y: new THREE.Vector3(0, 1, 0), Z: new THREE.Vector3(0, 0, 1) };

export function steadyAxisRotate(controls: TransformControls): void {
  const g = controls as unknown as Internals;
  const base = g.pointerMove.bind(g);
  const cam = new THREE.Vector3();
  const q = new THREE.Quaternion();
  g.pointerMove = (pointer) => {
    const unit = g.axis ? UNIT[g.axis] : undefined;
    if (g.mode !== 'rotate' || !unit) { base(pointer); return; }
    const object = g.object;
    if (!object || !g.dragging || (pointer !== null && pointer.button !== -1)) return;
    const ray = g.getRaycaster();
    if (pointer !== null) ray.setFromCamera(new THREE.Vector2(pointer.x, pointer.y), g.camera);
    const hit = ray.intersectObject(g._plane, true)[0];
    if (!hit) return;
    g.pointEnd.copy(hit.point).sub(g.worldPositionStart);

    const local = g.space === 'local';
    const axisW = local ? unit.clone().applyQuaternion(g.worldQuaternionStart) : unit.clone();
    const speed = 20 / g.worldPositionStart.distanceTo(cam.setFromMatrixPosition(g.camera.matrixWorld));
    let angle = axisDragAngle(axisW, g.eye, g.pointStart, g.pointEnd, speed);
    if (g.rotationSnap) angle = Math.round(angle / g.rotationSnap) * g.rotationSnap;
    g.rotationAxis.copy(unit);
    g.rotationAngle = angle;

    if (local) object.quaternion.copy(g._quaternionStart).multiply(q.setFromAxisAngle(unit, angle)).normalize();
    else object.quaternion.copy(q.setFromAxisAngle(axisW.applyQuaternion(g._parentQuaternionInv), angle)).multiply(g._quaternionStart).normalize();
    g.dispatchEvent({ type: 'change' });
    g.dispatchEvent({ type: 'objectChange' });
  };
}
