import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { createMeshConverter } from '@core/assets/mesh-converter.js';
import { loadGlb } from '@core/anim/glb-edit';
import { bakeClip } from '@core/anim/bake';
import { cleanBaseClip } from '@core/anim/clean-base';
import type { ClipDef } from '@core/model/project';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = `${INSTALL}/media/anims_X/Bob`;
const have = fs.existsSync(ANIMS);
const converter = createMeshConverter();
const read = (n: string) => new TextDecoder('latin1').decode(fs.readFileSync(`${ANIMS}/${n}.x`));

function inspect(glb: Uint8Array) {
  const g = loadGlb(glb).gltf as {
    nodes?: Array<{ name?: string }>;
    animations?: Array<{ name?: string; channels: Array<{ target: { node: number; path: string } }> }>;
  };
  const nodes = (g.nodes ?? []).map((n) => n.name ?? '(unnamed)');
  return (g.animations ?? []).map((a) => ({
    name: a.name ?? '(unnamed)',
    channels: a.channels.length,
    nodes: [...new Set(a.channels.map((c) => nodes[c.target.node] ?? '?'))],
  }));
}

function translationOf(glb: Uint8Array, nodeName: string) {
  const file = loadGlb(glb);
  const g = file.gltf as {
    nodes?: Array<{ name?: string; translation?: number[] }>;
    animations?: Array<{ channels: Array<{ target: { node: number; path: string }; sampler: number }>; samplers: Array<{ output: number }> }>;
    accessors?: Array<{ count: number; type: string; componentType: number; bufferView?: number; byteOffset?: number }>;
    bufferViews?: Array<{ buffer: number; byteOffset?: number; byteLength: number }>;
  };
  const idx = (g.nodes ?? []).findIndex((n) => n.name === nodeName);
  if (idx < 0) return null;
  const rest = g.nodes?.[idx]?.translation ?? [0, 0, 0];
  const anim = g.animations?.[0];
  const ch = anim?.channels.find((c) => c.target.node === idx && c.target.path === 'translation');
  if (!ch || !anim) return { rest, first: null as number[] | null };
  const acc = g.accessors?.[anim.samplers[ch.sampler].output];
  if (!acc || acc.bufferView == null) return { rest, first: null };
  const bv = g.bufferViews?.[acc.bufferView];
  if (!bv) return { rest, first: null };
  const bin = file.bin as Uint8Array;
  const off = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const dv = new DataView(bin.buffer, bin.byteOffset + off, 12);
  return { rest, first: [dv.getFloat32(0, true), dv.getFloat32(4, true), dv.getFloat32(8, true)] };
}

async function built(stock: string) {
  const cleaned = cleanBaseClip(stock, read(stock));
  const clip = {
    id: 'c', animName: `Bob_Probe_${stock}`, lengthSeconds: 1, events: [],
    source: { kind: 'baseDelta', baseClip: cleaned.cleanClip, baseFrom: 'cleanBase', deltas: {}, order: 'XYZ', mode: 'post' },
  } as unknown as ClipDef;
  const baked = bakeClip(clip, cleaned.text);
  const glb = await converter.convertToGlb(new TextEncoder().encode(baked.text), 'x');
  return {
    anims: inspect(glb), despiked: cleaned.despiked, cleanName: cleaned.cleanClip,
    prop1: translationOf(glb, 'Bip01_Prop1'),
    rhand: translationOf(glb, 'Bip01_R_Hand'),
  };
}

describe.skipIf(!have)('the clip that renders wrong vs the one that renders right', () => {
  it.each(['Bob_IdleRifle', 'Bob_Reload_Rifle_Load'])('%s: what the viewport is handed', async (stock) => {
    const b = await built(stock);
    console.log(`\n== ${stock}  (clean name ${b.cleanName}, despiked ${b.despiked})`);
    console.log(`   animations in the glb: ${b.anims.length}  [${b.anims.map((a) => a.name).join(', ')}]`);
    for (const a of b.anims) {
      const props = a.nodes.filter((n) => /Prop/i.test(n));
      const hands = a.nodes.filter((n) => /Hand|Forearm|UpperArm/i.test(n));
      console.log(`   "${a.name}": ${a.channels} channels over ${a.nodes.length} nodes`);
      console.log(`      props: [${props.join(', ')}]`);
      console.log(`      arms:  ${hands.length} (${hands.slice(0, 6).join(', ')})`);
    }
    console.log(`   Prop1 rest [${b.prop1?.rest.map((n)=>n.toFixed(2)).join(', ')}] first key [${b.prop1?.first?.map((n)=>n.toFixed(2)).join(', ') ?? 'none'}]`);
    console.log(`   R_Hand rest [${b.rhand?.rest.map((n)=>n.toFixed(2)).join(', ')}] first key [${b.rhand?.first?.map((n)=>n.toFixed(2)).join(', ') ?? 'none'}]`);
    if (false) {
    }
    expect(b.anims.length).toBeGreaterThan(0);
  }, 240000);
});
