import { buildCurve, evalCurve, type FKey } from './fcurve';
import { eulerToQuat } from './xedit';
import type { BoneKey, Vec3 } from '../model/project';

const DEG = 180 / Math.PI;
const CHANNELS = ['rx', 'ry', 'rz', 'px', 'py', 'pz'] as const;

function quatToEulerXYZ([w, x, y, z]: [number, number, number, number]): Vec3 {
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  const m11 = 1 - (yy + zz), m12 = xy - wz, m13 = xz + wy, m22 = 1 - (xx + zz), m23 = yz - wx, m32 = yz + wx, m33 = 1 - (xx + yy);
  const ey = Math.asin(Math.max(-1, Math.min(1, m13)));
  const [ex, ez] = Math.abs(m13) < 0.9999999 ? [Math.atan2(-m23, m33), Math.atan2(-m12, m11)] : [Math.atan2(m32, m22), 0];
  return [ex * DEG, ey * DEG, ez * DEG];
}

const near = (v: number, ref: number) => v + 360 * Math.round((ref - v) / 360);

export function continuousEulers(keys: BoneKey[]): Vec3[] {
  const out: Vec3[] = [];
  let prev: Vec3 | null = null;
  for (const k of keys) {
    let e = quatToEulerXYZ(eulerToQuat(k.rot[0], k.rot[1], k.rot[2], 'XYZ'));
    if (prev) {
      const p = prev;
      const a: Vec3 = [near(e[0], p[0]), near(e[1], p[1]), near(e[2], p[2])];
      const b: Vec3 = [near(e[0] + 180, p[0]), near(180 - e[1], p[1]), near(e[2] + 180, p[2])];
      const dist = (v: Vec3) => Math.abs(v[0] - p[0]) + Math.abs(v[1] - p[1]) + Math.abs(v[2] - p[2]);
      e = dist(b) < dist(a) - 1e-6 ? b : a;
    }
    out.push(e);
    prev = e;
  }
  return out;
}

const cache = new WeakMap<BoneKey[], FKey[][]>();

function curvesOf(keys: BoneKey[]): FKey[][] {
  const hit = cache.get(keys);
  if (hit) return hit;
  const eulers = continuousEulers(keys);
  const curves = CHANNELS.map((c, ci) => buildCurve(keys.map((k, i) => ({
    t: k.tick,
    v: ci < 3 ? eulers[i][ci] : k.pos[ci - 3],
    interp: k.interp,
    easing: k.easing,
    handle: k.h?.[c],
  }))));
  cache.set(keys, curves);
  return curves;
}

export function sampleKeyCurves(keys: BoneKey[], tick: number): { q: [number, number, number, number]; pos: Vec3 } {
  const first = keys[0], last = keys[keys.length - 1];
  const at = (k: BoneKey) => ({ q: eulerToQuat(k.rot[0], k.rot[1], k.rot[2], 'XYZ'), pos: k.pos });
  if (keys.length === 1 || tick <= first.tick) return at(first);
  if (tick >= last.tick) return at(last);
  const v = curvesOf(keys).map((c) => evalCurve(c, tick));
  return { q: eulerToQuat(v[0], v[1], v[2], 'XYZ'), pos: [v[3], v[4], v[5]] };
}
