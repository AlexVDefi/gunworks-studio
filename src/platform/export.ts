import { planFiles, type PlanOptions } from '@core/emit/plan';
import { makeLayout } from '@core/emit/layout';
import { authoredBaseText } from '@core/anim/authored-base';
import { changedFiles, planExport, type Conflict, type ExportPlan, type TakeoverPlan } from '@core/emit/ownership';
import { OWNED_FILE, serializeManifest, type OwnershipManifest } from '@core/model/persist';
import type { OutputSink } from '@core/io/sink';
import type { WeaponPackProject } from '@core/model/project';

const enc = new TextEncoder();

export interface ExportPreview {
  plan: ExportPlan;
  notes: string[];
  created: number;
  updated: number;
  unchanged: number;
  totalBytes: number;
}

export async function previewExport(
  project: WeaponPackProject,
  sink: OutputSink,
  manifest: OwnershipManifest,
  opts: PlanOptions = {},
): Promise<ExportPreview> {
  const { files, notes } = planFiles(project, opts);
  const plan = await planExport(files, manifest, sink, new Date().toISOString(), takeoverPlan(project));
  let created = 0, updated = 0, unchanged = 0, totalBytes = 0;
  for (const w of plan.toWrite) {
    if (w.action === 'create') created++;
    else if (w.action === 'update') updated++;
    else unchanged++;
    totalBytes += w.file.bytes.length;
  }
  return { plan, notes, created, updated, unchanged, totalBytes };
}

export function takeoverPlan(project: WeaponPackProject): TakeoverPlan | undefined {
  if (!project.takeover?.pending) return undefined;
  const layout = makeLayout(project.layout, project.meta.modId);
  return { superseded: project.takeover.superseded.map((p) => layout.packRoot(p)) };
}

export interface ExportResult {
  written: number;
  skipped: number;
  removed: string[];
  conflicts: Conflict[];
  orphans: string[];
  manifest: OwnershipManifest;
  archive?: Blob;
}

export class ExportBlocked extends Error {
  constructor(readonly conflicts: Conflict[]) {
    super(`${conflicts.length} file${conflicts.length === 1 ? '' : 's'} would be overwritten`);
  }
}

export async function writeExport(
  project: WeaponPackProject,
  sink: OutputSink,
  manifest: OwnershipManifest,
  opts: PlanOptions = {},
): Promise<ExportResult> {
  const preview = await previewExport(project, sink, manifest, opts);
  if (preview.plan.conflicts.length) throw new ExportBlocked(preview.plan.conflicts);

  const towrite = changedFiles(preview.plan);
  for (const w of towrite) await sink.writeFile(w.file.path, w.file.bytes);
  const removed: string[] = [];
  for (const r of preview.plan.toRemove) {
    await sink.remove(r.path);
    removed.push(r.path);
  }

  const nextManifest = preview.plan.nextManifest;
  await sink.writeFile(OWNED_FILE, enc.encode(serializeManifest(nextManifest)));

  const archive = await sink.finalize?.();
  return {
    written: towrite.length,
    skipped: preview.unchanged,
    removed,
    conflicts: [],
    orphans: preview.plan.orphans,
    manifest: nextManifest,
    archive: archive instanceof Blob ? archive : undefined,
  };
}

export function baseClipReader(
  project: WeaponPackProject,
  bytesBySha: Map<string, Uint8Array>,
): PlanOptions['baseClips'] {
  const byFileName = new Map<string, string>();
  for (const rec of Object.values(project.assets.records)) {
    if (rec.kind === 'clip') byFileName.set(rec.fileName, rec.sha256);
  }
  const authored = new Map<string, () => string | null>();
  for (const clip of Object.values(project.anims.clips)) {
    if (clip.source.kind !== 'baseDelta' || !clip.source.authored) continue;
    const { baseClip, authored: a } = clip.source;
    authored.set(baseClip, () => {
      const rec = project.assets.records[a.assetId];
      const glb = rec ? bytesBySha.get(rec.sha256) : undefined;
      return glb ? authoredBaseText(baseClip, a, glb) : null;
    });
  }
  return (animSetName: string) => {
    const derived = authored.get(animSetName);
    if (derived) return derived();
    const sha = byFileName.get(`${animSetName}.x`);
    const own = sha ? bytesBySha.get(sha) : undefined;
    return own ? new TextDecoder('latin1').decode(own) : null;
  };
}

export function assetReader(
  project: WeaponPackProject,
  bytesBySha: Map<string, Uint8Array>,
): PlanOptions['assets'] {
  return (assetId: string) => {
    const rec = project.assets.records[assetId];
    if (!rec) return null;
    return bytesBySha.get(rec.sha256) ?? null;
  };
}
