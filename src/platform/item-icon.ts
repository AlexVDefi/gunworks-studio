import { sha256Hex } from '@core/io/hash';
import { iconParts } from '@core/model/fitted';
import { iconSettings, type IconSettings } from '@core/model/icon-settings';
import type { Patch } from '@core/model/patch';
import { isWeapon, type WeaponPackProject } from '@core/model/project';
import { ICON_SIZE, renderItemIcon } from '../viewport/icon-render';
import type { PartMount } from '../viewport/weapon-engine';
import { ensureBytes, ensureGlb, meshNamedTexture, rememberImported } from './asset-store';
import { externalModel } from './external-model';
import type { Workspace } from './install';
import { modelMesh } from './model-mesh';

export function iconModelId(p: WeaponPackProject, fullType: string): string | undefined {
  const item = p.scripts.items[fullType];
  if (!item) return undefined;
  const id = isWeapon(item) ? item.modelId : item.staticModel ?? item.worldStaticModel;
  return id && p.scripts.models[id]?.meshAssetId ? id : undefined;
}

async function iconPatch(p: WeaponPackProject, fullType: string, png: Uint8Array, label: string): Promise<Patch> {
  const item = p.scripts.items[fullType];
  const sha256 = await sha256Hex(png);
  rememberImported(sha256, png);
  const id = `icon-${sha256.slice(0, 12)}`;
  const icon = item.icon ?? item.name;
  return {
    label,
    ops: [
      {
        op: 'set',
        path: ['assets', 'records', id],
        value: {
          id, kind: 'image', name: `${item.name} icon`, fileName: `Item_${icon}.png`,
          sha256, bytes: png.length, origin: 'generated', textureMeta: { width: ICON_SIZE, height: ICON_SIZE },
        },
      },
      { op: 'set', path: ['scripts', 'items', fullType, 'icon'], value: icon },
      { op: 'set', path: ['scripts', 'items', fullType, 'iconAssetId'], value: id },
    ],
  };
}

async function iconPartMounts(p: WeaponPackProject, fullType: string, pick: Record<string, string>, ws?: Workspace | null): Promise<PartMount[]> {
  const out: PartMount[] = [];
  for (const x of iconParts(p, fullType, pick)) {
    if (x.modelId) {
      const mesh = await modelMesh(p, x.modelId);
      if (mesh) out.push({ parent: x.parent, self: x.self ?? null, mesh });
    } else {
      const m = await externalModel(ws, x.external!);
      if (m) out.push({ parent: x.parent, self: m.attachments[x.selfName] ?? null, mesh: m.mesh });
    }
  }
  return out;
}

export async function renderIconBytes(p: WeaponPackProject, fullType: string, ws?: Workspace | null, s: IconSettings = iconSettings(p, fullType)): Promise<Uint8Array> {
  const modelId = iconModelId(p, fullType);
  const model = modelId ? p.scripts.models[modelId] : undefined;
  const meshRec = model ? p.assets.records[model.meshAssetId] : undefined;
  if (!model || !meshRec) throw new Error('This item has no model to draw the icon from.');
  const glb = await ensureGlb(meshRec);
  if (!glb) throw new Error("Couldn't read the model.");
  const texRec = (model.textureAssetId ? p.assets.records[model.textureAssetId] : undefined) ?? meshNamedTexture(meshRec);
  const texture = texRec ? await ensureBytes(texRec) : null;
  const parts = isWeapon(p.scripts.items[fullType]) ? await iconPartMounts(p, fullType, s.parts, ws) : [];
  return renderItemIcon({ glb, texture, subMesh: model.subMesh ?? null, scale: model.scale ?? 1 }, {
    parts, padding: s.padding, turn: s.turn, tilt: s.tilt, roll: s.roll,
    sampling: s.sampling, detail: s.detail, flip: s.flip,
    lighting: { ambient: [s.ambient, s.ambient, s.ambient], keyDir: s.lightDir, keyColour: [s.light, s.light, s.light] },
  });
}

export async function renderIconPatch(p: WeaponPackProject, fullType: string, ws?: Workspace | null): Promise<Patch> {
  return iconPatch(p, fullType, await renderIconBytes(p, fullType, ws), 'Render the icon');
}

export function renderedIconPatch(p: WeaponPackProject, fullType: string, png: Uint8Array): Promise<Patch> {
  return iconPatch(p, fullType, png, 'Render the icon');
}

export async function ownIconPatch(p: WeaponPackProject, fullType: string, file: File): Promise<Patch> {
  if (!/\.png$/i.test(file.name)) throw new Error('The icon has to be a .png file.');
  return iconPatch(p, fullType, new Uint8Array(await file.arrayBuffer()), 'Use my own icon');
}
