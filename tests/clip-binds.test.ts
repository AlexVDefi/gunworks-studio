import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { createMeshConverter } from '@core/assets/mesh-converter.js';
import { loadGlb } from '@core/anim/glb-edit';
import { bakeClip } from '@core/anim/bake';
import type { ClipDef } from '@core/model/project';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const have = fs.existsSync(`${INSTALL}/media/models_X/Skinned/MaleBody.x`);
const converter = createMeshConverter();

function animatedNodes(glb: Uint8Array) {
  const g = loadGlb(glb).gltf as {
    nodes?: Array<{ name?: string }>;
    animations?: Array<{ name?: string; channels: Array<{ target: { node: number } }> }>;
  };
  const nodes = (g.nodes ?? []).map((n) => n.name ?? '(unnamed)');
  return {
    nodes,
    clips: (g.animations ?? []).map((a) => a.name ?? '(unnamed)'),
    animated: [...new Set((g.animations ?? []).flatMap((a) => a.channels.map((c) => nodes[c.target.node] ?? '?')))],
  };
}

describe.skipIf(!have)('the baked clip reaching the body', () => {
  it('still names bones the body has, after the bake', async () => {
    const bodyGlb = await converter.convertToGlb(
      new Uint8Array(fs.readFileSync(`${INSTALL}/media/models_X/Skinned/MaleBody.x`)), 'x');
    const bodySet = new Set(animatedNodes(bodyGlb).nodes);

    const dir = `${INSTALL}/media/anims_X/Bob`;
    const pick = fs.readdirSync(dir).find((f) => /reload.*rifle/i.test(f) && f.endsWith('.x'))!;
    const text = new TextDecoder('latin1').decode(fs.readFileSync(`${dir}/${pick}`));

    const clip = {
      id: 'c', name: pick.replace(/\.x$/, ''), animName: pick.replace(/\.x$/, ''),
      lengthSeconds: 1, events: [],
      source: { kind: 'baseDelta', baseClip: pick.replace(/\.x$/, ''), baseFrom: 'vanilla', deltas: {}, order: 'XYZ', mode: 'pre' },
    } as unknown as ClipDef;

    const baked = bakeClip(clip, text);
    const glb = await converter.convertToGlb(new TextEncoder().encode(baked.text), 'x');
    const out = animatedNodes(glb);
    const missing = out.animated.filter((t) => !bodySet.has(t));

    console.log(`baked clips in glb: [${out.clips.join(', ')}]`);
    console.log(`baked animated nodes: ${out.animated.length}, bound ${out.animated.length - missing.length}`);
    console.log('sample:', out.animated.slice(0, 6).join(', '));
    if (missing.length) console.log('missing:', missing.slice(0, 12).join(', '));

    expect(out.animated.length).toBeGreaterThan(0);
    expect(out.animated.length - missing.length).toBeGreaterThan(20);
  }, 180000);
});
