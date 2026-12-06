export const MESH_EXTS = ['.fbx', '.x', '.glb'];
export const ANIM_EXTS = ['.x', '.fbx', '.glb', '.gltf'];

export function createResolver(sources) {
  const dirCache = new Map();

  async function dirIndex(src, realDir) {
    const key = src.id + '\0' + realDir.toLowerCase();
    let idx = dirCache.get(key);
    if (idx) return idx;
    idx = new Map();
    for (const e of await src.listDir(realDir)) idx.set(e.name.toLowerCase(), e);
    dirCache.set(key, idx);
    return idx;
  }

  async function realPathIn(src, relLower) {
    const segs = relLower.split('/').filter(Boolean);
    let realDir = '';
    for (let i = 0; i < segs.length; i++) {
      const idx = await dirIndex(src, realDir);
      const hit = idx.get(segs[i]);
      if (!hit) return null;
      const last = i === segs.length - 1;
      if (!last && hit.kind !== 'dir') return null;
      realDir = realDir ? `${realDir}/${hit.name}` : hit.name;
    }
    return realDir;
  }

  async function locate(relLower) {
    for (const src of sources) {
      const real = await realPathIn(src, relLower);
      if (real) return { src, realPath: real };
    }
    return null;
  }

  async function resolveMesh(meshName) {
    if (!meshName) return null;
    const raw = String(meshName);
    const bar = raw.indexOf('|');
    const filePart = bar >= 0 ? raw.slice(0, bar) : raw;
    const subMesh = bar >= 0 ? (raw.slice(bar + 1).trim() || null) : null;
    const lower = filePart.replace(/\\/g, '/').toLowerCase()
      .replace(/^x:/, '')
      .replace(/^media\/models_x\//, '').replace(/\.(fbx|x|glb|gltf)$/, '');
    for (const ext of MESH_EXTS) {
      const hit = await locate(`media/models_x/${lower}${ext}`);
      if (hit) return { ...hit, format: ext.slice(1), subMesh };
    }
    const txt = await locate(`media/models/${lower}.txt`);
    if (txt) return { ...txt, format: 'txt', unsupported: true, subMesh };
    return null;
  }

  async function resolveTexture(textureName) {
    if (!textureName) return null;
    const lower = String(textureName).replace(/\\/g, '/').toLowerCase().replace(/\|.*$/, '').replace(/\.png$/, '');
    const rel = lower.includes('media/') ? `${lower}.png` : `media/textures/${lower}.png`;
    return locate(rel);
  }

  async function resolveMediaPath(mediaRel) {
    if (!mediaRel) return null;
    return locate(String(mediaRel).replace(/\\/g, '/').toLowerCase());
  }

  return { locate, realPathIn, resolveMesh, resolveTexture, resolveMediaPath, sources,
    invalidate: () => dirCache.clear() };
}
