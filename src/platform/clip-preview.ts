import { bakeClip, withoutPose } from '@core/anim/bake';
import { applyPropFix } from '@core/anim/prop-fix';
import { authoredBaseText } from '@core/anim/authored-base';
import { converter } from '../render/converter';
import { ensureBytes, registerDerivedCache } from './asset-store';
import type { ClipDef, WeaponPackProject } from '@core/model/project';

const cache = new Map<string, { glb: Uint8Array; srcText: string | null }>();

export const clipGeometryKey = (clip: ClipDef): string => {
  return JSON.stringify({ source: withoutPose(clip).source, length: clip.lengthSeconds, name: clip.animName });
};

export class ClipPreviewError extends Error {}

export interface ClipPreview {
  glb: Uint8Array | null;
  srcText?: string | null;
  problem: string | null;
  sourceFormat: 'x' | 'glb' | 'fbx';
}

const NOTHING: ClipPreview = { glb: null, problem: null, sourceFormat: 'x' };

export async function clipPreviewGlb(
  project: WeaponPackProject,
  clipId: string,
): Promise<ClipPreview> {
  const clip = project.anims.clips[clipId];
  if (!clip) return NOTHING;

  const format: ClipPreview['sourceFormat'] = clip.source.kind === 'import' ? clip.source.format : 'x';
  const key = clipGeometryKey(clip);
  const hit = cache.get(key);
  if (hit) return { glb: hit.glb, problem: null, sourceFormat: format, srcText: hit.srcText };

  if (clip.source.kind === 'import') {
    const preview = await importedPreview(project, clip.source);
    if (preview.glb) cache.set(key, { glb: preview.glb, srcText: null });
    return preview;
  }

  const baseName = (clip.source as { baseClip: string }).baseClip;
  const authored = clip.source.authored;
  if (authored) {
    const rec = project.assets.records[authored.assetId];
    const glbBytes = rec ? await ensureBytes(rec) : null;
    if (!glbBytes) {
      return { glb: null, sourceFormat: 'x', problem: "This step's animation file is missing, so it can't preview or export. Bring the file in again." };
    }
    let baked: string;
    try {
      baked = bakeClip(withoutPose(clip), authoredBaseText(baseName, authored, glbBytes)).text;
    } catch (e) {
      return { glb: null, sourceFormat: 'x', problem: `Couldn't convert "${rec!.fileName}" for the preview (${e instanceof Error ? e.message : String(e)}).` };
    }
    const glb = await converter.convertToGlb(new TextEncoder().encode(baked), 'x');
    cache.set(key, { glb, srcText: baked });
    return { glb, problem: null, sourceFormat: 'x', srcText: baked };
  }
  const rec = Object.values(project.assets.records)
    .find((r) => r.kind === 'clip' && r.fileName === `${baseName}.x`);

  const missing = `"${baseName}", the animation this step starts from, is missing from the project, so it can't be shown or exported. Build the step again with your game folder connected.`;
  if (!rec) return { glb: null, problem: missing, sourceFormat: 'x' };

  const bytes = await ensureBytes(rec);
  if (!bytes) return { glb: null, problem: missing, sourceFormat: 'x' };

  const baked = bakeClip(withoutPose(clip), new TextDecoder('latin1').decode(bytes));

  let glb: Uint8Array;
  try {
    glb = await converter.convertToGlb(new TextEncoder().encode(baked.text), 'x');
  } catch (e) {
    throw new ClipPreviewError(
      `Couldn't prepare the animation for the preview (${e instanceof Error ? e.message : String(e)}).`,
    );
  }
  cache.set(key, { glb, srcText: baked.text });
  return { glb, problem: null, sourceFormat: 'x', srcText: baked.text };
}

async function importedPreview(
  project: WeaponPackProject,
  source: Extract<ClipDef['source'], { kind: 'import' }>,
): Promise<ClipPreview> {
  const rec = project.assets.records[source.assetId];
  const missing = "This step's animation file is missing, so it can't preview or export. Bring the file in again.";
  const fmt = source.format;
  if (!rec) return { glb: null, problem: missing, sourceFormat: fmt };

  const bytes = await ensureBytes(rec);
  if (!bytes) return { glb: null, problem: missing, sourceFormat: fmt };

  if (fmt === 'glb') {
    if (!source.propFix) return { glb: bytes, problem: null, sourceFormat: fmt };
    try {
      return { glb: applyPropFix(bytes).bytes, problem: null, sourceFormat: fmt };
    } catch (e) {
      return { glb: bytes, sourceFormat: fmt, problem: `Couldn't apply the magazine socket fix (${e instanceof Error ? e.message : String(e)}).` };
    }
  }

  try {
    return { glb: await converter.convertToGlb(bytes, fmt), problem: null, sourceFormat: fmt };
  } catch (e) {
    throw new ClipPreviewError(
      `Couldn't prepare "${rec.fileName}" for the preview (${e instanceof Error ? e.message : String(e)}).`,
    );
  }
}

registerDerivedCache(() => cache.clear());
