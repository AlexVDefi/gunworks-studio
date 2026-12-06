import { clearAction } from '../anim/action';
import { activeStyle, stagesForProfile } from './reload-style';
import { gunMagazines, setGunMagazinesPatch } from './ammo';
import { gunMagazinePatch } from './magazine';
import { applyPatch, type Op, type Patch } from './patch';
import { isMagArchetype, isWeapon, type ReloadArchetype, type ReloadProfile, type ReloadStage, type WeaponItemDef, type WeaponPackProject } from './project';
import { GUN_TYPE_RECIPES } from './recipes';

export const RELOAD_TYPES: Array<{ archetype: ReloadArchetype; label: string }> = [
  { archetype: 'magazine', label: 'Rifle magazine' },
  { archetype: 'magazinehandgun', label: 'Pistol magazine' },
  { archetype: 'revolver', label: 'Revolver' },
  { archetype: 'boltactionnomag', label: 'Bolt action, one round at a time' },
  { archetype: 'lever', label: 'Lever action' },
  { archetype: 'shotgun', label: 'Pump shotgun' },
  { archetype: 'doublebarrel', label: 'Break action shotgun' },
];

export const reloadTypeLabel = (a: ReloadArchetype): string =>
  RELOAD_TYPES.find((t) => t.archetype === a)?.label ?? a;

export const engineReloadTypeFor = (a: ReloadArchetype): string | undefined =>
  GUN_TYPE_RECIPES.find((r) => r.archetype === a)?.weaponReloadType;

export interface ReloadTypeChange {
  patch: Patch;
  dropped: ReloadStage[];
  kept: ReloadStage[];
  magazineUnlinked: boolean;
  openCleared: boolean;
  magazine: string | null;
}

export function changeReloadTypePatch(p: WeaponPackProject, fullType: string, archetype: ReloadArchetype): ReloadTypeChange | null {
  const gun = p.scripts.items[fullType];
  const entry = p.gunworks.weapons[fullType];
  const profile = entry?.reload?.[0];
  if (!gun || !isWeapon(gun) || !profile || profile.archetype === archetype) return null;

  const toMag = isMagArchetype(archetype);
  const fromMag = isMagArchetype(profile.archetype);
  const rules = activeStyle({ rules: profile.rules, archetype }) ? profile.rules : undefined;
  const keep = new Set(stagesForProfile({ rules, archetype }, { clip: (p.gunworks.speedLoaders[fullType]?.length ?? 0) > 0 }));
  const stages: ReloadProfile['stages'] = {};
  const dropped: ReloadStage[] = [];
  const kept: ReloadStage[] = [];
  for (const [s, def] of Object.entries(profile.stages) as Array<[ReloadStage, ReloadProfile['stages'][ReloadStage]]>) {
    if (!def) continue;
    if (keep.has(s)) { stages[s] = def; kept.push(s); } else dropped.push(s);
  }

  const next: ReloadProfile = { ...profile, archetype, stages, shortRackAfterInsert: toMag, rules };
  if (!toMag) {
    next.style = 'none';
    delete next.sprite;
    delete next.magItem;
    delete next.attachments;
  } else {
    delete next.autoRack;
    if (!fromMag) next.style = 'none';
  }

  const ops: Op[] = [{ op: 'set', path: ['gunworks', 'weapons', fullType, 'reload', 0], value: next }];
  const engine = engineReloadTypeFor(archetype);
  if (engine) ops.push({ op: 'set', path: ['scripts', 'items', fullType, 'weaponReloadType'], value: engine });

  const stillUsed = new Set<string>();
  for (const [ft, w] of Object.entries(p.gunworks.weapons)) {
    w.reload.forEach((r, i) => {
      if (ft === fullType && i === 0) return;
      for (const d of Object.values(r.stages)) if (d?.clipId) stillUsed.add(d.clipId);
    });
  }
  for (const s of dropped) {
    const id = profile.stages[s]?.clipId;
    if (id && !stillUsed.has(id) && p.anims.clips[id]) ops.push({ op: 'delete', path: ['anims', 'clips', id] });
  }

  const magazineUnlinked = !toMag && gunMagazines(p, fullType).length > 0;
  if (magazineUnlinked) ops.push(...(setGunMagazinesPatch(p, fullType, [], 'Stop taking a magazine')?.ops ?? []));
  const magazineAdded = toMag && !gun.magazineType
    ? gunMagazinePatch(applyPatch(p, { label: 'type', ops: ops.slice(0, 1) }).next, fullType)
    : null;
  if (magazineAdded) ops.push(...magazineAdded.ops);

  const openCleared = toMag && !!entry.animatedParts?.models;
  if (openCleared) {
    const attachments = entry.animatedParts?.attachments;
    ops.push({ op: 'set', path: ['gunworks', 'weapons', fullType, 'animatedParts'], value: attachments ? { attachments } : undefined });
    for (const s of kept) {
      const clip = p.anims.clips[profile.stages[s]!.clipId];
      if (clip) ops.push({ op: 'set', path: ['anims', 'clips', clip.id, 'events'], value: clearAction(clip.events) });
    }
  }

  return {
    patch: { label: `Reload like a ${reloadTypeLabel(archetype).toLowerCase()}`, ops },
    dropped,
    kept,
    magazineUnlinked,
    openCleared,
    magazine: magazineAdded ? (applyPatch(p, magazineAdded).next.scripts.items[fullType] as WeaponItemDef).magazineType ?? null : null,
  };
}
