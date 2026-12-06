import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { bakeClip, bakedFileName, BakeError, requiredBaseClips, sampleBoneKeys } from '@core/anim/bake';
import { _internal as xeditInternals, qslerp } from '@core/anim/xedit';
import { cleanBaseClip } from '@core/anim/clean-base';
import { palmOffhandProp } from '@core/anim/palm-prop';
import type { ClipDef } from '@core/model/project';
import { planFiles } from '@core/emit/plan';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';

const dec = new TextDecoder();

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const haveInstall = fs.existsSync(ANIMS);
const readStock = (name: string) => fs.readFileSync(path.join(ANIMS, `${name}.x`), 'latin1');

const clipOf = (over: Partial<ClipDef> = {}, source: Partial<Extract<ClipDef['source'], { kind: 'baseDelta' }>> = {}): ClipDef => ({
  id: 'c1',
  animName: 'Bob_MyReload',
  lengthSeconds: 2,
  events: [],
  source: {
    kind: 'baseDelta',
    baseClip: 'Bob_Reload_Rifle_Load',
    baseFrom: 'vanilla',
    deltas: {},
    order: 'XYZ',
    mode: 'post',
    ...source,
  },
  ...over,
});

describe('refusing rather than dropping work', () => {
  it('uses the moving edit and not the flat one when a bone has both', () => {
    const clip = clipOf({ animName: 'Bob_Reload_Rifle_Load' }, {
      deltas: { Bip01_R_Hand: { rot: [5, 0, 0], pos: [0, 0, 0] } },
      keyframes: { Bip01_R_Hand: [{ tick: 0, rot: [0, 0, 0], pos: [0, 0, 0] }] },
    });
    const out = bakeClip(clip, 'x');
    expect(out.warnings.join(' ')).toMatch(/moving one is used/);
    const recs = out.bones.filter((b) => b.bone === 'Bip01_R_Hand');
    expect(recs).toHaveLength(1);
    expect(recs[0].keyed).toBe(true);
  });

  it('refuses an imported clip, which has no base to bake against', () => {
    const clip: ClipDef = {
      id: 'c', animName: 'Bob_X', lengthSeconds: 1, events: [],
      source: { kind: 'import', assetId: 'a', format: 'glb', propFix: true },
    };
    expect(() => bakeClip(clip, 'x')).toThrow(BakeError);
  });

  it('refuses a zero or negative length scale', () => {
    expect(() => bakeClip(clipOf({}, { lengthScale: 0 }), 'x')).toThrow(/zero length/);
  });
});

describe('sampleBoneKeys', () => {
  const keys = [
    { tick: 0, rot: [0, 0, 0] as [number, number, number], pos: [0, 0, 0] as [number, number, number] },
    { tick: 100, rot: [10, 0, 0] as [number, number, number], pos: [1, 0, 0] as [number, number, number] },
  ];

  it('interpolates between the keys the user placed', () => {
    expect(sampleBoneKeys(keys, 50).rot[0]).toBeCloseTo(5, 6);
    expect(sampleBoneKeys(keys, 50).pos[0]).toBeCloseTo(0.5, 6);
  });

  it('holds flat outside them rather than extrapolating', () => {
    expect(sampleBoneKeys(keys, -500).rot[0]).toBe(0);
    expect(sampleBoneKeys(keys, 99999).rot[0]).toBe(10);
  });
});

describe('requiredBaseClips', () => {
  it('dedupes and sorts, so four stages on one base read it once', () => {
    const clips: Record<string, ClipDef> = {
      a: clipOf({ id: 'a' }),
      b: clipOf({ id: 'b' }),
      c: clipOf({ id: 'c' }, { baseClip: 'Bob_Reload_Rifle_Rack' }),
    };
    expect(requiredBaseClips(clips)).toEqual(['Bob_Reload_Rifle_Load', 'Bob_Reload_Rifle_Rack']);
  });

  it('ignores imported clips, which need nothing from the install', () => {
    const clips: Record<string, ClipDef> = {
      a: { id: 'a', animName: 'X', lengthSeconds: 1, events: [], source: { kind: 'import', assetId: 'z', format: 'glb', propFix: true } },
    };
    expect(requiredBaseClips(clips)).toEqual([]);
  });
});

