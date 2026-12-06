import { describe, expect, it } from 'vitest';
import { THREE } from '../src/render/three-core';
import { displayRotationFor } from '../src/viewport/socket-math';

function mapped(size: { x: number; y: number; z: number }) {
  const [rx, ry, rz] = displayRotationFor(size);
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'));
  const dom = (v: THREE.Vector3) => {
    const a = v.applyMatrix4(m).toArray().map(Math.abs);
    const i = a.indexOf(Math.max(...a));
    return (['x', 'y', 'z'] as const)[i];
  };
  return {
    x: dom(new THREE.Vector3(1, 0, 0)),
    y: dom(new THREE.Vector3(0, 1, 0)),
    z: dom(new THREE.Vector3(0, 0, 1)),
  };
}

const SIZES: Array<[string, { x: number; y: number; z: number }]> = [
  ['barrel X, height Y', { x: 1, y: 0.3, z: 0.1 }],
  ['barrel X, height Z', { x: 1, y: 0.1, z: 0.3 }],
  ['barrel Y, height X', { x: 0.3, y: 1, z: 0.1 }],
  ['barrel Y, height Z', { x: 0.1, y: 1, z: 0.3 }],
  ['barrel Z, height X', { x: 0.3, y: 0.1, z: 1 }],
  ['barrel Z, height Y', { x: 0.1, y: 0.3, z: 1 }],
];

describe('displayRotationFor', () => {
  it.each(SIZES)('lays %s barrel across the screen and height upright', (_label, size) => {
    const to = mapped(size);
    const longest = (['x', 'y', 'z'] as Array<'x' | 'y' | 'z'>).sort((a, b) => size[b] - size[a]);
    expect(to[longest[0]]).toBe('x');
    expect(to[longest[1]]).toBe('y');
    expect(to[longest[2]]).toBe('z');
  });

  it.each(SIZES)('is a rotation, never a mirror, for %s', (_label, size) => {
    const [rx, ry, rz] = displayRotationFor(size);
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'));
    expect(m.determinant()).toBeCloseTo(1, 6);
  });

  it.each(SIZES)('turns %s the right way up, not merely onto the right axis', (_label, size) => {
    const [rx, ry, rz] = displayRotationFor(size);
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'));
    const longest = (['x', 'y', 'z'] as Array<'x' | 'y' | 'z'>).sort((a, b) => size[b] - size[a]);
    const axis = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
    expect(axis[longest[1]].clone().applyMatrix4(m).y).toBeCloseTo(-1, 6);
  });

  it('applies the half turn even to a gun already laid out on the display axes', () => {
    const [rx, ry, rz] = displayRotationFor({ x: 1, y: 0.3, z: 0.1 });
    expect(rx).toBeCloseTo(Math.PI, 6);
    expect(ry).toBeCloseTo(0, 9);
    expect(rz).toBeCloseTo(0, 9);
  });
});
