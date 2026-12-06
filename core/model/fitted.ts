import { isWeapon, type AttachmentTransform, type WeaponPackProject } from './project';
import { vanillaPart } from '../gunworks/vanilla-parts';

export interface FittedPart { slotId: string; modelId: string; parent: AttachmentTransform; self: AttachmentTransform | null }

const qualified = (ref: string, module: string): string => (ref.includes('.') ? ref : `${module}.${ref}`);

export function fittedParts(p: WeaponPackProject, gun: string, only: 'all' | 'found' = 'all'): FittedPart[] {
  const g = p.scripts.items[gun];
  const m = g && isWeapon(g) ? p.scripts.models[g.modelId] : undefined;
  if (!g || !isWeapon(g) || !m) return [];
  const away = new Set<string>();
  if (only === 'found') {
    for (const e of [p.gunworks.foldingStock[gun], p.gunworks.foldingBipod[gun]]) {
      if (e?.attachments) away.add(e.initialState === 'deployed' ? e.attachments.folded : e.attachments.deployed);
    }
  }
  const out: FittedPart[] = [];
  for (const slot of g.attachments) {
    const part = slot.parts.find((x) => p.scripts.models[x.modelId.split('.').pop()!]?.meshAssetId);
    if (!part || away.has(qualified(part.itemFullType, g.module))) continue;
    const modelId = part.modelId.split('.').pop()!;
    out.push({
      slotId: slot.id,
      modelId,
      parent: m.attachments[slot.attachmentNameParent] ?? { offset: [0, 0, 0], rotate: [0, 0, 0] },
      self: p.scripts.models[modelId].attachments[slot.attachmentNameSelf] ?? null,
    });
  }
  return out;
}

export interface ShownPart {
  slotId: string;
  item: string;
  parent: AttachmentTransform;
  parentName: string;
  selfName: string;
  modelId?: string;
  self?: AttachmentTransform | null;
  external?: string;
}

export function partModelRef(p: WeaponPackProject, item: string, lineModel?: string): string {
  return lineModel ?? p.scripts.items[item]?.staticModel ?? vanillaPart(item)?.model ?? item.split('.').pop() ?? item;
}

export function shownParts(p: WeaponPackProject, gun: string, pick: Record<string, string> = {}): ShownPart[] {
  const g = p.scripts.items[gun];
  const m = g && isWeapon(g) ? p.scripts.models[g.modelId] : undefined;
  if (!g || !isWeapon(g) || !m) return [];
  const packMesh = (ref: string) => {
    const id = ref.split('.').pop()!;
    return p.scripts.models[id]?.meshAssetId ? id : null;
  };
  const away = new Set<string>();
  for (const e of [p.gunworks.foldingStock[gun], p.gunworks.foldingBipod[gun]]) {
    if (e?.attachments) away.add(e.initialState === 'deployed' ? e.attachments.folded : e.attachments.deployed);
  }
  const out: ShownPart[] = [];
  for (const slot of g.attachments) {
    const asked = pick[slot.id];
    if (asked === '') continue;
    const chosen = asked !== undefined ? slot.parts.find((x) => x.itemFullType === asked) : undefined;
    const part = chosen ?? slot.parts.find((x) => packMesh(x.modelId)) ?? slot.parts[0];
    if (!part || (!chosen && away.has(qualified(part.itemFullType, g.module)))) continue;
    const parent = m.attachments[slot.attachmentNameParent] ?? { offset: [0, 0, 0], rotate: [0, 0, 0] };
    const own = packMesh(part.modelId);
    if (own) {
      out.push({
        slotId: slot.id, item: part.itemFullType, parent, parentName: slot.attachmentNameParent, selfName: slot.attachmentNameSelf,
        modelId: own, self: p.scripts.models[own].attachments[slot.attachmentNameSelf] ?? null,
      });
    } else {
      const ref = partModelRef(p, part.itemFullType, part.modelId);
      out.push({
        slotId: slot.id, item: part.itemFullType, parent, parentName: slot.attachmentNameParent, selfName: slot.attachmentNameSelf,
        external: ref.includes('.') ? ref : `Base.${ref}`,
      });
    }
  }
  return out;
}

export function iconParts(p: WeaponPackProject, gun: string, pick: Record<string, string> = {}): ShownPart[] {
  const g = p.scripts.items[gun];
  if (!g || !isWeapon(g)) return [];
  const found = new Set(fittedParts(p, gun, 'found').map((f) => f.slotId));
  const full: Record<string, string> = {};
  for (const slot of g.attachments) {
    if (slot.id in pick) full[slot.id] = pick[slot.id];
    else if (!found.has(slot.id)) full[slot.id] = '';
  }
  return shownParts(p, gun, full);
}
