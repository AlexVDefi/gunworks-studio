import { sha256Hex } from '@core/io/hash';
import type { Patch } from '@core/model/patch';
import { isWeapon, type WeaponPackProject } from '@core/model/project';
import { renderItemIcon } from '../viewport/icon-render';
import { ensureBytes, ensureGlb, rememberImported } from './asset-store';
import { foundWith } from './model-mesh';

export type ArtSlot = 'poster' | 'icon';
const META_KEY: Record<ArtSlot, 'posterAssetId' | 'iconAssetId'> = { poster: 'posterAssetId', icon: 'iconAssetId' };

async function artPatch(p: WeaponPackProject, slot: ArtSlot, png: Uint8Array, label: string): Promise<Patch> {
  const sha256 = await sha256Hex(png);
  rememberImported(sha256, png);
  const id = `pack-${slot}-${sha256.slice(0, 12)}`;
  return {
    label,
    ops: [
      {
        op: 'set',
        path: ['assets', 'records', id],
        value: {
          id, kind: 'image', name: `Mod ${slot}`, fileName: `${slot}.png`, sha256, bytes: png.length,
          origin: 'imported', externalPath: `${p.layout.buildFolder}/${slot}.png`,
        },
      },
      { op: 'set', path: ['meta', META_KEY[slot]], value: id },
    ],
  };
}

export async function artFromFilePatch(p: WeaponPackProject, slot: ArtSlot, file: File): Promise<Patch> {
  if (!/\.png$/i.test(file.name)) throw new Error('It has to be a .png file.');
  return artPatch(p, slot, new Uint8Array(await file.arrayBuffer()), slot === 'poster' ? 'Set the poster' : 'Set the mod icon');
}

export async function artFromGunPatch(p: WeaponPackProject, slot: ArtSlot, gun: string): Promise<Patch> {
  const item = p.scripts.items[gun];
  const model = item && isWeapon(item) ? p.scripts.models[item.modelId] : undefined;
  const meshRec = model ? p.assets.records[model.meshAssetId] : undefined;
  if (!model || !meshRec) throw new Error('That gun has no model to draw.');
  const glb = await ensureGlb(meshRec);
  if (!glb) throw new Error("Couldn't read the gun model.");
  const texRec = model.textureAssetId ? p.assets.records[model.textureAssetId] : undefined;
  const texture = texRec ? await ensureBytes(texRec) : null;
  const parts = await foundWith(p, gun);
  const png = await renderItemIcon({ glb, texture, subMesh: model.subMesh ?? null, scale: model.scale ?? 1 }, { size: slot === 'poster' ? 512 : 128, parts });
  return artPatch(p, slot, png, slot === 'poster' ? 'Draw the poster from a gun' : 'Draw the mod icon from a gun');
}
