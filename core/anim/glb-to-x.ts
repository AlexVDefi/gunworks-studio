import { loadGlb, realAnimations, type GltfJson } from './glb-edit';
import { parseFrames } from './palm-prop';
import { qconj, qmul, qnorm, qslerp, DEFAULT_TICKS_PER_SECOND, type Quat, type Vec3 } from './xedit';
import { BOB_SKELETON_X } from './bob-skeleton.generated';

const M: Quat = [Math.SQRT1_2, -Math.SQRT1_2, 0, 0];
const M_INV = qconj(M);

const mirror = (q: Quat): Quat => [q[0], -q[1], -q[2], q[3]];
const mirrorV = (v: Vec3): Vec3 => [v[0], v[1], -v[2]];

function rotate(q: Quat, v: Vec3): Vec3 {
  const r = qmul(qmul(q, [0, v[0], v[1], v[2]]), qconj(q));
  return [r[1], r[2], r[3]];
}

export class GlbToXError extends Error {}

export interface GlbToXResult {
  text: string;
  seconds: number;
  bones: number;
  sourceAnimName: string | null;
}

interface Track { times: number[]; values: number[][]; step: boolean }

function readAccessor(gltf: GltfJson, bin: Uint8Array, idx: number): number[][] {
  const a = gltf.accessors![idx];
  if (a.componentType !== undefined && a.componentType !== 5126) {
    throw new GlbToXError('The animation stores its keys in a compressed format. Export it from Blender without "compression" or "quantization".');
  }
  const width = ({ SCALAR: 1, VEC3: 3, VEC4: 4 } as Record<string, number>)[a.type ?? 'SCALAR'] ?? 1;
  const bv = gltf.bufferViews![a.bufferView ?? 0];
  const stride = bv.byteStride || width * 4;
  const dv = new DataView(bin.buffer, bin.byteOffset + (bv.byteOffset ?? 0) + (a.byteOffset ?? 0));
  return Array.from({ length: a.count }, (_, i) => Array.from({ length: width }, (_, k) => dv.getFloat32(i * stride + k * 4, true)));
}

function sample(t: Track, time: number, slerp: boolean): number[] {
  const { times, values } = t;
  if (time <= times[0]) return values[0];
  for (let i = 0; i < times.length - 1; i++) {
    if (time > times[i + 1]) continue;
    if (t.step) return values[i];
    const f = (time - times[i]) / (times[i + 1] - times[i] || 1);
    const [a, b] = [values[i], values[i + 1]];
    if (slerp) return toGltf(qslerp(fromGltf(a), fromGltf(b), f));
    return a.map((x, k) => x + (b[k] - x) * f);
  }
  return values[values.length - 1];
}

const fromGltf = (q: number[]): Quat => [q[3], q[0], q[1], q[2]];
const toGltf = (q: Quat): number[] => [q[1], q[2], q[3], q[0]];
const f6 = (n: number) => (Math.abs(n) < 5e-7 ? 0 : n).toFixed(6);

export function glbToX(glb: Uint8Array, animName: string, skeletonX = BOB_SKELETON_X): GlbToXResult {
  const { gltf, bin } = loadGlb(glb);
  const anim = realAnimations(gltf)[0];
  if (!anim) throw new GlbToXError('The .glb has no animation in it.');

  const tracks = new Map<string, Partial<Record<'translation' | 'rotation' | 'scale', Track>>>();
  let end = 0;
  for (const ch of anim.channels) {
    const node = gltf.nodes?.[ch.target.node];
    const path = ch.target.path as 'translation' | 'rotation' | 'scale';
    if (!node?.name || !['translation', 'rotation', 'scale'].includes(path)) continue;
    const s = anim.samplers[ch.sampler] as { input: number; output: number; interpolation?: string };
    const times = readAccessor(gltf, bin, s.input).map((v) => v[0]);
    end = Math.max(end, times[times.length - 1] ?? 0);
    const per = tracks.get(node.name) ?? {};
    per[path] = { times, values: readAccessor(gltf, bin, s.output), step: s.interpolation === 'STEP' };
    tracks.set(node.name, per);
  }

  const frames = parseFrames(skeletonX);
  const names = [...frames.keys()];
  const root = names[0];
  const nodeRest = (name: string) => (gltf.nodes as Array<{ name?: string; translation?: number[]; rotation?: number[]; scale?: number[] }> | undefined)
    ?.filter((n) => n.name === name).pop();
  const tps = DEFAULT_TICKS_PER_SECOND;
  const tick = (s: number) => Math.round(s * tps);
  const blocks: string[] = [];
  let bones = 0;

  type Key = { t: number; v: number[] };
  const block = (bone: string, s: Key[], r: Key[], p: Key[]) => {
    const key = (type: number, n: number, keys: Key[]) => [
      `   ${type};`, `   ${keys.length};`,
      keys.map((k, i) => `   ${tick(k.t)};${n};${k.v.map(f6).join(',')};;${i === keys.length - 1 ? ';' : ','}`).join('\n'),
    ].join('\n');
    blocks.push([
      ' Animation {', `  { ${bone} }`,
      '  AnimationKey S {', key(1, 3, s), '  }',
      '  AnimationKey R {', key(0, 4, r), '  }',
      '  AnimationKey T {', key(2, 3, p), '  }',
      ' }',
    ].join('\n'));
  };
  const ends = (v: number[]): Key[] => [0, end].map((t) => ({ t, v }));

  for (const bone of names) {
    const tr = tracks.get(bone);
    if (!tr) {
      if (bone === root) block(bone, ends([1, 1, 1]), ends(M_INV), ends([0, 0, 0]));
      continue;
    }
    bones++;
    const parent = frames.get(bone)!.parent;
    const adjusted = parent === root || (!!parent && tracks.has(parent));
    const translation = bone.toLowerCase().startsWith('translation_data');
    const rest = nodeRest(bone);

    let prev: Quat | null = null;
    const rot = (tr.rotation?.times ?? [0, end]).map((t) => {
      const q = qnorm(fromGltf(tr.rotation ? sample(tr.rotation, t, true) : rest?.rotation ?? [0, 0, 0, 1]));
      const cq = qconj(mirror(q));
      let r = qnorm(adjusted ? qmul(qmul(M_INV, cq), M) : qmul(M_INV, cq));
      if (prev && r[0] * prev[0] + r[1] * prev[1] + r[2] * prev[2] + r[3] * prev[3] < 0) r = r.map((x) => -x) as Quat;
      prev = r;
      return { t, v: r };
    });
    const pos = (tr.translation?.times ?? [0, end]).map((t) => {
      const p = (tr.translation ? sample(tr.translation, t, false) : rest?.translation ?? [0, 0, 0]) as Vec3;
      const scaled = mirrorV(p.map((x) => x * 0.01) as Vec3);
      return { t, v: adjusted && !translation ? rotate(M_INV, scaled) : scaled };
    });
    const scl = (tr.scale?.times ?? [0, end]).map((t) => ({ t, v: tr.scale ? sample(tr.scale, t, false) : rest?.scale ?? [1, 1, 1] }));
    block(bone, scl, rot, pos);
  }
  if (!bones) throw new GlbToXError("None of the animation's bones match the game's skeleton.");

  const header = skeletonX.replace(/AnimTicksPerSecond\s*\{\s*\d+\s*;/, `AnimTicksPerSecond  {\n ${tps};`);
  const text = `${header}AnimationSet ${animName} {\n\n${blocks.join('\n\n')}\n}\n`;
  return { text, seconds: Math.round(end * 10000) / 10000, bones, sourceAnimName: anim.name ?? null };
}
