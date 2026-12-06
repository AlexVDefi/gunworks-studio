import { describe, expect, it } from 'vitest';
import { THREE } from '../src/render/three-core';
import { computePoleDir, solveIk, spineChainOf, type Bones } from '../src/viewport/pose-ik';

function limb(l1 = 0.3, l2 = 0.25): { bones: Bones; chain: string[]; root: THREE.Bone } {
  const up = new THREE.Bone(); up.name = 'Bip01_R_UpperArm';
  const mid = new THREE.Bone(); mid.name = 'Bip01_R_Forearm';
  const end = new THREE.Bone(); end.name = 'Bip01_R_Hand';
  up.add(mid); mid.add(end);
  up.position.set(0, 1.4, 0);
  mid.position.set(0, -l1, 0);
  end.position.set(0, -l2, 0);
  mid.rotation.x = 0.25;
  up.updateMatrixWorld(true);
  const bones: Bones = new Map([[up.name, up], [mid.name, mid], [end.name, end]]);
  return { bones, chain: [up.name, mid.name, end.name], root: up };
}

const world = (b: THREE.Object3D) => b.getWorldPosition(new THREE.Vector3());

describe('two-bone IK', () => {
  it('puts the end where it was asked to go', () => {
    const { bones, chain, root } = limb();
    const [up, mid, end] = chain.map((n) => bones.get(n)!);
    const R = world(up);
    const pole = computePoleDir(bones, chain, R, world(end), world(mid));

    const target = R.clone().add(new THREE.Vector3(0.2, -0.25, 0.1));
    solveIk(bones, chain, target, pole, R.distanceTo(world(mid)), world(mid).distanceTo(world(end)));
    root.updateMatrixWorld(true);

    expect(world(end).distanceTo(target)).toBeLessThan(1e-3);
  });

  it('keeps the limb rigid: reaching does not stretch a bone', () => {
    const { bones, chain, root } = limb();
    const [up, mid, end] = chain.map((n) => bones.get(n)!);
    const R = world(up);
    const l1 = R.distanceTo(world(mid)), l2 = world(mid).distanceTo(world(end));
    const pole = computePoleDir(bones, chain, R, world(end), world(mid));

    solveIk(bones, chain, R.clone().add(new THREE.Vector3(0.15, -0.3, -0.05)), pole, l1, l2);
    root.updateMatrixWorld(true);

    expect(world(up).distanceTo(world(mid))).toBeCloseTo(l1, 5);
    expect(world(mid).distanceTo(world(end))).toBeCloseTo(l2, 5);
  });

  it('clamps past full reach instead of coming apart', () => {
    const { bones, chain, root } = limb();
    const [up, mid, end] = chain.map((n) => bones.get(n)!);
    const R = world(up);
    const l1 = R.distanceTo(world(mid)), l2 = world(mid).distanceTo(world(end));
    const pole = computePoleDir(bones, chain, R, world(end), world(mid));

    solveIk(bones, chain, R.clone().add(new THREE.Vector3(0, -10, 0)), pole, l1, l2);
    root.updateMatrixWorld(true);

    const reach = world(up).distanceTo(world(end));
    expect(Number.isFinite(reach)).toBe(true);
    expect(reach).toBeLessThanOrEqual(l1 + l2 + 1e-6);
    expect(reach).toBeGreaterThan((l1 + l2) * 0.99);
  });

  it('bends toward the pole direction, not away from it', () => {
    const mk = () => {
      const l = limb();
      const [up, mid, end] = l.chain.map((n) => l.bones.get(n)!);
      return { ...l, up, mid, end, R: world(up), l1: world(up).distanceTo(world(mid)), l2: world(mid).distanceTo(world(end)) };
    };
    const target = new THREE.Vector3(0, 1.0, 0);

    const a = mk();
    solveIk(a.bones, a.chain, target, new THREE.Vector3(0, 0, 1), a.l1, a.l2);
    a.root.updateMatrixWorld(true);
    const forward = world(a.mid).z;

    const b = mk();
    solveIk(b.bones, b.chain, target, new THREE.Vector3(0, 0, -1), b.l1, b.l2);
    b.root.updateMatrixWorld(true);
    const backward = world(b.mid).z;

    expect(forward).toBeGreaterThan(backward);
  });

  it('does nothing rather than throwing when the skeleton lacks the chain', () => {
    expect(() => solveIk(new Map(), ['a', 'b', 'c'], new THREE.Vector3(), new THREE.Vector3(0, 0, 1), 1, 1)).not.toThrow();
  });
});

describe('which bones a torso grab bends', () => {
  it('carries everything above the grabbed joint, so the spine arcs', () => {
    const bones: Bones = new Map(
      ['Bip01_Spine', 'Bip01_Spine1', 'Bip01_Neck', 'Bip01_Head'].map((n) => {
        const b = new THREE.Bone(); b.name = n; return [n, b] as const;
      }),
    );
    expect(spineChainOf(bones, 'Bip01_Spine')).toEqual(['Bip01_Spine', 'Bip01_Spine1', 'Bip01_Neck', 'Bip01_Head']);
    expect(spineChainOf(bones, 'Bip01_Neck')).toEqual(['Bip01_Neck', 'Bip01_Head']);
    expect(spineChainOf(bones, 'Bip01_R_Finger1')).toEqual(['Bip01_R_Finger1']);
  });

  it('drops column bones the body does not have', () => {
    const bones: Bones = new Map([['Bip01_Spine', new THREE.Bone()], ['Bip01_Head', new THREE.Bone()]]);
    expect(spineChainOf(bones, 'Bip01_Spine')).toEqual(['Bip01_Spine', 'Bip01_Head']);
  });
});
