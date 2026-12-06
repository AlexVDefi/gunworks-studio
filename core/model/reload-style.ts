import { STAGE_EMIT_ORDER, stagesFor } from '../gunworks/stat-registry';
import type { Op, Patch } from './patch';
import type { ReloadArchetype, ReloadProfile, ReloadStage, ReloadStyle, WeaponPackProject } from './project';

export const STAGE_LABEL: Record<ReloadStage, string> = {
  load: 'Reload', loadShort: 'Fast reload', rack: 'Rack', rackAim: 'Rack while aiming', unload: 'Unload',
  rackOpen: 'Open the action', rackClose: 'Close the action', loadChamber: 'Round into the chamber', clip: 'Stripper clip',
};
export const STAGE_BLURB: Record<ReloadStage, string> = {
  load: 'Loading from empty',
  loadShort: 'Topping up with a round chambered',
  rack: 'Working the action after loading',
  rackAim: 'Working the action without lowering the gun',
  unload: 'Taking the magazine or rounds out',
  rackOpen: 'The opening stroke on its own',
  rackClose: 'The closing stroke, which chambers the next round',
  loadChamber: 'One round straight into the open chamber',
  clip: 'Loading from a stripper clip or speedloader',
};

export type ReloadRuleName = 'openWhenChamberEmpty' | 'rackInTwoStrokes' | 'openToLoad' | 'stripperClips' | 'chamberFirstWhenEmpty';

export interface ReloadStyleDef {
  id: ReloadStyle;
  label: string;
  tip: string;
  archetypes: ReloadArchetype[];
  rules: ReloadRuleName[];
  stages: ReloadStage[];
}

export const RELOAD_STYLES: ReloadStyleDef[] = [
  {
    id: 'twoStroke', label: 'Two strokes', tip: 'The action opens and closes as two separate moves',
    archetypes: ['magazine', 'magazinehandgun', 'shotgun', 'boltactionnomag', 'lever'],
    rules: ['rackInTwoStrokes'], stages: ['rackOpen', 'rackClose'],
  },
  {
    id: 'lockBack', label: 'Locks back when empty', tip: 'With nothing chambered, the bolt locks back before the magazine comes out or goes in',
    archetypes: ['magazine', 'magazinehandgun'],
    rules: ['openWhenChamberEmpty', 'rackInTwoStrokes'], stages: ['rackOpen', 'rackClose'],
  },
  {
    id: 'openToLoad', label: 'Open to load', tip: 'The action opens before rounds go in or come out, and closes after',
    archetypes: ['boltactionnomag', 'revolver'],
    rules: ['openToLoad', 'stripperClips', 'rackInTwoStrokes'], stages: ['rackOpen', 'rackClose'],
  },
  {
    id: 'chamberFirst', label: 'Chamber first when empty', tip: 'From empty: open, a round straight into the chamber, close, then the rest',
    archetypes: ['shotgun', 'lever'],
    rules: ['chamberFirstWhenEmpty', 'rackInTwoStrokes'], stages: ['rackOpen', 'loadChamber', 'rackClose'],
  },
];

export const reloadStyle = (id: ReloadStyle | undefined): ReloadStyleDef | undefined =>
  id ? RELOAD_STYLES.find((s) => s.id === id) : undefined;

export const stylesFor = (a: ReloadArchetype): ReloadStyleDef[] => RELOAD_STYLES.filter((s) => s.archetypes.includes(a));

export const activeStyle = (profile: Pick<ReloadProfile, 'rules' | 'archetype'>): ReloadStyleDef | undefined => {
  const s = reloadStyle(profile.rules);
  return s && s.archetypes.includes(profile.archetype) ? s : undefined;
};

export function stagesForProfile(profile: Pick<ReloadProfile, 'rules' | 'archetype'>, opts: { clip?: boolean } = {}): ReloadStage[] {
  const style = activeStyle(profile);
  const extra = [...(style?.stages ?? []), ...(style?.rules.includes('stripperClips') && opts.clip ? ['clip' as const] : [])];
  const set = new Set<ReloadStage>([...stagesFor(profile.archetype), ...extra]);
  return [...STAGE_EMIT_ORDER.filter((s) => set.has(s)), ...[...set].filter((s) => !STAGE_EMIT_ORDER.includes(s))];
}

export const gunStages = (p: WeaponPackProject, fullType: string): ReloadStage[] => {
  const profile = p.gunworks.weapons[fullType]?.reload?.[0];
  return profile ? stagesForProfile(profile, { clip: (p.gunworks.speedLoaders[fullType]?.length ?? 0) > 0 }) : [];
};

export const rulesNamespace = (modId: string): string => (modId || 'Pack').replace(/[^A-Za-z0-9_]/g, '_');
export const presetName = (modId: string, style: ReloadStyle): string => `${rulesNamespace(modId)}_style_${style}`;

export function gameAnimationPatch(p: WeaponPackProject, fullType: string, stage: ReloadStage): Patch | null {
  const d = p.gunworks.weapons[fullType]?.reload?.[0]?.stages[stage];
  if (!d) return null;
  const base = ['gunworks', 'weapons', fullType, 'reload', 0];
  const shared = !!d.clipId && Object.entries(p.gunworks.weapons).some(([ft, w]) => w.reload.some((r, i) =>
    Object.entries(r.stages).some(([s, o]) => o?.clipId === d.clipId && !(ft === fullType && i === 0 && s === stage))));
  const ops: Op[] = [{ op: 'delete', path: [...base, 'stages', stage] }];
  if (d.clipId && !shared && p.anims.clips[d.clipId]) ops.push({ op: 'delete', path: ['anims', 'clips', d.clipId] });
  return { label: `${STAGE_LABEL[stage]}: the game's animation`, ops };
}

export function changeStylePatch(p: WeaponPackProject, fullType: string, style: ReloadStyle | undefined): Patch | null {
  const profile = p.gunworks.weapons[fullType]?.reload?.[0];
  if (!profile || profile.rules === style) return null;
  const base = ['gunworks', 'weapons', fullType, 'reload', 0];
  const keep = new Set(stagesForProfile({ archetype: profile.archetype, rules: style }, { clip: true }));
  const ops: Op[] = [{ op: 'set', path: [...base, 'rules'], value: style }];
  const used = new Set<string>();
  for (const [ft, w] of Object.entries(p.gunworks.weapons)) {
    w.reload.forEach((r, i) => {
      for (const [s, d] of Object.entries(r.stages)) {
        if (d?.clipId && !(ft === fullType && i === 0 && !keep.has(s as ReloadStage))) used.add(d.clipId);
      }
    });
  }
  for (const [s, d] of Object.entries(profile.stages) as Array<[ReloadStage, ReloadProfile['stages'][ReloadStage]]>) {
    if (!d || keep.has(s)) continue;
    ops.push({ op: 'delete', path: [...base, 'stages', s] });
    if (d.clipId && !used.has(d.clipId) && p.anims.clips[d.clipId]) ops.push({ op: 'delete', path: ['anims', 'clips', d.clipId] });
  }
  const label = reloadStyle(style)?.label;
  return { label: label ? `Rack: ${label.toLowerCase()}` : 'Rack in one stroke', ops };
}
