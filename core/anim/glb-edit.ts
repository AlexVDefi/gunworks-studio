import { qmul, qnorm, type Quat } from './xedit';

const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

const fromGltf = (q: [number, number, number, number]): Quat => [q[3], q[0], q[1], q[2]];
const toGltf = (q: Quat): [number, number, number, number] => [q[1], q[2], q[3], q[0]];

export interface GlbFile {
  version: number;
  gltf: GltfJson;
  bin: Uint8Array;
  binLength: number;
}

export interface GltfJson {
  nodes?: Array<{ name?: string }>;
  accessors?: Array<{
    bufferView?: number; byteOffset?: number; componentType?: number;
    count: number; type?: string; normalized?: boolean; max?: number[];
  }>;
  bufferViews?: Array<{ byteOffset?: number; byteStride?: number; byteLength?: number }>;
  animations?: Array<{
    name?: string;
    samplers: Array<{ input: number; output: number }>;
    channels: Array<{ sampler: number; target: { node: number; path?: string } }>;
  }>;
  extras?: Record<string, unknown>;
}

export class GlbError extends Error {}

export function axisAngle(axis: 'x' | 'y' | 'z', deg: number): Quat {
  const h = (deg * Math.PI) / 180 / 2;
  const s = Math.sin(h);
  const a = axis === 'x' ? [1, 0, 0] : axis === 'y' ? [0, 1, 0] : [0, 0, 1];
  return [Math.cos(h), a[0] * s, a[1] * s, a[2] * s];
}

export function loadGlb(bytes: Uint8Array): GlbFile {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'glTF') throw new GlbError("That file isn't a .glb.");
  const version = dv.getUint32(4, true);
  const total = dv.getUint32(8, true);
  if (total !== bytes.length) {
    throw new GlbError(`The .glb is truncated or has extra data (it says ${total} bytes, but is ${bytes.length}).`);
  }

  let json: GltfJson | null = null;
  let bin: Uint8Array | null = null;
  let off = 12;
  while (off + 8 <= bytes.length) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    const body = bytes.subarray(off + 8, off + 8 + len);
    if (type === JSON_CHUNK) json = JSON.parse(new TextDecoder().decode(body)) as GltfJson;
    else if (type === BIN_CHUNK) bin = body;
    off += 8 + len + ((4 - (len % 4)) % 4);
  }
  if (!json) throw new GlbError('That .glb is damaged.');
  return { version, gltf: json, bin: bin ? new Uint8Array(bin) : new Uint8Array(0), binLength: bin?.length ?? 0 };
}

export function rebuildGlb(file: GlbFile): Uint8Array {
  const enc = new TextEncoder();
  const json = pad(enc.encode(JSON.stringify(file.gltf)), 0x20);
  const bin = pad(file.bin, 0x00);

  const out = new Uint8Array(12 + 8 + json.length + 8 + bin.length);
  const dv = new DataView(out.buffer);
  out.set(enc.encode('glTF'), 0);
  dv.setUint32(4, file.version, true);
  dv.setUint32(8, out.length, true);
  dv.setUint32(12, json.length, true);
  dv.setUint32(16, JSON_CHUNK, true);
  out.set(json, 20);
  const binHead = 20 + json.length;
  dv.setUint32(binHead, file.binLength, true);
  dv.setUint32(binHead + 4, BIN_CHUNK, true);
  out.set(bin, binHead + 8);
  return out;
}

function pad(buf: Uint8Array, filler: number): Uint8Array {
  const extra = (4 - (buf.length % 4)) % 4;
  if (!extra) return buf;
  const out = new Uint8Array(buf.length + extra);
  out.set(buf);
  out.fill(filler, buf.length);
  return out;
}

export const realAnimations = (gltf: GltfJson) =>
  (gltf.animations ?? []).filter((a) => !(a.name ?? '').startsWith(STASH_PREFIX));

export const STASH_PREFIX = '[Action Stash]';

export const nodeIndex = (gltf: GltfJson, name: string): number =>
  (gltf.nodes ?? []).findIndex((n) => n.name === name);

export function rotationAccessor(_gltf: GltfJson, anim: NonNullable<GltfJson['animations']>[number], node: number): { accessor: number | null; why?: string } {
  const outs = anim.channels
    .filter((c) => c.target.node === node && c.target.path === 'rotation')
    .map((c) => anim.samplers[c.sampler].output);
  if (!outs.length) return { accessor: null, why: 'no rotation channel' };
  if (outs.length > 1) return { accessor: null, why: `${outs.length} rotation channels` };

  const target = outs[0];
  const shared = anim.channels.filter((c) => anim.samplers[c.sampler].output === target).length;
  if (shared !== 1) return { accessor: null, why: `rotation accessor shared by ${shared} channels` };
  return { accessor: target };
}

export function applyToChannel(file: GlbFile, accessorIdx: number, q: Quat, mode: 'post' | 'pre'): number {
  const acc = file.gltf.accessors?.[accessorIdx];
  if (!acc) throw new GlbError(`accessor ${accessorIdx} is missing`);
  if (acc.type !== 'VEC4' || acc.componentType !== 5126 || acc.normalized) {
    throw new GlbError("This file stores rotation keys in a format that can't be edited safely.");
  }
  const bv = file.gltf.bufferViews?.[acc.bufferView ?? -1];
  if (!bv) throw new GlbError('rotation accessor has no buffer view');
  if (bv.byteStride != null && bv.byteStride !== 16) {
    throw new GlbError("This file packs rotation keys with other data, so they can't be edited safely.");
  }

  const start = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const dv = new DataView(file.bin.buffer, file.bin.byteOffset, file.bin.byteLength);
  for (let k = 0; k < acc.count; k++) {
    const o = start + 16 * k;
    const cur = fromGltf([dv.getFloat32(o, true), dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true), dv.getFloat32(o + 12, true)]);
    const next = toGltf(qnorm(mode === 'post' ? qmul(cur, q) : qmul(q, cur)));
    for (let i = 0; i < 4; i++) dv.setFloat32(o + i * 4, next[i], true);
  }
  return acc.count;
}

export function clipSeconds(gltf: GltfJson): number {
  let max = 0;
  for (const anim of realAnimations(gltf)) {
    for (const s of anim.samplers) {
      const m = gltf.accessors?.[s.input]?.max?.[0];
      if (typeof m === 'number') max = Math.max(max, m);
    }
  }
  return max;
}

export function renameAnimation(file: GlbFile, name: string): { was: string; changed: boolean } {
  const anims = realAnimations(file.gltf);
  if (!anims.length) throw new GlbError('That file has no animation to rename.');
  if (anims.length > 1) {
    throw new GlbError(
      `That file holds ${anims.length} animations (${anims.map((a) => a.name ?? '?').join(', ')}), so there is no way to tell which one this step should play. Export a single animation.`,
    );
  }
  const was = anims[0].name ?? '';
  const effective = was.includes('|') ? was.slice(was.indexOf('|') + 1) : was;
  if (effective === name) return { was, changed: false };
  anims[0].name = name;
  return { was, changed: true };
}

export function animationKey(gltf: GltfJson): string | null {
  const anims = realAnimations(gltf);
  if (anims.length !== 1) return null;
  const n = anims[0].name ?? '';
  return n.includes('|') ? n.slice(n.indexOf('|') + 1) : n;
}
