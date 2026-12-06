import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { bakeClip } from '@core/anim/bake';
import { cleanBaseClip } from '@core/anim/clean-base';
import { authoredBaseText } from '@core/anim/authored-base';
import { parseXClip, xClipToGlb } from '@core/anim/glbwrite';
import type { ClipDef } from '@core/model/project';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const AUTHORED = 'c:/dev/mods/Gunsmithing/Contents/mods/Gunsmithing/common/media/anims_X/Bob/Bob_MusketReload.glb';
const readStock = (name: string) => fs.readFileSync(path.join(ANIMS, `${name}.x`), 'latin1');

type Q = [number, number, number, number];
const mul = (l: Q, r: Q): Q => [
  l[0] * r[3] + l[3] * r[0] + l[1] * r[2] - l[2] * r[1],
  l[1] * r[3] + l[3] * r[1] + l[2] * r[0] - l[0] * r[2],
  l[2] * r[3] + l[3] * r[2] + l[0] * r[1] - l[1] * r[0],
  l[3] * r[3] - l[0] * r[0] - l[1] * r[1] - l[2] * r[2],
];
const inv = (q: Q): Q => [-q[0], -q[1], -q[2], q[3]];
const rot = (q: Q, v: number[]) => { const r = mul(mul(q, [v[0], v[1], v[2], 0]), inv(q)); return [r[0], r[1], r[2]]; };
const M: Q = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
const MI = inv(M);

function readGlb(bytes: Uint8Array) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jl = dv.getUint32(12, true), json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jl)));
  const binStart = 20 + jl + 8;
  const acc = (i: number): Float32Array => {
    const a = json.accessors[i], v = json.bufferViews[a.bufferView], n = ({ SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 } as Record<string, number>)[a.type];
    const off = binStart + (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    return new Float32Array(bytes.slice(off, off + a.count * n * 4).buffer);
  };
  return { json, acc };
}

function gameDecodeError(text: string, glb: Uint8Array) {
  const x = parseXClip(text);
  const { json, acc } = readGlb(glb);
  const frames = x.frames.filter((f) => !f.mesh), byName = new Map(frames.map((f) => [f.name, f]));
  const parentOf = (n: string) => {
    if (n === 'Dummy01') return null;
    const f = byName.get(n)!, p = f.parent >= 0 ? x.frames[f.parent].name : null;
    return p && byName.has(p) ? p : 'Dummy01';
  };
  const anim = json.animations[0];
  const keyed = new Set<string>(anim.channels.map((c: { target: { node: number } }) => json.nodes[c.target.node].name));
  let r = 0, t = 0, s = 0, keys = 0, timing = 0;
  for (const c of anim.channels) {
    const node = json.nodes[c.target.node].name as string, sampler = anim.samplers[c.sampler];
    const times = acc(sampler.input), vals = acc(sampler.output), src = x.nodes.get(node)!;
    const p = parentOf(node), adjusted = p === 'Dummy01' || (!!p && keyed.has(p));
    for (let k = 0; k < times.length; k++) {
      keys++;
      if (c.target.path === 'rotation') {
        let q: Q = [-vals[k * 4], -vals[k * 4 + 1], vals[k * 4 + 2], vals[k * 4 + 3]];
        if (adjusted) q = mul(MI, q);
        q = mul(q, M);
        const f = src.r!.vals[k], fn = Math.hypot(...f), want: Q = [-f[1] / fn, -f[2] / fn, -f[3] / fn, f[0] / fn];
        r = Math.max(r, 1 - Math.abs(q[0] * want[0] + q[1] * want[1] + q[2] * want[2] + q[3] * want[3]));
        timing = Math.max(timing, Math.abs(times[k] * x.tps - src.r!.ticks[k]));
      } else if (c.target.path === 'translation') {
        let v = [vals[k * 3] * 0.01, vals[k * 3 + 1] * 0.01, -vals[k * 3 + 2] * 0.01];
        if (adjusted && !node.startsWith('Translation_Data')) v = rot(MI, v);
        const f = src.t!.vals[k];
        t = Math.max(t, Math.hypot(v[0] - f[0], v[1] - f[1], v[2] - f[2]));
      } else {
        const f = src.s!.vals[k];
        s = Math.max(s, ...[0, 1, 2].map((i) => Math.abs(vals[k * 3 + i] - f[i])));
      }
    }
  }
  const missing = [...x.nodes].filter(([n, k]) => (k.r || k.t || k.s) && !keyed.has(n)).map(([n]) => n);
  return { r, t, s, keys, timing, missing, name: anim.name as string };
}

const clipOf = (animName: string, baseClip: string, source: Partial<Extract<ClipDef['source'], { kind: 'baseDelta' }>>): ClipDef => ({
  id: animName, animName, lengthSeconds: 2, events: [],
  source: { kind: 'baseDelta', baseClip, baseFrom: 'vanilla', deltas: {}, order: 'XYZ', mode: 'post', ...source },
});

const posed = (end: number) => ({
  Bip01_L_UpperArm: [
    { tick: 0, rot: [0, 0, 0], pos: [0, 0, 0] },
    { tick: Math.round(end / 2), rot: [0, 0, 40], pos: [0, 0, 0] },
    { tick: end, rot: [0, 0, 0], pos: [0, 0, 0] },
  ],
}) as never;

function expectSameInGame(text: string, animName: string) {
  const e = gameDecodeError(text, xClipToGlb(text, animName));
  expect(e.name).toBe(animName);
  expect(e.keys).toBeGreaterThan(100);
  expect(e.missing).toEqual([]);
  expect(e.timing).toBeLessThan(0.5);
  expect(e.r).toBeLessThan(1e-6);
  expect(e.t).toBeLessThan(1e-5);
  expect(e.s).toBeLessThan(1e-6);
}

describe.runIf(fs.existsSync(ANIMS))('the glb a baked clip ships as', () => {
  it('plays a stock base with a held arm edit exactly as its .x would', () => {
    const baked = bakeClip(clipOf('Bob_GW_Shotgun', 'Bob_Reload_Shotgun_Load', {
      deltas: { Bip01_R_UpperArm: { rot: [6, 0, 0], pos: [0, 0, 0] } },
    }), readStock('Bob_Reload_Shotgun_Load'));
    expectSameInGame(baked.text, baked.animName);
  });

  it('plays a cleaned base with a keyed pose exactly as its .x would', () => {
    const cleaned = cleanBaseClip('Bob_Reload_Rifle_Load', readStock('Bob_Reload_Rifle_Load'));
    const end = Math.round(2 * 4800);
    const baked = bakeClip(clipOf('Bob_GW_Rifle', cleaned.cleanClip, { keyframes: posed(end) }), cleaned.text);
    expectSameInGame(baked.text, baked.animName);
  });

  it.runIf(fs.existsSync(AUTHORED))('plays a posed Blender reload exactly as its .x would', () => {
    const base = authoredBaseText('Bob_MusketReload', { assetId: 'a', format: 'glb', propFix: false } as never, new Uint8Array(fs.readFileSync(AUTHORED)));
    const baked = bakeClip(clipOf('Bob_GW_Musket', 'Bob_MusketReload', { baseFrom: 'authored', keyframes: posed(4800) }), base);
    expectSameInGame(baked.text, baked.animName);
  });
});
