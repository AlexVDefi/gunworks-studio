import { clearAction, retargetAction } from '../anim/action';
import type { Op } from './patch';
import { isWeapon, type ModelScriptDef, type WeaponPackProject } from './project';

export function openModelSlot(p: WeaponPackProject, fullType: string): { modelId: string; ops: Op[] } | null {
  const gun = p.scripts.items[fullType];
  if (!gun || !isWeapon(gun)) return null;
  const closed = p.scripts.models[gun.modelId];
  if (!closed) return null;
  const chosen = p.gunworks.weapons[fullType]?.animatedParts?.models?.open?.split('.').pop();
  if (chosen && chosen !== gun.modelId && p.scripts.models[chosen]) return { modelId: chosen, ops: [] };
  const modelId = `${gun.modelId}_OPEN`;
  if (p.scripts.models[modelId]) return { modelId, ops: [] };
  const made: ModelScriptDef = { ...JSON.parse(JSON.stringify(closed)), id: modelId };
  return { modelId, ops: [{ op: 'set', path: ['scripts', 'models', modelId], value: made }] };
}

export function actionModelOps(p: WeaponPackProject, fullType: string, modelId: string | null): Op[] {
  const gun = p.scripts.items[fullType];
  if (!gun || !isWeapon(gun)) return [];
  const open = modelId ? `${gun.module}.${modelId}` : null;
  const entry = p.gunworks.weapons[fullType];
  const attachments = entry?.animatedParts?.attachments;
  const ops: Op[] = [{
    op: 'set',
    path: ['gunworks', 'weapons', fullType, 'animatedParts'],
    value: open
      ? { ...(attachments ? { attachments } : {}), models: { open, locked: `${gun.module}.${gun.modelId}` } }
      : attachments ? { attachments } : undefined,
  }];
  for (const def of Object.values(entry?.reload?.[0]?.stages ?? {})) {
    const clip = def?.clipId ? p.anims.clips[def.clipId] : undefined;
    if (!clip) continue;
    ops.push({ op: 'set', path: ['anims', 'clips', clip.id, 'events'], value: open ? retargetAction(clip.events, open) : clearAction(clip.events) });
  }
  return ops;
}
