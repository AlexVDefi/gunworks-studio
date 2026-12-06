import { buildModelCatalogue, type ModelEntry } from '@core/browse/model-catalogue';
import { resolveIconAssets } from '@core/icons/icon-core.js';
import type { AttachmentTransform } from '@core/model/project';
import { converter } from '../render/converter';
import type { MeshInput } from '../viewport/weapon-engine';
import type { Workspace } from './install';

export interface ExternalModel { mesh: MeshInput; attachments: Record<string, AttachmentTransform> }

type Index = Workspace['index'];
const catalogues = new WeakMap<object, Map<string, ModelEntry>>();
const loaded = new WeakMap<object, Map<string, Promise<ExternalModel | null>>>();

function catalogue(index: Index): Map<string, ModelEntry> {
  let hit = catalogues.get(index);
  if (!hit) {
    const sources = index.sources.map((s: { id: string; isMod?: boolean; modName?: string }, i: number) => ({
      index: i, label: s.modName || (s.isMod ? s.id : 'Game'), isMod: !!s.isMod,
    }));
    const entries = buildModelCatalogue(index.scriptFiles as Array<{ rel: string; text: string; sourceIndex: number }>, sources);
    hit = new Map(entries.map((e) => [e.fullType.toLowerCase(), e]));
    catalogues.set(index, hit);
  }
  return hit;
}

export function externalModel(ws: Workspace | null | undefined, ref: string): Promise<ExternalModel | null> {
  const index = ws?.index;
  if (!index?.resolver) return Promise.resolve(null);
  let cache = loaded.get(index);
  if (!cache) { cache = new Map(); loaded.set(index, cache); }
  const key = ref.toLowerCase();
  const hit = cache.get(key);
  if (hit) return hit;
  const run = (async (): Promise<ExternalModel | null> => {
    const entry = catalogue(index).get(key);
    if (!entry) return null;
    const a = await resolveIconAssets({ resolver: index.resolver, converter }, {
      item: entry.fullType, icon: entry.name, modelName: entry.name,
      mesh: entry.subMesh ? `${entry.mesh}|${entry.subMesh}` : entry.mesh,
      textureName: entry.texture ?? null, scale: entry.scale, hasModelBlock: true,
    }) as { meshGlb: Uint8Array | null; texture: Uint8Array | null; subMesh: string | null };
    if (!a.meshGlb) return null;
    return {
      mesh: { glb: a.meshGlb, texture: a.texture, subMesh: a.subMesh, scale: entry.scale },
      attachments: entry.attachments,
    };
  })();
  run.catch(() => cache!.delete(key));
  cache.set(key, run);
  return run;
}
