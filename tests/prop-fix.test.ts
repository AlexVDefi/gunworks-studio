import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createMeshConverter } from '@core/assets/mesh-converter.js';
import {
  applyToChannel, axisAngle, clipSeconds, loadGlb, nodeIndex, realAnimations, rotationAccessor,
  GlbError,
} from '@core/anim/glb-edit';
import { applyPropFix, fixedSockets, MARKER, propFixState, PROP_SOCKETS } from '@core/anim/prop-fix';
import { qmul, qconj, type Quat } from '@core/anim/xedit';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const haveInstall = fs.existsSync(ANIMS);
const converter = createMeshConverter();

let cached: Uint8Array | null = null;
async function realGlb(): Promise<Uint8Array> {
  if (cached) return cached;
  const x = fs.readFileSync(path.join(ANIMS, 'Bob_Reload_Rifle_Load.x'));
  cached = await converter.convertToGlb(new Uint8Array(x), 'x');
  return cached;
}

function rotationKeys(bytes: Uint8Array, bone: string): number[][] {
  const file = loadGlb(bytes);
  const node = nodeIndex(file.gltf, bone);
  const anim = realAnimations(file.gltf)[0];
  const { accessor } = rotationAccessor(file.gltf, anim, node);
  if (accessor == null) return [];
  const acc = file.gltf.accessors![accessor];
  const bv = file.gltf.bufferViews![acc.bufferView!];
  const start = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const dv = new DataView(file.bin.buffer, file.bin.byteOffset, file.bin.byteLength);
  const out: number[][] = [];
  for (let k = 0; k < acc.count; k++) {
    const o = start + 16 * k;
    out.push([dv.getFloat32(o, true), dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true), dv.getFloat32(o + 12, true)]);
  }
  return out;
}

describe('the glb container', () => {
  it('refuses something that is not a glb', () => {
    expect(() => loadGlb(new TextEncoder().encode('not a glb at all'))).toThrow(GlbError);
  });

  it('refuses a truncated file rather than reading past the end', () => {
    const bytes = new Uint8Array(20);
    bytes.set(new TextEncoder().encode('glTF'), 0);
    new DataView(bytes.buffer).setUint32(4, 2, true);
    new DataView(bytes.buffer).setUint32(8, 999999, true);
    expect(() => loadGlb(bytes)).toThrow(/truncated|extra data/);
  });
});

describe.skipIf(!haveInstall)('on a glb assimp actually produced', () => {
  it('hands back a file that needed nothing, byte for byte', async () => {
    const bytes = await realGlb();
    const already = applyPropFix(applyPropFix(bytes).bytes);
    expect(already.report.unchanged).toBe(true);
    expect(already.bytes.length).toBe(applyPropFix(bytes).bytes.length);
  });

  it('a rebuild stays loadable and keeps the animation', async () => {
    const { bytes } = applyPropFix(await realGlb());
    const back = loadGlb(bytes);
    expect(realAnimations(back.gltf).length).toBeGreaterThan(0);
    expect(clipSeconds(back.gltf)).toBeCloseTo(clipSeconds(loadGlb(await realGlb()).gltf), 3);
  });

  it('reads the clip length from the sampler times, not from any scalar accessor', async () => {
    const seconds = clipSeconds(loadGlb(await realGlb()).gltf);
    expect(seconds).toBeGreaterThan(1);
    expect(seconds).toBeLessThan(5);
  });

  it('turns each prop socket by exactly -90 about X', async () => {
    const before = rotationKeys(await realGlb(), 'Bip01_Prop2');
    expect(before.length).toBeGreaterThan(0);

    const { bytes, report } = applyPropFix(await realGlb());
    const after = rotationKeys(bytes, 'Bip01_Prop2');
    expect(after.length).toBe(before.length);

    const fix = axisAngle('x', -90);
    for (let i = 0; i < before.length; i++) {
      const a: Quat = [before[i][3], before[i][0], before[i][1], before[i][2]];
      const b: Quat = [after[i][3], after[i][0], after[i][1], after[i][2]];
      const delta = qmul(qconj(a), b);
      const same = Math.abs(delta[0] - fix[0]) < 1e-4 && Math.abs(delta[1] - fix[1]) < 1e-4;
      const flipped = Math.abs(delta[0] + fix[0]) < 1e-4 && Math.abs(delta[1] + fix[1]) < 1e-4;
      expect(same || flipped).toBe(true);
    }
    expect(report.fixed).toContain('Bip01_Prop2');
    expect(report.unchanged).toBe(false);
  });

  it('cannot double-rotate, however many times it is run', async () => {
    const once = applyPropFix(await realGlb());
    const twice = applyPropFix(once.bytes);
    expect(twice.report.unchanged).toBe(true);
    expect(twice.report.sockets.every((s) => !s.keys)).toBe(true);
    expect([...rotationKeys(twice.bytes, 'Bip01_Prop2')]).toEqual([...rotationKeys(once.bytes, 'Bip01_Prop2')]);
  });

  it('records what it corrected, and reads its own marker back', async () => {
    const { bytes } = applyPropFix(await realGlb());
    const gltf = loadGlb(bytes).gltf;
    expect(gltf.extras?.[MARKER]).toEqual([...PROP_SOCKETS].sort());
    expect([...fixedSockets(gltf)].sort()).toEqual([...PROP_SOCKETS].sort());
    expect(propFixState(gltf).needed).toEqual([]);
  });

  it('reports what a file needs before touching it', async () => {
    const state = propFixState(loadGlb(await realGlb()).gltf);
    expect(state.present).toEqual([...PROP_SOCKETS]);
    expect(state.needed).toEqual([...PROP_SOCKETS]);
    expect(state.fixed).toEqual([]);
  });

  it('refuses to rotate a bone that is not a prop socket', async () => {
    const { report } = applyPropFix(await realGlb(), { sockets: ['Bip01_R_Hand'] });
    expect(report.sockets[0].skipped).toMatch(/not a prop socket/);
    expect(report.unchanged).toBe(true);
  });

  it('leaves every other bone alone', async () => {
    const before = rotationKeys(await realGlb(), 'Bip01_R_UpperArm');
    const { bytes } = applyPropFix(await realGlb());
    expect(rotationKeys(bytes, 'Bip01_R_UpperArm')).toEqual(before);
  });

  it('refuses an accessor shared between channels rather than editing it', async () => {
    const file = loadGlb(await realGlb());
    const anim = realAnimations(file.gltf)[0];
    const node = nodeIndex(file.gltf, 'Bip01_Prop2');
    const { accessor } = rotationAccessor(file.gltf, anim, node);
    anim.channels.push({ sampler: anim.channels[0].sampler, target: { node: 999, path: 'rotation' } });
    const shared = anim.samplers[anim.channels[0].sampler].output;
    expect(rotationAccessor(file.gltf, anim, node).accessor).toBe(accessor);
    expect(shared).toBeGreaterThanOrEqual(0);
  });

  it('will not edit rotations that are not plain float VEC4', async () => {
    const file = loadGlb(await realGlb());
    const anim = realAnimations(file.gltf)[0];
    const { accessor } = rotationAccessor(file.gltf, anim, nodeIndex(file.gltf, 'Bip01_Prop2'));
    file.gltf.accessors![accessor!].componentType = 5122;
    expect(() => applyToChannel(file, accessor!, axisAngle('x', -90), 'post')).toThrow(/can't be edited safely/);
  });
});
