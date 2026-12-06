import type { AttachmentTransform, ModelScriptDef, WeaponPackProject } from '../model/project';
import { isWeapon } from '../model/project';
import { PLACE_ATTACHMENT } from './markers';

export interface PropMount {
  parent: AttachmentTransform | null;
  self: AttachmentTransform | null;
}

export type PropModelVia = 'staticModel' | 'worldStaticModel' | 'weaponPart' | 'weapon';

export interface PropRender {
  item: string;
  modelId: string;
  model: ModelScriptDef;
  via: PropModelVia;
  gun: PropMount | null;
  hand: { offhand: AttachmentTransform | null; righthand: AttachmentTransform | null };
}

export function findModel(project: WeaponPackProject, name: string | undefined): { id: string; model: ModelScriptDef } | null {
  if (!name) return null;
  const models = project.scripts.models;
  const bare = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : name;
  const qualified = `${project.layout.defaultModule}.${bare}`;
  for (const id of [name, bare, qualified]) {
    const model = models[id];
    if (model) return { id, model };
  }
  return null;
}

export function propRender(project: WeaponPackProject, gunFullType: string, item: string): PropRender | null {
  const found = resolveModel(project, item);
  if (!found) return null;

  return {
    item,
    modelId: found.id,
    model: found.model,
    via: found.via,
    gun: gunMount(project, gunFullType, item, found.model),
    hand: {
      offhand: found.model.attachments[PLACE_ATTACHMENT.offhand] ?? null,
      righthand: found.model.attachments[PLACE_ATTACHMENT.righthand] ?? null,
    },
  };
}

function resolveModel(
  project: WeaponPackProject,
  item: string,
): { id: string; model: ModelScriptDef; via: PropModelVia } | null {
  const def = project.scripts.items[item];
  if (def) {
    const usesWorld = def.tags.some((t) => t.toLowerCase().endsWith('useworldstaticmodel'));
    const order: Array<[string | undefined, PropModelVia]> = usesWorld
      ? [[def.worldStaticModel, 'worldStaticModel'], [def.staticModel, 'staticModel']]
      : [[def.staticModel, 'staticModel'], [def.worldStaticModel, 'worldStaticModel']];
    for (const [name, via] of order) {
      const hit = findModel(project, name);
      if (hit) return { ...hit, via };
    }
    if (isWeapon(def)) {
      const hit = findModel(project, def.modelId);
      if (hit) return { ...hit, via: 'weapon' };
    }
  }
  const part = partModelId(project, item);
  const hit = findModel(project, part);
  return hit ? { ...hit, via: 'weaponPart' } : null;
}

const sameItem = (a: string, b: string): boolean =>
  a === b || a.slice(a.lastIndexOf('.') + 1) === b.slice(b.lastIndexOf('.') + 1);

function partModelId(project: WeaponPackProject, item: string): string | undefined {
  for (const gun of Object.values(project.scripts.items)) {
    if (!isWeapon(gun)) continue;
    for (const slot of gun.attachments) {
      for (const p of slot.parts) if (sameItem(p.itemFullType, item)) return p.modelId;
    }
  }
  return undefined;
}

function gunMount(
  project: WeaponPackProject,
  gunFullType: string,
  item: string,
  partModel: ModelScriptDef,
): PropMount | null {
  const gun = project.scripts.items[gunFullType];
  if (!gun || !isWeapon(gun)) return null;
  const gunModel = findModel(project, gun.modelId)?.model;
  for (const slot of gun.attachments) {
    if (!slot.parts.some((p) => sameItem(p.itemFullType, item))) continue;
    return {
      parent: gunModel?.attachments[slot.attachmentNameParent] ?? null,
      self: partModel.attachments[slot.attachmentNameSelf] ?? null,
    };
  }
  return null;
}

export function mountForPartType(
  project: WeaponPackProject,
  gunFullType: string,
  partType: string,
  partModel: ModelScriptDef,
): PropMount | null {
  const gun = project.scripts.items[gunFullType];
  if (!gun || !isWeapon(gun)) return null;
  const slot = gun.attachments.find((s) => s.partType === partType);
  if (!slot) return null;
  const gunModel = findModel(project, gun.modelId)?.model;
  return {
    parent: gunModel?.attachments[slot.attachmentNameParent] ?? null,
    self: partModel.attachments[slot.attachmentNameSelf] ?? null,
  };
}
