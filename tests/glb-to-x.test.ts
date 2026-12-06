import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { glbToX } from '@core/anim/glb-to-x';
import { authoredBaseText } from '@core/anim/authored-base';
import { propRelative } from '@core/anim/palm-prop';
import { bakeClip } from '@core/anim/bake';
import { _internal } from '@core/anim/xedit';
import { createMeshConverter } from '@core/assets/mesh-converter.js';
import type { ClipDef } from '@core/model/project';

const GLB = 'C:/dev/ZomboidDecompiler/mods/Gunsmithing/common/media/anims_X/Bob/Bob_MusketReload.glb';
const FBX = 'c:/dev/mods/AnimatedReloads/common/media/anims_X/Bob/Bob_Bren_Load.fbx';
const IDLE = 'D:/Games/Steam/steamapps/common/ProjectZomboid/media/anims_X/Bob/Bob_Idle.x';

const firstKey = (text: string, set: string, bone: string, letter: 'R' | 'T') => {
  const span = text.indexOf(`AnimationSet ${set}`);
  const [a, b] = [..._internal.iterBoneKeyBlocks(text, [span, text.length], bone, letter)][0];
  return _internal.parseBodyKeys(text.slice(a, b), letter === 'R' ? _internal.R_KEY_FULL_SRC : _internal.T_KEY_FULL_SRC)[0][1];
};
const near = (a: number[], b: number[], eps = 2e-3) => a.every((v, i) => Math.abs(v - b[i]) < eps);
const at = (text: string, set: string, bone: string, tick: number) => propRelative(text, set, 'Dummy01', bone, tick).pos;

function standsUp(text: string, set: string, tick: number) {
  const z = (b: string) => at(text, set, b, tick)[2];
  expect(z('Bip01_Head')).toBeGreaterThan(z('Bip01_Pelvis'));
  expect(z('Bip01_Pelvis')).toBeGreaterThan(z('Bip01_L_Foot'));
  expect(at(text, set, 'Bip01_L_Foot', tick)[0]).toBeGreaterThan(at(text, set, 'Bip01_R_Foot', tick)[0]);
}

describe.runIf(fs.existsSync(GLB) && fs.existsSync(IDLE))('turning a Blender .glb reload into a PZ .x', () => {
  const x = glbToX(new Uint8Array(fs.readFileSync(GLB)), 'Bob_Musket');
  const idle = fs.readFileSync(IDLE, 'latin1');

  it('lands on the keys the game itself uses for the same skeleton', () => {
    expect(near(firstKey(x.text, 'Bob_Musket', 'Dummy01', 'R'), firstKey(idle, 'Bob_Idle', 'Dummy01', 'R'))).toBe(true);
    expect(near(firstKey(x.text, 'Bob_Musket', 'Bip01', 'R'), firstKey(idle, 'Bob_Idle', 'Bip01', 'R'))).toBe(true);
    expect(x.seconds).toBeCloseTo(26.333, 2);
    expect(x.bones).toBeGreaterThan(30);
  });

  it('stands the character up the right way round, all the way through', () => {
    for (const s of [0, 6, 13, 20, 26]) standsUp(x.text, 'Bob_Musket', s * 4800);
  });

  it('can be posed: an edit on the converted clip bakes into it', () => {
    const base = authoredBaseText('Bob_Musket', { assetId: 'a', format: 'glb', propFix: false }, new Uint8Array(fs.readFileSync(GLB)));
    const clip = {
      id: 'c', animName: 'Bob_Musket', lengthSeconds: x.seconds, events: [],
      source: {
        kind: 'baseDelta', baseClip: 'Bob_Musket', baseFrom: 'authored', order: 'XYZ', mode: 'post', deltas: {},
        keyframes: { Bip01_L_UpperArm: [{ tick: 0, rot: [0, 0, 30], pos: [0, 0, 0] }, { tick: 126400, rot: [0, 0, 30], pos: [0, 0, 0] }] },
      },
    } as unknown as ClipDef;
    const baked = bakeClip(clip, base);
    const t = 13 * 4800;
    const moved = Math.hypot(...at(baked.text, 'Bob_Musket', 'Bip01_L_Hand', t).map((v, i) => v - at(base, 'Bob_Musket', 'Bip01_L_Hand', t)[i]));
    expect(moved).toBeGreaterThan(0.05);
    expect(near(at(baked.text, 'Bob_Musket', 'Bip01_R_Hand', t), at(base, 'Bob_Musket', 'Bip01_R_Hand', t), 1e-4)).toBe(true);
  });

  it('uses every material it declares, or the game drops them all and refuses the clip', () => {
    for (const [, name] of x.text.matchAll(/^Material\s+(\S+)\s*\{/gm)) {
      expect(x.text).toContain(`{ ${name} }`);
    }
  });

  it('is a .x assimp can read back', async () => {
    const glb = await createMeshConverter().convertToGlb(new TextEncoder().encode(x.text), 'x');
    expect(glb.length).toBeGreaterThan(1000);
  }, 60_000);
});

describe.runIf(fs.existsSync(FBX))('an .fbx reload, through its glb', () => {
  it('stands up on the skeleton too', async () => {
    const glb = await createMeshConverter().convertToGlb(new Uint8Array(fs.readFileSync(FBX)), 'fbx');
    const x = glbToX(glb, 'Bob_Bren');
    expect(x.bones).toBeGreaterThan(20);
    standsUp(x.text, 'Bob_Bren', 0);
  }, 60_000);
});
