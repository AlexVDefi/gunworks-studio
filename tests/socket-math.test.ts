import { describe, expect, it } from 'vitest';
import { THREE, partMatrix } from '../src/render/three-core';
import {
  barrelAxisOf, checkSocket, gunUpOf, matrixFromSocket, socketAtSurface, socketFromMatrix,
} from '../src/viewport/socket-math';
import type { Socket } from '../src/viewport/weapon-engine';

const close = (a: number[], b: number[], eps = 1e-3) => {
  expect(a).toHaveLength(b.length);
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i], Math.round(-Math.log10(eps))));
};

const CASES: Socket[] = [
  { offset: [0, 0, 0], rotate: [0, 0, 0] },
  { offset: [0.1, 0.2, 0.3], rotate: [0, 0, 0] },
  { offset: [0, 0.4966, 0.0247], rotate: [-90, 0, -180] },
  { offset: [-0.05, 0.12, -0.4], rotate: [30, -45, 60] },
  { offset: [0.01, -0.02, 0.03], rotate: [15, 25, 35] },
  { offset: [0, 0.3, 0], rotate: [0, 90, 0] },
];

describe('socketFromMatrix', () => {
  it.each(CASES)('round-trips %j through the shipped forward transform', (socket) => {
    const back = socketFromMatrix(partMatrix(socket, null));
    close(back.offset, socket.offset);
    const a = partMatrix(socket, null).elements;
    const b = partMatrix(back, null).elements;
    close([...a], [...b]);
  });

  it('preserves the Z sign, which is the mirror bug', () => {
    const s: Socket = { offset: [0.1, 0.2, 0.3], rotate: [0, 0, 0] };
    expect(socketFromMatrix(partMatrix(s, null)).offset[2]).toBeCloseTo(0.3, 6);
  });

  it('carries a uniform scale back out', () => {
    const s: Socket = { offset: [0, 0.1, 0], rotate: [0, 0, 0], scale: 0.65 };
    expect(socketFromMatrix(partMatrix(s, null)).scale).toBeCloseTo(0.65, 4);
  });

  it('omits scale when it is 1, so the emitted line stays clean', () => {
    expect(socketFromMatrix(partMatrix({ offset: [0, 0, 0], rotate: [0, 0, 0] }, null)).scale).toBeUndefined();
  });

  it('never emits negative zero', () => {
    const back = socketFromMatrix(partMatrix({ offset: [0, -0.0000001, 0], rotate: [0, 0, 0] }, null));
    expect(Object.is(back.offset[1], -0)).toBe(false);
  });

  it('agrees with matrixFromSocket', () => {
    const s = CASES[3];
    close([...matrixFromSocket(s).elements], [...partMatrix(s, null).elements]);
  });
});

const RIFLE = { x: 0.05, y: 0.8, z: 0.25 };
const BARREL: [number, number, number] = [0, 1, 0];

describe('gunUpOf', () => {
  it("finds the top of a rifle authored like the game's own", () => {
    close(gunUpOf(RIFLE), [0, 0, -1]);
  });
});

describe('socketAtSurface', () => {
  it("puts the point where the user clicked, in the game's space", () => {
    const s = socketAtSurface([0.01, 0.06, -0.057], [0, 0, -1], BARREL, gunUpOf(RIFLE));
    close(s.offset, [0.01, 0.06, 0.057]);
    const at = new THREE.Vector3().setFromMatrixPosition(matrixFromSocket(s));
    close([at.x, at.y, at.z], [0.01, 0.06, -0.057]);
  });

  it("needs no turn on the top rail, like the game's own scope mounts", () => {
    const s = socketAtSurface([0, 0.06, -0.057], [0, 0, -1], BARREL, gunUpOf(RIFLE));
    close(s.rotate, [0, 0, 0]);
  });

  it('rolls the part half a turn about the barrel under the handguard', () => {
    const s = socketAtSurface([0, 0.2, 0.02], [0, 0, 1], BARREL, gunUpOf(RIFLE));
    const r = new THREE.Matrix4().extractRotation(matrixFromSocket(s));
    const top = new THREE.Vector3(0, 0, -1).applyMatrix4(r);
    const fwd = new THREE.Vector3(0, 1, 0).applyMatrix4(r);
    close([top.x, top.y, top.z], [0, 0, 1]);
    close([fwd.x, fwd.y, fwd.z], [0, 1, 0]);
  });

  it("keeps the gun's own way up on the muzzle face", () => {
    const s = socketAtSurface([0, 0.4, 0], [0, 1, 0], BARREL, gunUpOf(RIFLE));
    close(s.rotate, [0, 0, 0]);
  });

  it('centres an upright part when the click lands on the flank of the gun', () => {
    const s = socketAtSurface([0.02, 0.12, -0.07], [1, 0, 0], BARREL, gunUpOf(RIFLE), true);
    close(s.offset, [0, 0.12, 0.07]);
    close(s.rotate, [0, 0, 0]);
  });

  it('leaves a side rail on the flank, turned to face out of it', () => {
    const s = socketAtSurface([0.02, 0.12, -0.03], [1, 0, 0], BARREL, gunUpOf(RIFLE));
    close(s.offset, [0.02, 0.12, 0.03]);
    const top = new THREE.Vector3(0, 0, -1).applyMatrix4(new THREE.Matrix4().extractRotation(matrixFromSocket(s)));
    close([top.x, top.y, top.z], [1, 0, 0]);
  });

  it('never mirrors the part', () => {
    const s = socketAtSurface([0, 0.05, 0.02], [0.6, 0, 0.8], BARREL, gunUpOf(RIFLE));
    expect(new THREE.Matrix4().extractRotation(matrixFromSocket(s)).determinant()).toBeCloseTo(1, 3);
  });
});

describe('barrelAxisOf', () => {
  it('takes the long axis rather than assuming one', () => {
    expect(barrelAxisOf({ x: 0.9, y: 0.1, z: 0.1 })).toEqual([1, 0, 0]);
    expect(barrelAxisOf({ x: 0.1, y: 0.1, z: 0.9 })).toEqual([0, 0, 1]);
    expect(barrelAxisOf({ x: 0.1, y: 0.9, z: 0.1 })).toEqual([0, 1, 0]);
  });
});

describe('checkSocket', () => {
  it('flags a zero scale, which the game reports nowhere', () => {
    const rows = checkSocket({ offset: [0, 0, 0], rotate: [0, 0, 0], scale: 0 }, true);
    const scale = rows.find((r) => r.id === 'scale')!;
    expect(scale.ok).toBe(false);
    expect(scale.label).toMatch(/invisible/);
  });

  it('passes a normal placement', () => {
    const rows = checkSocket({ offset: [0, 0.05, 0], rotate: [0, 0, 0] }, true);
    expect(rows.every((r) => r.ok)).toBe(true);
  });

  it('flags a point placed miles from the gun', () => {
    const rows = checkSocket({ offset: [0, 400, 0], rotate: [0, 0, 0] }, true);
    expect(rows.find((r) => r.id === 'sane')!.ok).toBe(false);
  });
});
