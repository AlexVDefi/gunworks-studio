import { createResolver } from '@core/assets/path-resolve.js';
import { assetRefs, assetRefsWhole, surveyMod, type ModSurvey, type ResolvedAssets } from '@core/import/adopt';
import type { ResolvedClip } from '@core/import/adopt-reload';
import { lengthSeconds, measureAuthoredClip } from './build-clip';
import { converter } from '../render/converter';
import { buildExternalIndex } from '@core/import/external-index';
import { detectLayout } from '@core/emit/layout';
import { sha256Hex } from '@core/io/hash';
import type { AssetRecord, ExternalIndex, ImportedClip, PackLayout } from '@core/model/project';
import { createFsaAssetSource, type AssetSource } from './fsa-source';
import { discoverWorkshopMods, modSources, type DiscoveredMod } from './mod-discovery';
import { pickDirectory } from './platform';
import { inGame, rememberImported } from './asset-store';

export interface PickedFolder {
  handle: FileSystemDirectoryHandle;
  mods: DiscoveredMod[];
}

export async function pickModFolder(): Promise<PickedFolder | null> {
  const handle = await pickDirectory('gw-import-mod', 'read');
  if (!handle) return null;
  return { handle, mods: await discoverWorkshopMods(handle) };
}

export interface ScannedMod {
  mod: DiscoveredMod;
  index: ExternalIndex;
  survey: ModSurvey;
  layout: Partial<PackLayout>;
  sources: AssetSource[];
}

export interface ScanStep { step: string; count: number }

export async function scanMod(
  picked: PickedFolder,
  mod: DiscoveredMod,
  onProgress?: (p: ScanStep) => void,
): Promise<ScannedMod> {
  const sources = modSources([mod]);
  const index = await buildExternalIndex(sources, {
    keepProps: true,
    runRegistrations: true,
    whole: true,
    onProgress: (p) => onProgress?.({ step: p.step, count: p.count }),
  });

  const root = createFsaAssetSource(picked.handle, { id: 'pick' });
  const layout = (await detectLayout((rel) => root.listDir(rel))) ?? {};

  const survey = surveyMod(index, {
    modId: mod.infoId || mod.modId,
    name: mod.name,
    author: mod.author,
  });
  return { mod, index, survey, layout, sources };
}

export interface AssetProgress { done: number; total: number; name: string }

export async function resolveAssets(
  scan: ScannedMod,
  picks: string[],
  onProgress?: (p: AssetProgress) => void,
  opts: { whole?: boolean } = {},
): Promise<ResolvedAssets> {
  const refs = opts.whole ? assetRefsWhole(scan.index) : { ...assetRefs(scan.index, picks), images: [] as string[] };
  const resolver = createResolver(scan.sources);
  const out: ResolvedAssets = { meshes: {}, textures: {}, icons: {}, clips: {}, images: {}, borrowed: [] };

  const total = refs.meshes.length + refs.textures.length + refs.icons.length + refs.clips.length + refs.images.length;
  let done = 0;
  const step = (name: string) => { done++; onProgress?.({ done, total, name }); };

  for (const ref of refs.meshes) {
    const hit = await resolver.resolveMesh(ref).catch(() => null);
    const rec = hit ? await record(hit, 'mesh', 'media/models_x/') : null;
    if (rec) out.meshes[ref.toLowerCase()] = rec;
    else if (await inGame('mesh', ref)) out.borrowed!.push(ref.toLowerCase());
    step(ref);
  }
  for (const ref of refs.textures) {
    const hit = await resolver.resolveTexture(ref).catch(() => null);
    const rec = hit ? await record(hit, 'texture', 'media/textures/') : null;
    if (rec) out.textures[ref.toLowerCase()] = rec;
    else if (await inGame('texture', ref)) out.borrowed!.push(ref.toLowerCase());
    step(ref);
  }
  for (const ref of refs.icons) {
    const hit = await resolver.resolveTexture(`Item_${ref}`).catch(() => null);
    const rec = hit ? await record(hit, 'texture', 'media/textures/') : null;
    if (rec) out.icons[ref.toLowerCase()] = rec;
    step(ref);
  }
  for (const clip of refs.clips) {
    const hit = await readClip(scan.sources, clip);
    if (hit) out.clips![clip.animName.toLowerCase()] = hit;
    step(clip.animName);
  }
  for (const name of refs.images) {
    const rec = await readImage(scan.sources, name);
    if (rec) out.images![name] = rec;
    step(name);
  }
  return out;
}

async function readImage(sources: AssetSource[], name: string): Promise<AssetRecord | null> {
  for (const src of sources) {
    let bytes: Uint8Array;
    try { bytes = await src.readBytes(name); } catch { continue; }
    if (!bytes.length) continue;
    const sha256 = await sha256Hex(bytes);
    rememberImported(sha256, bytes);
    return {
      id: sha256.slice(0, 16), kind: 'image', name: name.replace(/\.[^.]+$/, ''), fileName: name,
      sha256, bytes: bytes.length, origin: 'imported',
      externalPath: src.rootName ? `${src.rootName}/${name}` : name,
    };
  }
  return null;
}

async function readClip(sources: AssetSource[], clip: ImportedClip): Promise<ResolvedClip | null> {
  for (const src of sources) {
    let bytes: Uint8Array;
    try { bytes = await src.readBytes(clip.rel); } catch { continue; }
    if (!bytes.length) continue;
    const located = { src, realPath: clip.rel };
    try {
      if (clip.format === 'x') {
        const text = new TextDecoder('latin1').decode(bytes);
        const set = /AnimationSet\s+(\S+)\s*\{/.exec(text)?.[1] ?? clip.animName;
        const rec = await record(located, 'clip', 'media/anims_x/', `${set}.x`);
        return rec ? { record: rec, seconds: lengthSeconds(text, set), sourceAnimName: set } : null;
      }
      const m = await measureAuthoredClip(bytes, clip.format as 'glb' | 'fbx', clip.rel);
      const glb = clip.format === 'fbx' ? await converter.convertToGlb(bytes, 'fbx') : bytes;
      const asGlb = clip.format === 'fbx'
        ? { src: { readBytes: async () => glb }, realPath: clip.rel.replace(/[.]fbx$/i, '.glb') }
        : located;
      const rec = await record(asGlb, 'clip', 'media/anims_x/');
      return rec ? { record: rec, seconds: m.seconds, sourceAnimName: m.animName } : null;
    } catch { return null; }
  }
  return null;
}

interface Located { src: { readBytes(rel: string): Promise<Uint8Array> }; realPath: string }

async function record(
  hit: Located,
  kind: 'mesh' | 'texture' | 'clip',
  mediaPrefix: string,
  asName?: string,
): Promise<AssetRecord | null> {
  let bytes: Uint8Array;
  try { bytes = await hit.src.readBytes(hit.realPath); } catch { return null; }
  if (!bytes.length) return null;

  const sha256 = await sha256Hex(bytes);
  const fileName = asName ?? hit.realPath.slice(hit.realPath.lastIndexOf('/') + 1);
  const lower = hit.realPath.toLowerCase();
  const at = lower.indexOf(mediaPrefix);
  const externalPath = at >= 0 ? hit.realPath.slice(at + mediaPrefix.length) : fileName;

  rememberImported(sha256, bytes);
  return {
    id: sha256.slice(0, 16),
    kind,
    name: fileName.replace(/\.[^.]+$/, ''),
    fileName,
    sha256,
    bytes: bytes.length,
    origin: 'imported',
    externalPath,
  };
}
