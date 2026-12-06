import { newId, safeName } from './defaults';
import type { Op, Patch } from './patch';
import { isWeapon, type WeaponPackProject } from './project';
import { mountPartType } from './mount-kinds';

export { KNOWN_MOUNTS } from './mount-kinds';

export function addMountPatch(p: WeaponPackProject, gun: string, name: string, partType?: string): Patch | null {
  const item = p.scripts.items[gun];
  const point = safeName(name);
  if (!item || !isWeapon(item) || !point || point === 'world') return null;
  if (item.attachments.some((s) => s.attachmentNameParent === point)) return null;
  const kind = partType?.trim() || mountPartType(point) || point;
  const ops: Op[] = [{
    op: 'set',
    path: ['scripts', 'items', gun, 'attachments'],
    value: [...item.attachments, { id: newId('slot'), partType: kind, attachmentNameSelf: point, attachmentNameParent: point, parts: [] }],
  }];
  if (!p.scripts.models[item.modelId]?.attachments[point]) {
    ops.push({ op: 'set', path: ['scripts', 'models', item.modelId, 'attachments', point], value: { offset: [0, 0, 0], rotate: [0, 0, 0] } });
  }
  return { label: `Add the ${point} mount`, ops };
}

export function removeMountPatch(p: WeaponPackProject, gun: string, slotId: string): Patch | null {
  const item = p.scripts.items[gun];
  if (!item || !isWeapon(item)) return null;
  const slot = item.attachments.find((s) => s.id === slotId);
  if (!slot) return null;
  const rest = item.attachments.filter((s) => s.id !== slotId);
  const ops: Op[] = [{ op: 'set', path: ['scripts', 'items', gun, 'attachments'], value: rest }];
  if (!rest.some((s) => s.attachmentNameParent === slot.attachmentNameParent)) {
    ops.push({ op: 'delete', path: ['scripts', 'models', item.modelId, 'attachments', slot.attachmentNameParent] });
  }
  return { label: `Remove the ${slot.attachmentNameParent} mount`, ops };
}
