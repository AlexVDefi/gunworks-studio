import { fittedParts } from '@core/model/fitted';
import type { WeaponPackProject } from '@core/model/project';
import type { MeshInput, PartMount } from '../viewport/weapon-engine';
import { ensureBytes, ensureGlb, meshNamedTexture } from './asset-store';

export async function modelMesh(p: WeaponPackProject, modelId: string): Promise<MeshInput | null> {
  const m = p.scripts.models[modelId];
  const meshRec = m?.meshAssetId ? p.assets.records[m.meshAssetId] : undefined;
  if (!meshRec) return null;
  const texRec = m?.textureAssetId ? p.assets.records[m.textureAssetId] : undefined;
  const glb = await ensureGlb(meshRec);
  const texSource = texRec ?? meshNamedTexture(meshRec);
  const texture = texSource ? await ensureBytes(texSource) : null;
  return glb ? { glb, texture, subMesh: m?.subMesh ?? null, scale: m?.scale ?? 1 } : null;
}

export async function foundWith(p: WeaponPackProject, gun: string): Promise<PartMount[]> {
  const out: PartMount[] = [];
  for (const part of fittedParts(p, gun, 'found')) {
    const mesh = await modelMesh(p, part.modelId);
    if (mesh) out.push({ parent: part.parent, self: part.self, mesh });
  }
  return out;
}
