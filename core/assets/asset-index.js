import { createResolver } from './path-resolve.js';

const ANIM_EXTS = new Set(['.x', '.fbx', '.glb', '.gltf']);
const ext = (name) => { const i = name.lastIndexOf('.'); return i < 0 ? '' : name.slice(i).toLowerCase(); };
const baseNoExt = (name) => { const i = name.lastIndexOf('.'); return i < 0 ? name : name.slice(0, i); };

async function walkTree(source, relRoot, onFile) {
  const entries = await source.listDir(relRoot);
  for (const e of entries) {
    const rel = relRoot ? `${relRoot}/${e.name}` : e.name;
    if (e.kind === 'dir') await walkTree(source, rel, onFile);
    else await onFile(rel, e.name);
  }
}

async function realSubdir(source, relLower) {
  const segs = relLower.toLowerCase().split('/').filter(Boolean);
  let real = '';
  for (const seg of segs) {
    const entries = await source.listDir(real);
    const hit = entries.find((e) => e.name.toLowerCase() === seg && e.kind === 'dir');
    if (!hit) return null;
    real = real ? `${real}/${hit.name}` : hit.name;
  }
  return real;
}

export async function buildAssetIndex(sources, opts = {}) {
  const onProgress = opts.onProgress || (() => {});
  const skipClothing = !!opts.skipClothing;
  const skipHair = !!opts.skipHair;
  const resolver = createResolver(sources);
  const report = (si, src, step, count) => onProgress({ source: si + 1, total: sources.length, step, count, name: src.modName || (src.isMod ? src.id : 'Game install') });

  const scriptFiles = [];
  const clothingFiles = [];
  const animClips = [];
  const seenScript = new Set(), seenCloth = new Set(), seenAnim = new Set();
  const hairXml = [], beardXml = [];

  for (let si = 0; si < sources.length; si++) {
    const src = sources[si];
    const isMod = !!src.isMod;

    const scriptsDir = await realSubdir(src, 'media/scripts');
    if (scriptsDir) await walkTree(src, scriptsDir, async (rel, name) => {
      if (ext(name) !== '.txt') return;
      const key = rel.toLowerCase();
      if (seenScript.has(key)) return; seenScript.add(key);
      try { scriptFiles.push({ rel, text: await src.readText(rel), isMod, sourceIndex: si }); } catch {}
    });
    report(si, src, 'scripts', scriptFiles.length);

    const clothDir = skipClothing ? null : await realSubdir(src, 'media/clothing/clothingItems');
    if (clothDir) await walkTree(src, clothDir, async (rel, name) => {
      if (ext(name) !== '.xml') return;
      const key = rel.toLowerCase();
      if (seenCloth.has(key)) return; seenCloth.add(key);
      try { clothingFiles.push({ rel, text: await src.readText(rel), isMod, sourceIndex: si }); } catch {}
    });
    report(si, src, 'clothing', clothingFiles.length);

    {
      const hd = skipHair ? null : await realSubdir(src, 'media/hairstyles');
      if (hd) {
        const entries = await src.listDir(hd);
        const h = entries.find((e) => e.name.toLowerCase() === 'hairstyles.xml');
        const b = entries.find((e) => e.name.toLowerCase() === 'beardstyles.xml');
        const tag = { isMod, modName: src.modName || (isMod ? src.id : null) };
        if (h) try { hairXml.push({ text: await src.readText(`${hd}/${h.name}`), ...tag }); } catch {}
        if (b) try { beardXml.push({ text: await src.readText(`${hd}/${b.name}`), ...tag }); } catch {}
      }
    }

    const animsDir = await realSubdir(src, 'media/anims_x');
    if (animsDir) await walkTree(src, animsDir, async (rel, name) => {
      if (!ANIM_EXTS.has(ext(name))) return;
      const key = rel.toLowerCase();
      if (seenAnim.has(key)) return; seenAnim.add(key);
      const parts = rel.split('/');
      animClips.push({
        key, rel, isMod, sourceIndex: si,
        format: ext(name).slice(1),
        actor: parts[parts.length - 2] || '',
        clip: baseNoExt(name),
      });
    });
    report(si, src, 'anims', animClips.length);
  }

  return { sources, resolver, scriptFiles, clothingFiles, hairXml, beardXml, animClips };
}
