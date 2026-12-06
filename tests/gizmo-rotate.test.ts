import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { axisDragAngle } from '../src/viewport/gizmo-rotate';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

describe('axisDragAngle', () => {
  it('follows the pointer round a ring that faces the camera', () => {
    const eye = v(0, 0, 1);
    expect(axisDragAngle(v(0, 0, 1), eye, v(1, 0, 0), v(0, 1, 0), 20)).toBeCloseTo(Math.PI / 2);
    expect(axisDragAngle(v(0, 0, 1), eye, v(1, 0, 0), v(1, 0.1, 0), 20)).toBeCloseTo(Math.atan(0.1));
  });

  it('stays steady when the axis is off the view line by float error', () => {
    const eye = v(1e-16, 0, 1).normalize();
    const a = axisDragAngle(v(0, 0, 1), eye, v(0.1, 0, 0), v(0.1, 0.01, 0), 20);
    expect(a).toBeCloseTo(Math.atan(0.1));
  });

  it('turns the other way when the ring faces away', () => {
    expect(axisDragAngle(v(0, 0, -1), v(0, 0, 1), v(1, 0, 0), v(0, 1, 0), 20)).toBeCloseTo(-Math.PI / 2);
  });

  it('uses the drag length for a ring seen edge-on', () => {
    expect(axisDragAngle(v(1, 0, 0), v(0, 0, 1), v(0, 0, 0), v(0, -0.05, 0), 20)).toBeCloseTo(1);
  });
});
