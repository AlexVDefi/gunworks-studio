import { qnorm, type Quat, type Vec3, _internal } from './xedit';

const { iterBoneKeyBlocks, parseBodyKeys, rebuildKeyBody, sampleKeys, findSetSpan, slerpVals, lerp3, R_KEY_FULL_SRC, T_KEY_FULL_SRC } = _internal;

export const OFFHAND_PROP = 'Bip01_Prop2';
export const OFFHAND_BONE = 'Bip01_L_Hand';

export const PALM_GRIP: { pos: Vec3; rot: Quat } = {
  pos: [0.079191, 0.015998, 0.024099],
  rot: [0.010306, 0.997972, 0.040762, -0.047794],
};

type M4 = number[];

const ident = (): M4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function mul(a: M4, b: M4): M4 {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}

function invert(m: M4): M4 {
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m;
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  const d = 1 / det;
  return [
    (a11 * b11 - a12 * b10 + a13 * b09) * d, (a02 * b10 - a01 * b11 - a03 * b09) * d,
    (a31 * b05 - a32 * b04 + a33 * b03) * d, (a22 * b04 - a21 * b05 - a23 * b03) * d,
    (a12 * b08 - a10 * b11 - a13 * b07) * d, (a00 * b11 - a02 * b08 + a03 * b07) * d,
    (a32 * b02 - a30 * b05 - a33 * b01) * d, (a20 * b05 - a22 * b02 + a23 * b01) * d,
    (a10 * b10 - a11 * b08 + a13 * b06) * d, (a01 * b08 - a00 * b10 - a03 * b06) * d,
    (a30 * b04 - a31 * b02 + a33 * b00) * d, (a21 * b02 - a20 * b04 - a23 * b00) * d,
    (a11 * b07 - a10 * b09 - a12 * b06) * d, (a00 * b09 - a01 * b07 + a02 * b06) * d,
    (a31 * b01 - a30 * b03 - a32 * b00) * d, (a20 * b03 - a21 * b01 + a22 * b00) * d,
  ];
}

function compose(pos: Vec3, q: Quat, scale: Vec3 = [1, 1, 1]): M4 {
  const [w, x, y, z] = q;
  const [sx, sy, sz] = scale;
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    pos[0], pos[1], pos[2], 1,
  ];
}

function decompose(m: M4): { pos: Vec3; rot: Quat } {
  const len = (i: number) => Math.hypot(m[i], m[i + 1], m[i + 2]) || 1;
  const sx = len(0), sy = len(4), sz = len(8);
  const m00 = m[0] / sx, m10 = m[1] / sx, m20 = m[2] / sx;
  const m01 = m[4] / sy, m11 = m[5] / sy, m21 = m[6] / sy;
  const m02 = m[8] / sz, m12 = m[9] / sz, m22 = m[10] / sz;
  const tr = m00 + m11 + m22;
  let w: number, x: number, y: number, z: number;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    w = 0.25 / s; x = (m21 - m12) * s; y = (m02 - m20) * s; z = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    w = (m21 - m12) / s; x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    w = (m02 - m20) / s; x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s;
  }
  return { pos: [m[12], m[13], m[14]], rot: qnorm([w, x, y, z]) };
}

const fromFile = (v: number[]): Quat => qnorm([v[0], -v[1], -v[2], -v[3]]);
const toFile = (q: Quat): number[] => [q[0], -q[1], -q[2], -q[3]];

interface Frame { parent: string | null; rest: M4 }

export function parseFrames(text: string): Map<string, Frame> {
  const frames = new Map<string, Frame>();
  const stack: Array<string | null> = [];
  const re = /template\s+\w+\s*\{[^}]*\}|Frame\s+([A-Za-z0-9_.-]+)\s*\{|FrameTransformMatrix\s*\{([^}]*)\}|AnimationSet\s+\S+\s*\{|\{|\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[0].startsWith('template')) continue;
    if (m[0].startsWith('AnimationSet')) break;
    if (m[1]) {
      const parent = [...stack].reverse().find((s) => s !== null) ?? null;
      frames.set(m[1], { parent, rest: ident() });
      stack.push(m[1]);
    } else if (m[2] !== undefined) {
      const owner = [...stack].reverse().find((s) => s !== null);
      const nums = m[2].split(/[,;\s]+/).filter(Boolean).map(Number);
      if (owner && nums.length >= 16) frames.get(owner)!.rest = nums.slice(0, 16);
    } else if (m[0] === '{') stack.push(null);
    else stack.pop();
  }
  return frames;
}

type Keys = ReturnType<typeof parseBodyKeys>;

function trackOf(text: string, span: [number, number], bone: string, letter: string, src: string): Keys | null {
  for (const [a, b] of iterBoneKeyBlocks(text, span, bone, letter)) {
    const keys = parseBodyKeys(text.slice(a, b), src);
    if (keys.length) return keys;
  }
  return null;
}

