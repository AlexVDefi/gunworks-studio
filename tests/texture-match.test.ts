import { describe, expect, it } from 'vitest';
import {
  contentMask, isConfident, matchTexture, scoreMatch, uvCoverageMask,
  type DecodedImage, type UvMesh,
} from '@core/art/texture-match';

function quad(u0: number, v0: number, u1: number, v1: number): UvMesh {
  return { uv: [u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1] };
}

function image(rects: Array<[number, number, number, number]>, size = 64): DecodedImage {
  const data = new Uint8Array(size * size * 4);
  for (const [u0, v0, u1, v1] of rects) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const v = 1 - y / size;
        if (u >= u0 && u < u1 && v >= v0 && v < v1) {
          const p = (y * size + x) * 4;
          data[p] = 200; data[p + 1] = 120; data[p + 2] = 60; data[p + 3] = 255;
        }
      }
    }
  }
  return { data, width: size, height: size };
}

describe('uv coverage', () => {
  it('marks where the mesh samples and nowhere else', () => {
    const mask = uvCoverageMask(quad(0, 0, 0.5, 0.5));
    const covered = mask.reduce((a, b) => a + b, 0);
    expect(covered / mask.length).toBeGreaterThan(0.2);
    expect(covered / mask.length).toBeLessThan(0.3);
  });

  it('wraps rather than clamps, because PZ meshes tile', () => {
    const wrapped = uvCoverageMask(quad(1.0, 1.0, 1.5, 1.5));
    const direct = uvCoverageMask(quad(0.0, 0.0, 0.5, 0.5));
    expect(wrapped.reduce((a, b) => a + b, 0)).toBeCloseTo(direct.reduce((a, b) => a + b, 0), -1);
  });

  it('survives a mesh with no usable UVs rather than throwing', () => {
    expect(uvCoverageMask({ uv: [] }).reduce((a, b) => a + b, 0)).toBe(0);
    expect(uvCoverageMask({ uv: [NaN, NaN, NaN, NaN, NaN, NaN] }).reduce((a, b) => a + b, 0)).toBe(0);
  });
});

describe('content', () => {
  it('reads transparency as the absence of artwork', () => {
    const m = contentMask(image([[0, 0, 0.5, 0.5]]));
    expect(m.reduce((a, b) => a + b, 0) / m.length).toBeGreaterThan(0.2);
  });

  it('falls back to the dominant fill when the texture is fully opaque', () => {
    const size = 64;
    const data = new Uint8Array(size * size * 4);
    for (let i = 0; i < size * size; i++) {
      const p = i * 4;
      const x = i % size, y = Math.floor(i / size);
      const inside = x < size / 2 && y < size / 2;
      data[p] = inside ? 210 : 20;
      data[p + 1] = inside ? 130 : 20;
      data[p + 2] = inside ? 70 : 20;
      data[p + 3] = 255;
    }
    const m = contentMask({ data, width: size, height: size });
    const frac = m.reduce((a, b) => a + b, 0) / m.length;
    expect(frac).toBeGreaterThan(0.15);
    expect(frac).toBeLessThan(0.35);
  });
});

describe('discriminating right from wrong', () => {
  const mesh = quad(0, 0, 0.5, 0.5);

  it('scores the matching texture far above a mismatched one', () => {
    const right = matchTexture(mesh, image([[0, 0, 0.5, 0.5]]));
    const wrong = matchTexture(mesh, image([[0.5, 0.5, 1, 1]]));
    expect(right.coverage).toBeGreaterThan(0.9);
    expect(wrong.coverage).toBeLessThan(0.1);
    expect(right.score - wrong.score).toBeGreaterThan(0.5);
  });

  it('prefers the tighter fit when both cover the mesh', () => {
    const tight = matchTexture(mesh, image([[0, 0, 0.5, 0.5]]));
    const everywhere = matchTexture(mesh, image([[0, 0, 1, 1]]));
    expect(everywhere.coverage).toBeGreaterThan(0.9);
    expect(tight.score).toBeGreaterThan(everywhere.score);
  });

  it('is confident about a real match and not about a wrong one', () => {
    expect(isConfident(matchTexture(mesh, image([[0, 0, 0.5, 0.5]])))).toBe(true);
    expect(isConfident(matchTexture(mesh, image([[0.5, 0.5, 1, 1]])))).toBe(false);
  });

  it('refuses to be confident when the mesh has no UVs to judge by', () => {
    const s = scoreMatch(new Uint8Array(128 * 128), contentMask(image([[0, 0, 1, 1]])));
    expect(isConfident(s)).toBe(false);
  });
});
