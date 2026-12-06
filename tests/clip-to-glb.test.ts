import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildStageClip } from '../src/platform/build-clip';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch } from '@core/model/patch';
import { bakeClip } from '@core/anim/bake';
import { clipTickSpan } from '@core/anim/xedit';
import type { ClipDef } from '@core/model/project';
import { createMeshConverter } from '@core/assets/mesh-converter.js';
import { cachedBytes } from '../src/platform/asset-store';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const haveInstall = fs.existsSync(ANIMS);

const readStock = async (name: string): Promise<string | null> => {
  const f = path.join(ANIMS, `${name}.x`);
  return fs.existsSync(f) ? fs.readFileSync(f, 'latin1') : null;
};

const converter = createMeshConverter();

async function bakedClipBytes(): Promise<{ text: string; seconds: number; animName: string }> {
  let p = emptyProject({ modId: 'PreviewPack', name: 'Preview Pack' });
  const gun = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'AK 74' });
  p = applyPatch(p, addGunPatch(gun, p)).next;

  const built = await buildStageClip(p, gun.fullType, 'load', readStock);
  p = applyPatch(p, built.patch).next;

  const clip = p.anims.clips[built.clipId];
  const rec = Object.values(p.assets.records).find((r) => r.kind === 'clip')!;
  const base = new TextDecoder('latin1').decode(cachedBytes(rec.sha256)!);
  const baked = bakeClip(clip, base);
  return { text: baked.text, seconds: clip.lengthSeconds, animName: clip.animName };
}

async function keyedClipBytes(bone = 'Bip01_R_UpperArm'): Promise<{ text: string; seconds: number }> {
  let p = emptyProject({ modId: 'PreviewPack', name: 'Preview Pack' });
  const gun = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'AK 74' });
  p = applyPatch(p, addGunPatch(gun, p)).next;

  const built = await buildStageClip(p, gun.fullType, 'load', readStock);
  p = applyPatch(p, built.patch).next;

  const clip = p.anims.clips[built.clipId];
  const rec = Object.values(p.assets.records).find((r) => r.kind === 'clip')!;
  const base = new TextDecoder('latin1').decode(cachedBytes(rec.sha256)!);

  const [lo, hi] = clipTickSpan(base, clip.source.kind === 'baseDelta' ? clip.source.baseClip : null);
  const keyed: ClipDef = {
    ...clip,
    source: {
      ...(clip.source as Extract<ClipDef['source'], { kind: 'baseDelta' }>),
      keyframes: {
        [bone]: [
          { tick: lo, rot: [0, 0, 0], pos: [0, 0, 0] },
          { tick: Math.round((lo + hi) / 2) + 7, rot: [20, 0, 0], pos: [0, 0, 0] },
          { tick: hi, rot: [0, 0, 0], pos: [0, 0, 0] },
        ],
      },
    },
  };
  const baked = bakeClip(keyed, base);
  return { text: baked.text, seconds: clip.lengthSeconds };
}

describe.skipIf(!haveInstall)('a baked clip through the converter', () => {
  it('comes out with an animation on it', async () => {
    const { text } = await bakedClipBytes();
    const glb = await converter.convertToGlb(new TextEncoder().encode(text), 'x');
    expect(glb.length).toBeGreaterThan(1000);

    const json = glbJson(glb);
    expect(json.animations?.length ?? 0).toBeGreaterThan(0);
  });

  it('keeps the length the pack registers, so the preview and the action agree', async () => {
    const { text, seconds } = await bakedClipBytes();
    const glb = await converter.convertToGlb(new TextEncoder().encode(text), 'x');
    const json = glbJson(glb);

    const duration = Math.max(...(json.animations as Anim[]).flatMap((anim) =>
      anim.samplers.map((sm) => (json.accessors as Accessor[])[sm.input].max?.[0] ?? 0)));
    expect(duration).toBeGreaterThan(0);
    expect(duration).toBeCloseTo(seconds, 1);
  });

  it('carries the hand bones the gun and the props hang off', async () => {
    const { text } = await bakedClipBytes();
    const glb = await converter.convertToGlb(new TextEncoder().encode(text), 'x');
    const names = new Set((glbJson(glb).nodes ?? []).map((n: { name?: string }) => n.name));
    expect(names.has('Bip01_Prop1')).toBe(true);
    expect(names.has('Bip01_Prop2')).toBe(true);
  });

  it('still converts when a bone was edited over TIME, not just offset', async () => {
    const { text, seconds } = await keyedClipBytes();
    const glb = await converter.convertToGlb(new TextEncoder().encode(text), 'x');
    const json = glbJson(glb);
    expect(json.animations?.length ?? 0).toBeGreaterThan(0);

    const duration = Math.max(...(json.animations as Anim[]).flatMap((anim) =>
      anim.samplers.map((sm) => (json.accessors as Accessor[])[sm.input].max?.[0] ?? 0)));
    expect(duration).toBeCloseTo(seconds, 1);
  });

  it('and the edited bone really does move differently from the unedited clip', async () => {
    const bone = 'Bip01_R_UpperArm';
    const plain = await bakedClipBytes();
    const keyed = await keyedClipBytes(bone);

    const rotOf = async (text: string): Promise<number[]> => {
      const glb = await converter.convertToGlb(new TextEncoder().encode(text), 'x');
      const json = glbJson(glb);
      const node = (json.nodes ?? []).findIndex((n: { name?: string }) => n.name === bone);
      expect(node).toBeGreaterThanOrEqual(0);
      const ch = (json.animations as Anim[])[0].channels.find((c) => c.target.node === node && c.target.path === 'rotation');
      expect(ch).toBeDefined();
      const acc = (json.accessors as Accessor[])[(json.animations as Anim[])[0].samplers[ch!.sampler].output];
      return acc.max ?? [];
    };

    const a = await rotOf(plain.text);
    const b = await rotOf(keyed.text);
    expect(a.length).toBeGreaterThan(0);
    expect(Math.max(...a.map((v, i) => Math.abs(v - (b[i] ?? 0))))).toBeGreaterThan(1e-4);
  });

  it('survives the despiking, which rewrites the very tracks the props hang off', async () => {
    const { text } = await bakedClipBytes();
    const glb = await converter.convertToGlb(new TextEncoder().encode(text), 'x');
    const json = glbJson(glb);
    const propNode = (json.nodes ?? []).findIndex((n: { name?: string }) => n.name === 'Bip01_Prop2');
    const animated = (json.animations ?? []).some((a: { channels: Array<{ target: { node: number } }> }) =>
      a.channels.some((c) => c.target.node === propNode));
    expect(animated).toBe(true);
  });
});

interface Accessor { max?: number[]; type?: string }
interface Anim {
  samplers: Array<{ input: number; output: number }>;
  channels: Array<{ sampler: number; target: { node: number; path?: string } }>;
}

function glbJson(glb: Uint8Array): Record<string, unknown[] | undefined> & Record<string, never[]> {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const len = dv.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + len)));
}