describe('naming', () => {
  it('names the file after the animation, which is how the engine finds it', () => {
    expect(bakedFileName(clipOf())).toBe('Bob_MyReload.glb');
  });
});

describe.skipIf(!haveInstall)('on a real vanilla clip', () => {
  const base = () => readStock('Bob_Reload_Rifle_Load');

  it('renames the set, so the baked clip does not collide with vanilla', () => {
    const out = bakeClip(clipOf(), base());
    expect(out.text).toContain('AnimationSet Bob_MyReload');
    expect(out.text).not.toMatch(/AnimationSet Bob_Reload_Rifle_Load\s*\{/);
    expect(out.animName).toBe('Bob_MyReload');
  });

  it('rotates the bone it was told to and reports how many keys moved', () => {
    const out = bakeClip(clipOf({}, { deltas: { Bip01_R_UpperArm: { rot: [10, 0, 0], pos: [0, 0, 0] } } }), base());
    const rec = out.bones.find((b) => b.bone === 'Bip01_R_UpperArm')!;
    expect(rec.rotKeys).toBeGreaterThan(0);
    expect(rec.skipped).toBeUndefined();
    expect(out.text).not.toBe(base());
  });

  it('warns rather than failing when a bone is not animated by this clip', () => {
    const out = bakeClip(clipOf({}, { deltas: { NotABone: { rot: [10, 0, 0], pos: [0, 0, 0] } } }), base());
    expect(out.warnings.join(' ')).toMatch(/NotABone/);
    expect(out.text).toContain('AnimationSet Bob_MyReload');
  });

  it('changes nothing but the name and the off-hand socket when there is nothing to bake', () => {
    const out = bakeClip(clipOf(), base());
    const stripName = (t: string) => t.replace(/Bob_MyReload|Bob_Reload_Rifle_Load/g, 'SET');
    expect(stripName(out.text)).toBe(stripName(palmOffhandProp(base(), 'Bob_Reload_Rifle_Load').text));
  });

  it('bakes on top of a cleaned base, which is what a real pack ships', () => {
    const cleaned = cleanBaseClip('Bob_Reload_Rifle_Load', base());
    const clip = clipOf({ animName: 'Bob_GateRifle' }, {
      baseClip: cleaned.cleanClip,
      baseFrom: 'cleanBase',
      deltas: { Bip01_R_UpperArm: { rot: [4, 0, 0], pos: [0, 0, 0] } },
    });
    const out = bakeClip(clip, cleaned.text);
    expect(out.text).toContain('AnimationSet Bob_GateRifle');
    expect(out.bones[0].rotKeys).toBeGreaterThan(0);
  });

  const sampleAt = (keys: Array<[number, number[]]>, tick: number): number[] => {
    if (tick <= keys[0][0]) return keys[0][1];
    if (tick >= keys[keys.length - 1][0]) return keys[keys.length - 1][1];
    for (let i = 0; i < keys.length - 1; i++) {
      const [ta, va] = keys[i];
      const [tb, vb] = keys[i + 1];
      if (ta <= tick && tick <= tb) {
        return qslerp(va as [number, number, number, number], vb as [number, number, number, number], tb > ta ? (tick - ta) / (tb - ta) : 0);
      }
    }
    return keys[keys.length - 1][1];
  };

  const rotKeysOf = (text: string, bone: string): Array<[number, number[]]> => {
    const { iterBoneKeyBlocks, parseBodyKeys, R_KEY_FULL_SRC } = xeditInternals;
    const [bs, be] = iterBoneKeyBlocks(text, [0, text.length], bone, 'R').next().value as [number, number];
    return parseBodyKeys(text.slice(bs, be), R_KEY_FULL_SRC);
  };

  it('bakes a MOVING edit that differs across the clip', () => {
    const bone = 'Bip01_R_UpperArm';
    const before = rotKeysOf(base(), bone);
    const first = before[0][0];
    const last = before[before.length - 1][0];
    const i = Math.floor(before.length / 2);
    const have = new Set(before.map(([t]) => t));
    let mid = Math.round((before[i][0] + before[i + 1][0]) / 2);
    while (have.has(mid) && mid < before[i + 1][0]) mid++;

    const out = bakeClip(clipOf({}, {
      keyframes: {
        [bone]: [
          { tick: first, rot: [0, 0, 0], pos: [0, 0, 0] },
          { tick: mid, rot: [25, 0, 0], pos: [0, 0, 0] },
          { tick: last, rot: [0, 0, 0], pos: [0, 0, 0] },
        ],
      },
    }), base());

    const rec = out.bones.find((b) => b.bone === bone)!;
    expect(rec.keyed).toBe(true);
    expect(rec.skipped).toBeUndefined();

    const after = rotKeysOf(out.text, bone);
    const at = (keys: Array<[number, number[]]>, tick: number) => keys.find(([t]) => t === tick)?.[1];
    const dist = (a?: number[], b?: number[]) => (a && b ? Math.max(...a.map((v, i) => Math.abs(v - b[i]))) : Infinity);

    expect(at(after, mid)).toBeDefined();
    expect(rec.inserted).toBeGreaterThan(0);

    expect(dist(at(after, first), at(before, first))).toBeLessThan(1e-6);
    expect(dist(at(after, last), at(before, last))).toBeLessThan(1e-6);
    expect(dist(at(after, mid), sampleAt(before, mid))).toBeGreaterThan(0.05);
  });

  it('keeps the declared key count in step with the keys it wrote', () => {
    const bone = 'Bip01_R_UpperArm';
    const keys = rotKeysOf(base(), bone);
    const mid = Math.round((keys[0][0] + keys[keys.length - 1][0]) / 2);
    const out = bakeClip(clipOf({}, {
      keyframes: { [bone]: [{ tick: mid, rot: [10, 0, 0], pos: [0, 0, 0] }] },
    }), base());

    const { iterBoneKeyBlocks, parseBodyKeys, R_KEY_FULL_SRC, BODY_HEAD_RE } = xeditInternals;
    for (const [bs, be] of iterBoneKeyBlocks(out.text, [0, out.text.length], bone, 'R')) {
      const body = out.text.slice(bs, be);
      expect(parseBodyKeys(body, R_KEY_FULL_SRC).length).toBe(Number(BODY_HEAD_RE.exec(body)![4]));
    }
  });

  it('moves a bone over time in position too', () => {
    const bone = 'Bip01_R_UpperArm';
    const out = bakeClip(clipOf({}, {
      keyframes: { [bone]: [
        { tick: 0, rot: [0, 0, 0], pos: [0, 0, 0] },
        { tick: 2400, rot: [0, 0, 0], pos: [0.05, 0, 0] },
      ] },
    }), base());
    const rec = out.bones.find((b) => b.bone === bone)!;
    expect(rec.posKeys).toBeGreaterThan(0);
    expect(out.text).not.toBe(base());
  });

  it('applies the length scale after the deltas, not before', () => {
    const withScale = bakeClip(
      clipOf({}, { deltas: { Bip01_R_UpperArm: { rot: [8, 0, 0], pos: [0, 0, 0] } }, lengthScale: 1.5 }),
      base(),
    );
    expect(withScale.bones[0].rotKeys).toBeGreaterThan(0);
    expect(withScale.text).toContain('AnimationSet Bob_MyReload');
  });

  it('produces something the .x reader can still parse', () => {
    const out = bakeClip(clipOf({}, { deltas: { Bip01_R_UpperArm: { rot: [10, 0, 0], pos: [0, 0, 0] } } }), base());
    const palmed = palmOffhandProp(base(), 'Bob_Reload_Rifle_Load').text;
    const lines = (t: string) => t.split(String.fromCharCode(10)).length;
    expect(lines(out.text)).toBe(lines(palmed));
    const balance = (t: string) => (t.match(/\{/g) ?? []).length - (t.match(/\}/g) ?? []).length;
    expect(balance(out.text)).toBe(balance(base()));
  });
});

describe.skipIf(!haveInstall)('a clip through the export', () => {
  const built = () => {
    let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns' });
    const g = gunFromRecipe(recipeById('pump-shotgun')!, p, { displayName: 'Trench Gun' });
    p = applyPatch(p, addGunPatch(g, p)).next;
    p = applyPatch(p, setPath('clips', ['anims', 'clips'], {
      c1: {
        id: 'c1', animName: 'Bob_TrenchGun', lengthSeconds: 2,
        source: {
          kind: 'baseDelta', baseClip: 'Bob_Reload_Shotgun_Load', baseFrom: 'vanilla',
          deltas: { Bip01_R_UpperArm: { rot: [6, 0, 0], pos: [0, 0, 0] } },
          order: 'XYZ', mode: 'post',
        },
        events: [{ event: 'gwSetProp', timePc: 0.4, value: 'TestGuns.Shell' }],
      },
    })).next;
    const base = p.gunworks.weapons[g.fullType].reload[0];
    p = applyPatch(p, setPath('stages', ['gunworks', 'weapons', g.fullType, 'reload'], [{
      ...base, animId: 'TrenchGun', stages: { load: { clipId: 'c1', blendTime: 0.2, clipLength: 2 } },
    }])).next;
    return p;
  };

  it('writes the baked clip beside its node', () => {
    const { files } = planFiles(built(), { baseClips: (n) => readStock(n) });
    const clip = files.find((f) => f.path.endsWith('anims_X/Bob/Bob_TrenchGun.glb'));
    const node = files.find((f) => f.path.endsWith('TrenchGun_Load.xml'));
    expect(clip).toBeTruthy();
    expect(dec.decode(clip!.bytes.subarray(0, 4))).toBe('glTF');
    const jsonLen = new DataView(clip!.bytes.buffer, clip!.bytes.byteOffset).getUint32(12, true);
    expect(JSON.parse(dec.decode(clip!.bytes.subarray(20, 20 + jsonLen))).animations[0].name).toBe('Bob_TrenchGun');
    expect(node).toBeTruthy();
    expect(dec.decode(node!.bytes)).toContain('<m_AnimName>Bob_TrenchGun</m_AnimName>');
  });

  it('reports rather than shipping a silent T-pose when the base is unreachable', () => {
    const { files, notes } = planFiles(built());
    expect(files.some((f) => f.path.includes('anims_X'))).toBe(false);
    const note = notes.find((n) => n.includes('Bob_TrenchGun'));
    expect(note).toBeTruthy();
    expect(note).toMatch(/T-pose/);
  });

  it('blames the pack, not the game folder', () => {
    const a = planFiles(built()).notes.join(' ');
    const b = planFiles(built(), { baseClips: () => null }).notes.join(' ');
    for (const notes of [a, b]) {
      expect(notes).toMatch(/missing from this project/);
      expect(notes).not.toMatch(/install/i);
      expect(notes).not.toMatch(/game folder/i);
    }
  });

  it('does not ship a clip no stage uses', () => {
    let p = built();
    p = applyPatch(p, setPath('orphan', ['anims', 'clips', 'c2'], {
      id: 'c2', animName: 'Bob_Orphan', lengthSeconds: 1, events: [],
      source: { kind: 'baseDelta', baseClip: 'Bob_Reload_Shotgun_Load', baseFrom: 'vanilla', deltas: {}, order: 'XYZ', mode: 'post' },
    })).next;
    const { files } = planFiles(p, { baseClips: (n) => readStock(n) });
    expect(files.some((f) => f.path.includes('Bob_Orphan'))).toBe(false);
  });
});
