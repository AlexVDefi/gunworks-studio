import { describe, expect, it } from 'vitest';
import {
  applyPosTimeline, applyRotTimeline, eulerToQuat, qconj, qmul, qnorm, qslerp, _internal,
  type Quat,
} from '@core/anim/xedit';

const { iterBoneKeyBlocks, parseBodyKeys, R_KEY_FULL_SRC, T_KEY_FULL_SRC, BODY_HEAD_RE } = _internal as {
  iterBoneKeyBlocks: (t: string, span: [number, number], bone: string, letter: string) => Generator<[number, number]>;
  parseBodyKeys: (body: string, src: string) => [number, number[]][];
  R_KEY_FULL_SRC: string; T_KEY_FULL_SRC: string; BODY_HEAD_RE: RegExp;
};

const BONE = 'Bip01_R_UpperArm';
const SET = 'Test_Clip';
const eol = '\r\n';
const q0: Quat = [1, 0, 0, 0];
const q1 = eulerToQuat(0, 40, 0);
const f = (v: number) => v.toFixed(6);

const TEXT = [
  'xof 0303txt 0032', 'AnimTicksPerSecond  {', ' 4800;', '}',
  `AnimationSet ${SET} {`, ' Animation {', `  { ${BONE} }`,
  '  AnimationKey R {', '   0;', '   2;',
  `   0;4;${f(q0[0])},${f(q0[1])},${f(q0[2])},${f(q0[3])};;,`,
  `   4800;4;${f(q1[0])},${f(q1[1])},${f(q1[2])},${f(q1[3])};;;`,
  '  }', '  AnimationKey T {', '   2;', '   2;',
  '   0;3;0.000000,0.000000,0.000000;;,',
  '   4800;3;1.000000,0.000000,0.000000;;;',
  '  }', ' }', '}', ''].join(eol);

const ticks = [0, 2400, 4800];
const rots: [number, number, number][] = [[0, 0, 0], [30, 0, 0], [0, 0, 0]];
const poss: [number, number, number][] = [[0, 0, 0], [0.1, 0, 0], [0, 0, 0]];

const lerpAt = (vals: [number, number, number][], tick: number): [number, number, number] => {
  if (tick <= ticks[0]) return vals[0];
  if (tick >= ticks[ticks.length - 1]) return vals[vals.length - 1];
  for (let i = 0; i < ticks.length - 1; i++) {
    if (ticks[i] <= tick && tick <= ticks[i + 1]) {
      const fr = (tick - ticks[i]) / (ticks[i + 1] - ticks[i]);
      return [0, 1, 2].map((c) => vals[i][c] + (vals[i + 1][c] - vals[i][c]) * fr) as [number, number, number];
    }
  }
  return vals[vals.length - 1];
};

const rot = applyRotTimeline(TEXT, BONE, (tk) => eulerToQuat(...lerpAt(rots, tk)), ticks, SET);
const pos = applyPosTimeline(rot.text, BONE, (tk) => lerpAt(poss, tk), ticks, SET);
const out = pos.text;

const firstBlock = (letter: string, src: string): Record<number, number[]> => {
  const [bs, be] = iterBoneKeyBlocks(out, [0, out.length], BONE, letter).next().value as [number, number];
  return Object.fromEntries(parseBodyKeys(out.slice(bs, be), src));
};

describe('xedit .x timeline surgery', () => {
  it('inserts a key at an authored time that the clip does not already have', () => {
    expect(rot.inserted).toBe(1);
    expect(rot.keys).toBe(3);
    expect(pos.inserted).toBe(1);
    expect(pos.keys).toBe(3);
  });

  it('rewrites the declared nKeys to match the keys actually written', () => {
    for (const [letter, src] of [['R', R_KEY_FULL_SRC], ['T', T_KEY_FULL_SRC]] as const) {
      for (const [bs, be] of iterBoneKeyBlocks(out, [0, out.length], BONE, letter)) {
        const body = out.slice(bs, be);
        const declared = parseInt(BODY_HEAD_RE.exec(body)![4], 10);
        expect(parseBodyKeys(body, src).length).toBe(declared);
      }
    }
  });

  it('reproduces the authored rotation delta at every key', () => {
    const baked = firstBlock('R', R_KEY_FULL_SRC);
    const base: Record<number, Quat> = { 0: q0, 2400: qslerp(q0, q1, 0.5), 4800: q1 };
    let worst = 0;
    for (const tick of ticks) {
      const recovered = qconj(qnorm(qmul(baked[tick] as Quat, qconj(base[tick]))));
      const want = eulerToQuat(...lerpAt(rots, tick));
      const dot = recovered[0] * want[0] + recovered[1] * want[1] + recovered[2] * want[2] + recovered[3] * want[3];
      worst = Math.max(worst, Math.abs(Math.abs(dot) - 1));
    }
    expect(worst).toBeLessThan(1e-5);
  });

  it("preserves the clip's own motion where the delta is zero", () => {
    const baked = firstBlock('R', R_KEY_FULL_SRC);
    const base: Record<number, Quat> = { 0: q0, 4800: q1 };
    for (const t of [0, 4800]) {
      const d = baked[t][0] * base[t][0] + baked[t][1] * base[t][1] + baked[t][2] * base[t][2] + baked[t][3] * base[t][3];
      expect(Math.abs(Math.abs(d) - 1)).toBeLessThan(1e-5);
    }
  });

  it('adds the translation delta on top of the clip, not instead of it', () => {
    const bakedT = firstBlock('T', T_KEY_FULL_SRC);
    expect(bakedT[2400][0]).toBeCloseTo(0.6, 5);
    expect(bakedT[4800][0]).toBeCloseTo(1.0, 5);
  });

  it('preserves CRLF line endings', () => {
    expect(out).toContain('\r\n');
    expect(out).not.toContain('\n\r');
  });
});
