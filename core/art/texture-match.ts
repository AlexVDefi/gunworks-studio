export interface UvMesh {
  uv: ArrayLike<number>;
  index?: ArrayLike<number> | null;
}

export interface DecodedImage {
  data: ArrayLike<number>;
  width: number;
  height: number;
}

export interface MatchScore {
  coverage: number;
  waste: number;
  score: number;
  uvArea: number;
}

const N = 128;

export function uvCoverageMask(mesh: UvMesh, n = N): Uint8Array {
  const mask = new Uint8Array(n * n);
  const uv = mesh.uv;
  const count = mesh.index ? mesh.index.length : Math.floor(uv.length / 2);
  if (count < 3) return mask;

  const at = (i: number): [number, number] => {
    const v = mesh.index ? mesh.index[i] : i;
    return [uv[v * 2], uv[v * 2 + 1]];
  };

  for (let t = 0; t + 2 < count; t += 3) {
    const a = at(t), b = at(t + 1), c = at(t + 2);
    if (!Number.isFinite(a[0]) || !Number.isFinite(b[0]) || !Number.isFinite(c[0])) continue;
    fillTriangle(mask, n, a, b, c);
  }
  return mask;
}

function fillTriangle(mask: Uint8Array, n: number, a: [number, number], b: [number, number], c: [number, number]): void {
  const px = (p: [number, number]): [number, number] => [wrap01(p[0]) * (n - 1), (1 - wrap01(p[1])) * (n - 1)];
  const [ax, ay] = px(a), [bx, by] = px(b), [cx, cy] = px(c);

  const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
  const maxX = Math.min(n - 1, Math.ceil(Math.max(ax, bx, cx)));
  const minY = Math.max(0, Math.floor(Math.min(ay, by, cy)));
  const maxY = Math.min(n - 1, Math.ceil(Math.max(ay, by, cy)));

  const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  if (Math.abs(area) < 1e-9) {
    for (const [x, y] of [[ax, ay], [bx, by], [cx, cy]] as const) {
      mask[clampCell(Math.round(y), n) * n + clampCell(Math.round(x), n)] = 1;
    }
    return;
  }

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const w0 = ((bx - ax) * (y + 0.5 - ay) - (by - ay) * (x + 0.5 - ax)) / area;
      const w1 = ((cx - bx) * (y + 0.5 - by) - (cy - by) * (x + 0.5 - bx)) / area;
      const w2 = ((ax - cx) * (y + 0.5 - cy) - (ay - cy) * (x + 0.5 - cx)) / area;
      if ((w0 >= 0 && w1 >= 0 && w2 >= 0) || (w0 <= 0 && w1 <= 0 && w2 <= 0)) mask[y * n + x] = 1;
    }
  }
}

export function contentMask(img: DecodedImage, n = N): Uint8Array {
  const mask = new Uint8Array(n * n);
  const { data, width, height } = img;
  if (!width || !height) return mask;

  let anyTransparent = false;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 250) { anyTransparent = true; break; }
  }
  const background = anyTransparent ? -1 : dominantColour(img);

  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const sx = Math.min(width - 1, Math.floor((x / n) * width));
      const sy = Math.min(height - 1, Math.floor((y / n) * height));
      const p = (sy * width + sx) * 4;
      const solid = anyTransparent
        ? data[p + 3] >= 128
        : quantise(data[p], data[p + 1], data[p + 2]) !== background;
      if (solid) mask[y * n + x] = 1;
    }
  }
  return mask;
}

function dominantColour(img: DecodedImage): number {
  const counts = new Map<number, number>();
  const { data, width, height } = img;
  const step = Math.max(1, Math.floor((width * height) / 20000));
  for (let i = 0; i < width * height; i += step) {
    const p = i * 4;
    const k = quantise(data[p], data[p + 1], data[p + 2]);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let best = -1, bestN = -1;
  for (const [k, c] of counts) if (c > bestN) { best = k; bestN = c; }
  return best;
}

const quantise = (r: number, g: number, b: number): number =>
  ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);

export function scoreMatch(uv: Uint8Array, content: Uint8Array): MatchScore {
  let uvCells = 0, hit = 0, contentCells = 0, outside = 0;
  for (let i = 0; i < uv.length; i++) {
    if (uv[i]) { uvCells++; if (content[i]) hit++; }
    if (content[i]) { contentCells++; if (!uv[i]) outside++; }
  }
  const coverage = uvCells ? hit / uvCells : 0;
  const waste = contentCells ? outside / contentCells : 0;
  return {
    coverage,
    waste,
    score: Math.max(0, coverage - 0.25 * waste),
    uvArea: uvCells / uv.length,
  };
}

export const matchTexture = (mesh: UvMesh, img: DecodedImage): MatchScore =>
  scoreMatch(uvCoverageMask(mesh), contentMask(img));

export const isConfident = (s: MatchScore): boolean =>
  s.uvArea > 0.01 && s.coverage >= 0.9 && s.waste <= 0.6;

const wrap01 = (v: number): number => {
  if (!Number.isFinite(v)) return 0;
  const f = v - Math.floor(v);
  return f === 1 ? 0 : f;
};
const clampCell = (v: number, n: number): number => Math.max(0, Math.min(n - 1, v));