function poser(text: string, setName: string | null) {
  const frames = parseFrames(text);
  const span = findSetSpan(text, setName);
  const tracks = new Map<string, { r: Keys | null; t: Keys | null; s: Keys | null }>();
  const track = (bone: string) => {
    let hit = tracks.get(bone);
    if (!hit) {
      hit = {
        r: trackOf(text, span, bone, 'R', R_KEY_FULL_SRC),
        t: trackOf(text, span, bone, 'T', T_KEY_FULL_SRC),
        s: trackOf(text, span, bone, 'S', T_KEY_FULL_SRC),
      };
      tracks.set(bone, hit);
    }
    return hit;
  };
  const local = (bone: string, tick: number): M4 => {
    const f = frames.get(bone)!;
    const { r, t, s } = track(bone);
    if (!r && !t) return f.rest;
    const rest = decompose(f.rest);
    const rot = r ? fromFile(sampleKeys(r, tick, slerpVals)) : rest.rot;
    const pos = t ? (sampleKeys(t, tick, lerp3) as Vec3) : rest.pos;
    const scale = s ? (sampleKeys(s, tick, lerp3) as Vec3) : undefined;
    return compose(pos, rot, scale);
  };
  let memoTick = NaN;
  let memo = new Map<string, M4>();
  const model = (bone: string, tick: number): M4 => {
    if (tick !== memoTick) { memoTick = tick; memo = new Map(); }
    const hit = memo.get(bone);
    if (hit) return hit;
    const f = frames.get(bone);
    if (!f) throw new Error(`no ${bone} in this skeleton`);
    const out = f.parent && frames.has(f.parent) ? mul(model(f.parent, tick), local(bone, tick)) : local(bone, tick);
    memo.set(bone, out);
    return out;
  };
  return { frames, span, track, model };
}

export function propRelative(text: string, setName: string | null, hand: string, prop: string, tick: number): { pos: Vec3; rot: Quat } {
  const p = poser(text, setName);
  return decompose(mul(invert(p.model(hand, tick)), p.model(prop, tick)));
}

export function offhandOnWrist(text: string, setName: string | null): boolean {
  const skeleton = parseFrames(text);
  if (!skeleton.has(OFFHAND_PROP) || !skeleton.has(OFFHAND_BONE)) return false;
  const p = poser(text, setName);
  const [lo, hi] = p.span;
  const ticks = [...new Set([...text.slice(lo, hi).matchAll(new RegExp(R_KEY_FULL_SRC, 'g'))].map((m) => parseInt(m[1], 10)))];
  if (!ticks.length) return true;
  const step = Math.max(1, Math.floor(ticks.length / 24));
  let wrist = 0, n = 0;
  for (let i = 0; i < ticks.length; i += step, n++) {
    const rel = mul(invert(p.model(OFFHAND_BONE, ticks[i])), p.model(OFFHAND_PROP, ticks[i]));
    if (Math.hypot(rel[12], rel[13], rel[14]) < 0.01) wrist++;
  }
  return wrist * 2 > n;
}

export interface PalmResult { text: string; keys: number; skipped?: string }

export function palmOffhandProp(text: string, setName: string | null, grip = PALM_GRIP): PalmResult {
  const skeleton = parseFrames(text);
  if (!skeleton.has(OFFHAND_PROP) || !skeleton.has(OFFHAND_BONE)) return { text, keys: 0, skipped: 'no off-hand socket in this skeleton' };
  const p = poser(text, setName);
  const prop = p.frames.get(OFFHAND_PROP)!;
  if (!prop.parent || !p.frames.has(prop.parent)) return { text, keys: 0, skipped: 'the off-hand socket has no parent bone' };

  const [lo, hi] = p.span;
  const seg = text.slice(lo, hi);
  const ticks = new Set<number>();
  for (const m of seg.matchAll(new RegExp(R_KEY_FULL_SRC, 'g'))) ticks.add(parseInt(m[1], 10));
  for (const m of seg.matchAll(new RegExp(T_KEY_FULL_SRC, 'g'))) ticks.add(parseInt(m[1], 10));
  const sorted = [...ticks].sort((a, b) => a - b);
  if (!sorted.length) return { text, keys: 0, skipped: 'the clip has no keys' };

  const grip4 = compose(grip.pos, grip.rot);
  const rKeys: Keys = [];
  const tKeys: Keys = [];
  for (const tick of sorted) {
    const want = mul(p.model(OFFHAND_BONE, tick), grip4);
    const loc = decompose(mul(invert(p.model(prop.parent, tick)), want));
    rKeys.push([tick, toFile(loc.rot)]);
    tKeys.push([tick, [...loc.pos]]);
  }

  const first = (letter: string): [number, number] | null => {
    for (const b of iterBoneKeyBlocks(text, p.span, OFFHAND_PROP, letter)) return b;
    return null;
  };
  const r = first('R');
  const t = first('T');
  if (!r || !t) return { text: insertAnimation(text, p.span, rKeys, tKeys), keys: sorted.length };

  const edits = [
    { at: r, src: R_KEY_FULL_SRC, keys: rKeys, n: 4 },
    { at: t, src: T_KEY_FULL_SRC, keys: tKeys, n: 3 },
  ].sort((a, b) => b.at[0] - a.at[0]);
  let out = text;
  for (const e of edits) {
    const [a, b] = e.at;
    out = out.slice(0, a) + rebuildKeyBody(out.slice(a, b), e.src, e.keys, e.n) + out.slice(b);
  }
  return { text: out, keys: sorted.length };
}

function insertAnimation(text: string, span: [number, number], r: Keys, t: Keys): string {
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const body = (type: number, n: number, keys: Keys) =>
    `   ${type};${nl}   ${keys.length};${nl}` +
    keys.map(([tick, v], i) => `   ${tick};${n};${v.map((x) => x.toFixed(6)).join(',')};;${i < keys.length - 1 ? ',' : ';'}`).join(nl);
  const block = [
    ` Animation {`,
    `  { ${OFFHAND_PROP} }`,
    `  AnimationKey R {`, body(0, 4, r), `  }`,
    `  AnimationKey T {`, body(2, 3, t), `  }`,
    ` }`,
  ].join(nl);
  const close = span[1] - 1;
  return text.slice(0, close) + block + nl + text.slice(close);
}
