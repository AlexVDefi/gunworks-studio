import { isFirearm } from '../model/weapon-use';
import { gunMagazines } from '../model/ammo';
import { itemUsers } from '../model/items';
import {
  ENGINE_RELOAD_TYPES, isEngineReloadType, isMagArchetype, isWeapon,
  type ClipEvent, type ItemDef, type LootContainerInfo, type ReloadStage, type StatModifier, type WeaponItemDef, type WeaponPackProject,
} from '../model/project';
import { vanillaRound } from '../gunworks/vanilla-ammo';
import { missingHandling } from '../model/recipes';
import { lootTable, spawnLike, suggestTwin } from '../world/loot';
import { isNonMagArchetype, isStatName, isStateStat } from '../gunworks/stat-registry';
import { isPlaceholderReload, reloadRejection, restoreStatsFor } from '../emit/gunworks-emit';
import { stageNode } from '../anim/node-emit';
import { propItems } from '../anim/markers';
import { actionMoments } from '../anim/action';
import { propRender } from '../anim/prop-render';
import { qualifyPart } from '../anim/prop-choices';
import { CRAFT_PLACES } from '../emit/recipe-emit';
import { drivenStages, emittedStages } from '../emit/plan';
import { activeStyle, STAGE_LABEL } from '../model/reload-style';
import type { Finding, Severity } from './findings';
import type { PackTabId, StationId } from './stations-shared';

export interface RuleContext {
  project: WeaponPackProject;
  guns: WeaponItemDef[];
  env: ValidateEnv;
}

export interface ValidateEnv {
  gameIcons?: ReadonlySet<string>;
  lootContainers?: Readonly<Record<string, LootContainerInfo>>;
}

export type Rule = (ctx: RuleContext) => Finding[];

export function validate(project: WeaponPackProject, env: ValidateEnv = {}): Finding[] {
  const ctx: RuleContext = { project, guns: Object.values(project.scripts.items).filter(isFirearm), env };
  const out: Finding[] = [];
  for (const rule of RULES) {
    try { out.push(...rule(ctx)); }
    catch {  }
  }
  return out.map((f) => landed(project, f));
}

const STATION_TAB: Partial<Record<StationId, PackTabId>> = { rules: 'parts', attachments: 'parts', craft: 'recipes', loot: 'loot' };

function landed(project: WeaponPackProject, f: Finding): Finding {
  if (f.where.gun || f.where.tab) return f;
  const item = f.where.item ? project.scripts.items[f.where.item] : undefined;
  const tab: PackTabId = item
    ? (item.kind === 'weaponPart' || item.partType ? 'parts' : 'items')
    : (f.where.station && STATION_TAB[f.where.station]) || 'guns';
  return { ...f, where: { ...f.where, tab } };
}

function gunForClip(project: WeaponPackProject, clipId: string): string | undefined {
  for (const [gun, entry] of Object.entries(project.gunworks.weapons)) {
    for (const profile of entry.reload ?? []) {
      if (Object.values(profile.stages).some((st) => st?.clipId === clipId)) return gun;
    }
    for (const g of entry.grip ?? []) {
      if (g.setId && project.anims.gripSets[g.setId]?.clipIds.includes(clipId)) return gun;
    }
  }
  return undefined;
}

interface Draft {
  rule: string; severity: Severity; title: string; why: string; howToFix: string;
  detail?: string; gun?: string; item?: string; station?: StationId; tab?: PackTabId; path?: string;
  fix?: Finding['fix'];
}

const finding = (key: string, d: Draft): Finding => ({
  id: `${d.rule}:${key}`,
  rule: d.rule,
  severity: d.severity,
  title: d.title,
  why: d.why,
  howToFix: d.howToFix,
  detail: d.detail,
  where: { gun: d.gun, station: d.station, path: d.path, ...(d.item ? { item: d.item } : {}), ...(d.tab && !d.gun ? { tab: d.tab } : {}) },
  fix: d.fix,
});

function systemTarget(p: WeaponPackProject, system: string, stat: string): { gun?: string; tab?: PackTabId; station?: StationId } {
  if (system === 'CustomStatsAttachments') return { tab: 'parts', station: 'attachments' };
  if (system === 'Ammo') return { tab: 'items', station: 'ammo' };
  const entries = system === 'FoldingBipod' ? p.gunworks.foldingBipod : p.gunworks.foldingStock;
  const gun = Object.entries(entries).find(([, e]) => [...(e.modifiers?.deployed ?? []), ...(e.modifiers?.folded ?? [])].some((m) => m.stat === stat))?.[0];
  return gun ? { gun, station: 'attachments' } : { tab: 'guns', station: 'attachments' };
}

function modifierSystems(p: WeaponPackProject): Array<{ system: string; mods: StatModifier[] }> {
  const gw = p.gunworks;
  return [
    { system: 'Ammo', mods: Object.values(gw.ammo.ammoStats).flat() },
    { system: 'CustomStatsAttachments', mods: Object.values(gw.partStats).flat() },
    { system: 'FoldingBipod', mods: Object.values(gw.foldingBipod).flatMap((e) => e.modifiers.deployed) },
    { system: 'FoldingStock', mods: Object.values(gw.foldingStock).flatMap((e) => e.modifiers.folded) },
  ];
}

const gw001: Rule = ({ project }) => {
  const out: Finding[] = [];
  for (const { system, mods } of modifierSystems(project)) {
    const unknown = [...new Set(mods.map((m) => m.stat).filter((s) => !isStatName(s)))].sort();
    for (const stat of unknown) {
      out.push(finding(`${system}:${stat}`, {
        rule: 'GW001', severity: 'blocker', station: 'stats', ...systemTarget(project, system, stat),
        title: `Unknown stat "${stat}"`,
        why: "That stat doesn't exist, so the mod won't load.",
        howToFix: 'Remove it or pick one from the list.',
        detail: `${system} modifier references unknown stat "${stat}" (not in StatsFactory.Registry)`,
        fix: { label: 'Remove it', kind: 'removeModifier', args: { system, stat } },
      }));
    }

    const touched = [...new Set(mods.filter((m) => isStatName(m.stat)).map((m) => m.stat))].sort();
    const derived = restoreStatsFor(mods);
    const missing = touched.filter((s) => !derived.includes(s));
    if (missing.length) {
      out.push(finding(`${system}:coverage`, {
        rule: 'GW001', severity: 'blocker', station: 'stats', ...systemTarget(project, system, missing[0]),
        title: 'Stat never resets',
        why: `${system} changes ${missing.join(', ')} but never resets ${missing.length === 1 ? 'it' : 'them'}, so guns get worse with use.`,
        howToFix: 'This is an app bug. Please report it.',
        detail: `derived restoreStats is missing ${missing.join(', ')}`,
      }));
    }
  }
  return out;
};

const gw002: Rule = ({ project }) => {
  const out: Finding[] = [];
  for (const [fullType, entry] of Object.entries(project.gunworks.weapons)) {
    for (const profile of entry.reload) {
      if (isPlaceholderReload(profile)) continue;
      const rejected = reloadRejection(profile);
      if (!rejected) continue;

      const magStyleNone = isMagArchetype(profile.archetype) && profile.style === 'none';
      out.push(finding(`${fullType}:${profile.id}`, {
        rule: magStyleNone ? 'GW003' : 'GW002', severity: 'blocker',
        gun: fullType, station: 'animation', path: `gunworks.weapons.${fullType}.reload`,
        title: "Reload won't play",
        why: magStyleNone
          ? 'A visible magazine needs the loaded gun, the empty gun and the magazine item.'
          : rejectionWhy(rejected),
        howToFix: magStyleNone
          ? 'Finish the magazine setup in the Animation station.'
          : rejectionFix(rejected),
        detail: `ReloadAnim.RegisterWeapon would reject this profile: ${rejected}`,
      }));
    }
  }
  return out;
};

const rejectionWhy = (r: string): string => {
  if (r.startsWith('animId')) return 'The reload has no name.';
  if (r.startsWith('sprite.loaded')) return 'The loaded gun model is missing.';
  if (r.startsWith('sprite.unloaded')) return 'The empty gun model is missing.';
  if (r.startsWith('magItem')) return 'The magazine item is missing.';
  return 'Gunworks rejects these settings.';
};

const rejectionFix = (r: string): string => {
  if (r.startsWith('animId')) return 'Name the reload in the Animation station.';
  if (r.startsWith('sprite')) return 'Add the missing gun model in the Animation station.';
  if (r.startsWith('magItem')) return 'Pick the magazine item in the Animation station.';
  return 'Check the magazine setup in the Animation station.';
};

const gw011: Rule = ({ project }) => {
  const out: Finding[] = [];
  for (const [fullType, entry] of Object.entries(project.gunworks.weapons)) {
    for (const profile of entry.reload) {
      if (isPlaceholderReload(profile)) continue;
      const s = profile.sprite;
      if (!s?.loaded || !s?.unloaded || s.loaded !== s.unloaded) continue;
      out.push(finding(`${fullType}:${profile.id}`, {
        rule: 'GW011', severity: 'warning',
        gun: fullType, station: 'animation', path: `gunworks.weapons.${fullType}.reload`,
        title: 'Magazine stays in the gun',
        why: 'The loaded and empty gun use the same model.',
        howToFix: 'Use a model without the magazine for the empty gun.',
        detail: `sprite.loaded and sprite.unloaded are both "${s.loaded}"`,
      }));
    }
  }
  return out;
};

const gw016: Rule = ({ project }) => {
  const out: Finding[] = [];
  for (const [fullType, entry] of Object.entries(project.gunworks.weapons)) {
    const m = entry.animatedParts?.models;
    if (!m?.open) continue;
    const base = { gun: fullType, station: 'animation' as const, path: `gunworks.weapons.${fullType}.animatedParts` };
    const bare = m.open.split('.').pop() ?? m.open;
    const module = m.open.includes('.') ? m.open.slice(0, m.open.lastIndexOf('.')) : project.layout.defaultModule;
    if (module === project.layout.defaultModule && !project.scripts.models[bare]) {
      out.push(finding(`${fullType}:open-missing`, {
        ...base, rule: 'GW016', severity: 'blocker',
        title: 'Open-action model missing',
        why: `"${m.open}" isn't in this project, so the gun disappears when the action opens.`,
        howToFix: 'Add it in the Model station, or pick "Nothing moves" in the Animation station.',
        detail: `animatedParts.models.open = "${m.open}"`,
      }));
      continue;
    }
    if (m.open === m.locked) {
      out.push(finding(`${fullType}:open-same`, {
        ...base, rule: 'GW016', severity: 'warning',
        title: "Action doesn't move",
        why: 'The open and closed models are the same.',
        howToFix: 'Pick a model with the action open.',
        detail: `animatedParts.models open and locked are both "${m.open}"`,
      }));
    }
    const opens = entry.reload.some((r) => Object.values(r.stages).some((st) =>
      st?.clipId && actionMoments(project.anims.clips[st.clipId]?.events ?? []).some((a) => a.open)));
    if (!opens) {
      out.push(finding(`${fullType}:open-unused`, {
        ...base, rule: 'GW016', severity: 'info',
        title: 'Open-action model unused',
        why: 'No reload step opens the action.',
        howToFix: 'Set when the action opens in the Animation station.',
      }));
    }
  }
  return out;
};

const gw004: Rule = ({ project }) => {
  const out: Finding[] = [];
  for (const [fullType, entry] of Object.entries(project.gunworks.weapons)) {
    for (const profile of entry.reload) {
      if (isPlaceholderReload(profile)) continue;
      if (!Object.keys(profile.stages).length) continue;
      if (profile.stages.rack) continue;
      if (profile.autoRack === false) continue;

      out.push(finding(`${fullType}:${profile.id}`, {
        rule: 'GW004', severity: 'info',
        gun: fullType, station: 'animation', path: `gunworks.weapons.${fullType}.reload`,
        title: "Uses the game's rack animation",
        why: "There's no Rack step, so the default one plays.",
        howToFix: 'If you want your own, build the Rack step in the Animation station.',
        detail: 'reload profile has no rack stage; the node is written from the archetype stock clip',
      }));
    }
  }
  return out;
};

const gw012: Rule = ({ project }) => {
  const out: Finding[] = [];
  for (const [fullType, entry] of Object.entries(project.gunworks.weapons)) {
    for (const profile of entry.reload) {
      if (isPlaceholderReload(profile)) continue;
      if (!Object.keys(profile.stages).length) continue;

      const written = emittedStages(project, profile);
      const missing = drivenStages(profile).filter((s) => !written.has(s));
      if (!missing.length) continue;

      out.push(finding(`${fullType}:${profile.id}`, {
        rule: 'GW012', severity: 'blocker',
        gun: fullType, station: 'animation', path: `gunworks.weapons.${fullType}.reload`,
        title: 'Reload gets stuck',
        why: 'A reload step has no animation, so the character never finishes.',
        howToFix: `Build the ${missing.map(stageWord).join(' and ')} step in the Animation station.`,
        detail: `no node for stage(s): ${missing.join(', ')}`,
      }));
    }
  }
  return out;
};

const stageWord = (s: string): string =>
  ({ load: 'Reload', loadShort: 'Fast reload', rack: 'Rack', unload: 'Unload' }[s] ?? s);

const gw013: Rule = ({ guns }) => {
  const out: Finding[] = [];
  for (const gun of guns) {
    const type = gun.weaponReloadType;
    if (!type || isEngineReloadType(type)) continue;
    const fullType = `${gun.module}.${gun.name}`;
    out.push(finding(fullType, {
      rule: 'GW013', severity: 'blocker',
      gun: fullType, station: 'stats', path: `scripts.items.${fullType}.weaponReloadType`,
      title: `Unknown reload type "${type}"`,
      why: 'The reload never finishes.',
      howToFix: `Use one of: ${ENGINE_RELOAD_TYPES.join(', ')}.`,
      detail: `WeaponReloadType = ${type} is not an engine reload type`,
    }));
  }
  return out;
};

const LONG_RELOAD_SECONDS = 30;

const gw014: Rule = ({ project }) => {
  const out: Finding[] = [];
  for (const [fullType, entry] of Object.entries(project.gunworks.weapons)) {
    for (const profile of entry.reload) {
      if (isPlaceholderReload(profile)) continue;
      if (isMagArchetype(profile.archetype)) continue;
      const per = profile.stages.load?.clipLength;
      if (!per) continue;

      const gun = project.scripts.items[fullType];
      const rounds = gun && isWeapon(gun) ? gun.maxAmmo ?? 1 : 1;
      if (rounds <= 1) continue;
      const total = per * rounds;
      if (total <= LONG_RELOAD_SECONDS) continue;

      out.push(finding(`${fullType}:${profile.id}`, {
        rule: 'GW014', severity: 'warning',
        gun: fullType, station: 'animation', path: `gunworks.weapons.${fullType}.reload`,
        title: `Full reload takes ${Math.round(total)}s`,
        why: `It loads one round at a time: ${per.toFixed(1)}s each, ${rounds} rounds.`,
        howToFix: 'Use a shorter animation for each round, or give the gun fewer rounds.',
        detail: `durations.load = ${per} is the PER-ROUND interval; MaxAmmo = ${rounds}`,
      }));
    }
  }
  return out;
};

const STATE_STATION: Record<string, StationId> = {
  Ammo: 'ammo', CustomStatsAttachments: 'attachments', FoldingBipod: 'attachments', FoldingStock: 'attachments',
};

const gw015: Rule = ({ project }) => {
  const out: Finding[] = [];
  for (const { system, mods } of modifierSystems(project)) {
    for (const stat of [...new Set(mods.map((m) => m.stat).filter(isStateStat))].sort()) {
      out.push(finding(`${system}:${stat}`, {
        rule: 'GW015', severity: 'warning', station: STATE_STATION[system], ...systemTarget(project, system, stat),
        title: `${stat} can be reset`,
        why: `${stat} changes during play, so removing the part or unfolding resets it.`,
        howToFix: 'Change a fixed stat instead, like damage, range or recoil.',
        detail: `${system} modifier sets runtime state "${stat}", which RegisterRestoreStats will restore`,
        fix: { label: 'Remove it', kind: 'removeModifier', args: { system, stat } },
      }));
    }
  }
  return out;
};

const gw005: Rule = ({ project }) => {
  const out: Finding[] = [];
  for (const [id, node] of Object.entries(project.anims.nodes)) {
    if (!('x_extends' in (node as unknown as Record<string, unknown>))) continue;
    out.push(finding(id, {
      rule: 'GW005', severity: 'blocker', station: 'animation', gun: gunForClip(project, id), tab: 'guns',
      title: "Animation won't load",
      why: "It points at a file the game can't reach from a mod.",
      howToFix: 'This is an app bug. Please report it.',
      detail: `AnimNodeDef "${node.nodeName}" carries x_extends; nodes must be flattened before emit`,
    }));
  }
  return out;
};

const COMPLETION_EVENTS = new Set(['loadFinished', 'rackingFinished', 'unloadFinished']);

const gw006: Rule = ({ project }) => {
  const out: Finding[] = [];
  for (const [fullType, entry] of Object.entries(project.gunworks.weapons)) {
    for (const profile of entry.reload) {
      for (const [stage, def] of Object.entries(profile.stages)) {
        if (!def?.clipId) continue;
        const clip = project.anims.clips[def.clipId];
        if (!clip) {
          out.push(finding(`${fullType}:${profile.id}:${stage}:missing`, {
            rule: 'GW006', severity: 'blocker',
            gun: fullType, station: 'animation', path: `anims.clips.${def.clipId}`,
            title: 'Step animation missing',
            why: 'The character T-poses during this step.',
            howToFix: 'Rebuild the step in the Animation station, or reset it.',
            detail: `stage "${stage}" references missing clip "${def.clipId}"`,
          }));
          continue;
        }

        const node = stageNode({
          animId: profile.animId,
          stage: stage as ReloadStage,
          animName: clip.animName,
          events: clip.events,
          blendTime: def.blendTime,
        });
        if (node.events.some((e) => COMPLETION_EVENTS.has(e.event) && e.time === 'End')) continue;

        out.push(finding(`${fullType}:${profile.id}:${stage}`, {
          rule: 'GW006', severity: 'blocker',
          gun: fullType, station: 'animation', path: `anims.clips.${def.clipId}`,
          title: 'Step never ends',
          why: "The game isn't told when the step ends, so the character gets stuck.",
          howToFix: 'This is an app bug. Please report it.',
          detail: `emitted node for stage "${stage}" has no ${[...COMPLETION_EVENTS].join('/')} at m_Time = End`,
        }));
      }
    }
  }
  return out;
};

const gw007: Rule = ({ project }) => {
  const out: Finding[] = [];
  for (const [fullType, entry] of Object.entries(project.gunworks.weapons)) {
    for (const profile of entry.reload) {
      if (isMagArchetype(profile.archetype)) continue;
      const load = profile.stages.load;
      if (!load?.clipId || !load.clipLength) continue;
      const clip = project.anims.clips[load.clipId];
      if (!clip) continue;
      if (Math.abs(clip.lengthSeconds - load.clipLength) < 0.01) continue;

      out.push(finding(`${fullType}:${profile.id}`, {
        rule: 'GW007', severity: 'blocker',
        gun: fullType, station: 'animation', path: `gunworks.weapons.${fullType}.reload`,
        title: 'Round timing out of sync',
        why: 'On a server, rounds appear before or after the hands load them.',
        howToFix: 'This is an app bug. Please report it.',
        detail: `stage load clipLength ${load.clipLength}s but clip "${clip.animName}" is ${clip.lengthSeconds}s`,
      }));
    }
  }
  return out;
};

const hasSocket = (name: string): boolean => !!name && name.toLowerCase() !== 'none';

const gw008: Rule = ({ project, guns }) => {
  const out: Finding[] = [];
  for (const gun of guns) {
    const gunModel = project.scripts.models[gun.modelId];
    if (!gunModel) continue;
    for (const slot of gun.attachments) {
      if (!hasSocket(slot.attachmentNameParent)) continue;
      if (gunModel.attachments[slot.attachmentNameParent]) continue;
      const positioned = slot.parts.filter((p) => {
        const model = project.scripts.models[p.modelId];
        return model && hasSocket(slot.attachmentNameSelf) && model.attachments[slot.attachmentNameSelf];
      });
      if (!positioned.length) continue;

      out.push(finding(`${gun.id}:${slot.id}:parent`, {
        rule: 'GW008', severity: 'warning',
        gun: gun.id, station: 'attachments', path: `scripts.items.${gun.id}.attachments`,
        title: 'Mount point missing',
        why: `The gun has no "${slot.attachmentNameParent}" point, so the part sits at its center.`,
        howToFix: 'Add that mount point in Attachments.',
        detail: `model "${gun.modelId}" has no attachment "${slot.attachmentNameParent}", used by ${positioned.map((p) => p.itemFullType).join(', ')}`,
      }));
    }
  }
  return out;
};

const gw009: Rule = ({ project }) => {
  const out: Finding[] = [];
  const attachable = new Set<string>();
  for (const item of Object.values(project.scripts.items)) {
    if (!isWeapon(item)) continue;
    for (const slot of item.attachments) for (const part of slot.parts) attachable.add(qualifyPart(part.itemFullType, item.module));
  }

  for (const fullType of [...attachable].sort()) {
    const part = project.scripts.items[fullType];
    if (!part || part.staticModel) continue;
    out.push(finding(fullType, {
      rule: 'GW009', severity: 'warning', station: 'attachments', item: fullType, path: `scripts.items.${fullType}`,
      title: 'Invisible in the hand',
      why: 'It has no model to show when it is held.',
      howToFix: part.worldStaticModel
        ? 'Use its ground model.'
        : 'Give the part a model in the Model station.',
      detail: `item "${fullType}" is attachable but has no StaticModel`,
      fix: part.worldStaticModel
        ? { label: 'Use the ground model', kind: 'copyWorldStaticModel', args: { fullType } }
        : undefined,
    }));
  }
  return out;
};

const gw010: Rule = ({ project }) => {
  const out: Finding[] = [];
  for (const [fullType, entry] of Object.entries(project.gunworks.weapons)) {
    for (const profile of entry.reload) {
      if (!isMagArchetype(profile.archetype)) continue;
      const unload = profile.stages.unload;
      if (!unload?.clipId) continue;
      const clip = project.anims.clips[unload.clipId];
      if (clip?.reverseOf) continue;
      const node = clip && Object.values(project.anims.nodes).find((n) => n.animName === clip.animName);
      if (!node || node.reverse) continue;

      out.push(finding(`${fullType}:${profile.id}`, {
        rule: 'GW010', severity: 'warning',
        gun: fullType, station: 'animation', path: `anims.nodes.${node.id}`,
        title: 'Unload plays forwards',
        why: 'It reuses the load animation, so unloading looks like loading.',
        howToFix: 'Turn on "play backwards" for the unload step.',
        detail: `node "${node.nodeName}" is a magazine unload without m_AnimReverse`,
        fix: { label: 'Play it backwards', kind: 'setNodeReverse', args: { nodeId: node.id } },
      }));
    }
  }
  return out;
};

const requireSwmg: Rule = ({ project }) => {
  if (project.meta.require.includes('SWMG')) return [];
  const usesGunworks = Object.keys(project.gunworks.weapons).length > 0;
  if (!usesGunworks) return [];
  return [finding('meta', {
    rule: 'PACK001', severity: 'blocker', tab: 'guns',
    title: 'Gunworks not required',
    why: 'The mod may load before Gunworks and fail.',
    howToFix: 'Add Gunworks as a requirement.',
    detail: 'mod.info require= does not list SWMG',
    fix: { label: 'Require Gunworks', kind: 'addRequire', args: { modId: 'SWMG' } },
  })];
};

function renameTarget(p: WeaponPackProject, id: string): { gun?: string; item?: string; station: StationId } {
  const item = p.scripts.items[id];
  return item && isWeapon(item) ? { gun: id, station: 'text' } : { item: id, station: 'text' };
}

const duplicateFullTypes: Rule = ({ project }) => {
  const seen = new Map<string, string[]>();
  for (const item of Object.values(project.scripts.items)) {
    const ft = `${item.module}.${item.name}`;
    seen.set(ft, [...(seen.get(ft) ?? []), item.id]);
  }
  return [...seen].filter(([, ids]) => ids.length > 1).sort().map(([ft, ids]) => finding(ft, {
    rule: 'PACK002', severity: 'blocker', ...renameTarget(project, ids[ids.length - 1]),
    title: `Duplicate item "${ft}"`,
    why: 'The game keeps only one of them.',
    howToFix: 'Rename one.',
    detail: `${ids.length} items share fullType ${ft}`,
  }));
};

const unregisteredAmmo: Rule = ({ project, guns }) => {
  const declared = new Set(project.scripts.registries.ammoTypes.map((a) => a.id.toLowerCase()));
  const ours = `${project.meta.modId.toLowerCase()}:`;
  const used = new Map<string, string>();
  for (const gun of guns) {
    if (gun.ammoType && !declared.has(gun.ammoType.toLowerCase()) && gun.ammoType.toLowerCase().startsWith(ours)) {
      used.set(gun.ammoType, gun.id);
    }
  }
  return [...used].sort().map(([ammo, gunId]) => finding(ammo, {
    rule: 'PACK003', severity: 'blocker', gun: gunId, station: 'ammo',
    title: 'Unknown ammo type',
    why: "The gun won't accept any rounds.",
    howToFix: 'Add the ammo type.',
    detail: `AmmoType "${ammo}" is not in registries.lua`,
    fix: { label: 'Add the ammo type', kind: 'addAmmoType', args: { ammoType: ammo } },
  }));
};

const ambiguousWhen: Rule = ({ project }) => {
  const out: Finding[] = [];
  for (const [fullType, entry] of Object.entries(project.gunworks.weapons)) {
    const live = entry.reload.filter((r) => !isPlaceholderReload(r));
    if (live.length < 2) continue;
    const bare = live.filter((r) => !r.when);
    if (!bare.length) continue;
    out.push(finding(fullType, {
      rule: 'PACK004', severity: 'warning',
      gun: fullType, station: 'animation', path: `gunworks.weapons.${fullType}.reload`,
      title: 'Unpredictable reload',
      why: 'One of its reloads has no condition, so which one plays can change between launches.',
      howToFix: 'Give every reload a condition.',
      detail: `${bare.length} of ${live.length} reload profiles have no when clause`,
    }));
  }
  return out;
};

const markerRange: Rule = ({ project }) => {
  const out: Finding[] = [];
  const check = (where: string, id: string, events: ClipEvent[], gun?: string) => {
    for (const [i, e] of events.entries()) {
      if (e.timePc === undefined) continue;
      if (e.timePc >= 0 && e.timePc <= 1) continue;
      out.push(finding(`${id}:${i}`, {
        rule: 'ANIM001', severity: 'blocker', gun: gun ?? gunForClip(project, id), tab: 'guns', station: 'animation', path: `anims.clips.${id}.events`,
        title: 'Event never fires',
        why: 'It sits outside the animation.',
        howToFix: 'Drag it back onto the timeline.',
        detail: `${where} event "${e.event}" has m_TimePc ${e.timePc}, which must be between 0 and 1`,
      }));
    }
  };
  for (const [id, clip] of Object.entries(project.anims.clips)) check('clip', id, clip.events);
  for (const [id, node] of Object.entries(project.anims.nodes)) check('node', id, node.events);
  return out;
};

const gwSetPartTargets: Rule = ({ project, guns }) => {
  const known = new Set<string>();
  for (const gun of guns) for (const slot of gun.attachments) known.add(slot.partType);
  if (!known.size) return [];

  const out: Finding[] = [];
  for (const [id, clip] of Object.entries(project.anims.clips)) {
    for (const [i, e] of clip.events.entries()) {
      if (e.event !== 'gwSetPart' || !e.value) continue;
      const partType = e.value.split('=')[0];
      if (!partType || known.has(partType)) continue;
      out.push(finding(`${id}:${i}`, {
        rule: 'ANIM002', severity: 'warning', gun: gunForClip(project, id), tab: 'guns', station: 'animation', path: `anims.clips.${id}.events`,
        title: 'Part swap does nothing',
        why: `The gun has no "${partType}" mount.`,
        howToFix: 'Pick a mount this gun has, or add it in Attachments.',
        detail: `gwSetPart value "${e.value}" names PartType "${partType}", which no gun in this project mounts`,
      }));
    }
  }
  return out;
};

const incompletePartRules: Rule = ({ project }) => {
  const gw = project.gunworks;
  const out: Finding[] = [];

  const pair = (
    id: string, label: string, field: string,
    pairs: Array<[string, string]>, verb: string,
  ) => {
    pairs.forEach(([a, b], i) => {
      if (a.trim() && b.trim()) return;
      out.push(finding(`${id}:${i}`, {
        rule: 'PARTS002', severity: 'warning', station: 'rules', tab: 'parts',
        title: `Empty ${label}`,
        why: `One half is blank, so the parts ${verb} anyway.`,
        howToFix: 'Name both parts, or remove the rule.',
        detail: `${field} entry ${i} is ["${a}", "${b}"]`,
      }));
    });
  };

  pair('upgrade', 'rule', 'upgradeExclusives', gw.upgradeExclusives, 'can still share the gun');
  pair('rail', 'rail rule', 'railing.exclusives', gw.railing.exclusives, 'can still share the rail');
  pair('dynamic', 'pairing', 'dynamicPairs', gw.dynamicPairs, 'never swap');

  gw.requiredAttachments.forEach((r, i) => {
    const parents = Array.isArray(r.parents) ? r.parents : [...(r.parents.all ?? []), ...(r.parents.any ?? [])];
    const named = parents.filter((x) => x.trim());
    if (r.childType.trim() && named.length) return;
    out.push(finding(`required:${i}`, {
      rule: 'PARTS002', severity: 'warning', station: 'rules', tab: 'parts',
      title: r.childType.trim() ? `${r.childType.split('.').pop()} needs nothing` : 'Rule names no part',
      why: r.childType.trim()
        ? 'It can be fitted any time.'
        : 'It never applies.',
      howToFix: 'Name the part and what it needs, or remove the rule.',
      detail: `requiredAttachments entry ${i}: child "${r.childType}", ${named.length} parent(s)`,
    }));
  });

  gw.underbarrels.forEach((u, i) => {
    if (u.attachmentType.trim() && u.underbarrelType.trim()) return;
    out.push(finding(`underbarrel:${i}`, {
      rule: 'PARTS002', severity: 'warning', station: 'attachments', tab: 'parts',
      title: 'Unfinished underbarrel weapon',
      why: 'It needs the part on the gun and the weapon it becomes.',
      howToFix: 'Name both items, or remove it.',
      detail: `underbarrels entry ${i}: "${u.attachmentType}" -> "${u.underbarrelType}"`,
    }));
  });

  const knifeGun = Object.values(gw.bayonets.mountable).flat()[0] ?? Object.keys(gw.bayonets.integrated)[0];
  gw.bayonets.knives.forEach((k, i) => {
    if (k.knifeType.trim() && k.bayonetType.trim() && k.spearType.trim()) return;
    out.push(finding(`knife:${i}`, {
      rule: 'PARTS002', severity: 'warning', station: 'attachments', gun: knifeGun, tab: 'guns',
      title: 'Unfinished bayonet',
      why: 'It needs the knife, the bayonet part and the spear.',
      howToFix: 'Fill all three, or remove it.',
      detail: `bayonets.knives entry ${i}: "${k.knifeType}" / "${k.bayonetType}" / "${k.spearType}"`,
    }));
  });

  for (const [system, entries] of [['bipod', gw.foldingBipod], ['stock', gw.foldingStock]] as const) {
    for (const [weapon, e] of Object.entries(entries)) {
      if (e.models?.folded?.trim() && e.models?.deployed?.trim()) continue;
      const a = e.attachments;
      if (a) {
        if (a.partType.trim() && a.folded.trim() && a.deployed.trim()) continue;
        out.push(finding(`folding:${system}:${weapon}`, {
          rule: 'PARTS002', severity: 'warning', gun: weapon, station: 'attachments',
          title: `Folding ${system} missing a part`,
          why: 'One position has no part, so folding just takes it off.',
          howToFix: 'Fill in the missing part in Attachments, under Bayonets.',
          detail: `folding ${system} on "${weapon}": folded "${a.folded}", deployed "${a.deployed}", mount kind "${a.partType}"`,
        }));
        continue;
      }
      out.push(finding(`folding:${system}:${weapon}`, {
        rule: 'PARTS002', severity: 'warning', gun: weapon, station: 'attachments',
        title: `Unfinished folding ${system}`,
        why: "Folding doesn't change how the gun looks.",
        howToFix: 'Pick the part that folds, or a gun model for each position.',
        detail: `folding ${system} on "${weapon}": folded "${e.models?.folded ?? ''}", deployed "${e.models?.deployed ?? ''}"`,
      }));
    }
  }

  return out;
};

const craftRecipes: Rule = ({ project }) => {
  const out: Finding[] = [];
  const places = new Set<string>(CRAFT_PLACES);
  const known = new Set(Object.keys(project.scripts.items));
  const seenNames = new Map<string, string>();

  for (const [id, r] of Object.entries(project.scripts.recipes)) {
    const label = r.name?.trim() || id;

    if (!r.outputs.some((o) => o.item.trim())) {
      out.push(finding(`${id}:output`, {
        rule: 'CRAFT001', severity: 'blocker', station: 'craft', tab: 'recipes', path: `scripts.recipes.${id}`,
        title: `"${label}" makes nothing`,
        why: 'The player loses the ingredients.',
        howToFix: 'Name what it makes.',
        detail: `recipe "${label}" has no output item`,
      }));
    }

    const usable = r.inputs.filter((i) => (i.items ?? []).some((x) => x.trim()) || (i.tags ?? []).some((x) => x.trim()));
    if (!usable.length) {
      out.push(finding(`${id}:input`, {
        rule: 'CRAFT002', severity: 'blocker', station: 'craft', tab: 'recipes', path: `scripts.recipes.${id}`,
        title: `"${label}" has no ingredients`,
        why: 'Players can make it for free, as often as they want.',
        howToFix: 'Add an ingredient.',
        detail: `recipe "${label}" has no usable input line`,
      }));
    } else if (usable.every((i) => i.keep)) {
      out.push(finding(`${id}:input`, {
        rule: 'CRAFT002', severity: 'warning', station: 'craft', tab: 'recipes', path: `scripts.recipes.${id}`,
        title: `"${label}" uses nothing up`,
        why: "Every ingredient is a kept tool, so it's free to make.",
        howToFix: 'Add a material that gets used up.',
        detail: `recipe "${label}" has only mode:keep inputs`,
      }));
    }

    if (!r.tags.some((t) => places.has(t))) {
      out.push(finding(`${id}:where`, {
        rule: 'CRAFT003', severity: 'warning', station: 'craft', tab: 'recipes', path: `scripts.recipes.${id}`,
        title: `"${label}" can't be crafted`,
        why: "It isn't set to be made anywhere.",
        howToFix: "Pick where it's made: in the hands, on a surface or at a workstation.",
        detail: `recipe "${label}" has no place tag (one of ${[...places].join(', ')})`,
      }));
    }

    for (const [i, input] of r.inputs.entries()) {
      const toolish = (input.tags ?? []).some((t) => TOOL_TAG.test(t))
        || (input.flags ?? []).some((f) => /Degrade|IsNotDull|Sharpness/.test(f));
      if (!toolish || input.keep) continue;
      out.push(finding(`${id}:tool:${i}`, {
        rule: 'CRAFT004', severity: 'warning', station: 'craft', tab: 'recipes', path: `scripts.recipes.${id}`,
        title: `"${label}" uses up its tool`,
        why: 'Ingredients are used up unless marked as kept.',
        howToFix: 'Mark it as a tool.',
        detail: `recipe "${label}" input ${i} looks like a tool but has no mode:keep`,
      }));
    }

    const prev = seenNames.get(label);
    if (prev) {
      out.push(finding(`${id}:dup`, {
        rule: 'CRAFT001', severity: 'blocker', station: 'craft', tab: 'recipes', path: `scripts.recipes.${id}`,
        title: `Duplicate recipe "${label}"`,
        why: 'The game keeps only one of them.',
        howToFix: 'Rename one.',
        detail: `recipes "${prev}" and "${id}" share the name "${label}"`,
      }));
    }
    seenNames.set(label, id);

    for (const o of r.outputs) {
      const item = o.item.trim();
      const ours = [project.meta.modId, project.layout.defaultModule].some((m) => m && item.startsWith(`${m}.`));
      if (!item || !ours || known.has(item)) continue;
      out.push(finding(`${id}:unknown:${item}`, {
        rule: 'CRAFT002', severity: 'warning', station: 'craft', tab: 'recipes', path: `scripts.recipes.${id}`,
        title: `"${label}" makes an unknown item`,
        why: `Nothing here is called ${item}, so it makes nothing.`,
        howToFix: "Pick one of this project's items, or check the spelling.",
        detail: `recipe "${label}" output "${item}" is not an item in this project`,
      }));
    }
  }
  return out;
};

const TOOL_TAG = /screwdriver|hammer|knife|saw|wrench|pliers|file|chisel|scissors|drill|tongs|anvil|crucible|needle|awl|shovel|axe/i;

const HAND_MARKERS = new Set(['gwSetProp', 'gwSetHandProp', 'gwPartToHand']);

const carriedModel = (def: ItemDef): string | undefined =>
  def.tags.some((t) => t.toLowerCase().endsWith('useworldstaticmodel')) ? def.worldStaticModel : def.staticModel;

const propsWithoutModels: Rule = ({ project }) => {
  const out: Finding[] = [];

  const gunOf = new Map<string, string>();
  for (const [fullType, entry] of Object.entries(project.gunworks.weapons)) {
    for (const profile of entry.reload) {
      for (const def of Object.values(profile.stages)) {
        if (def?.clipId) gunOf.set(def.clipId, fullType);
      }
    }
  }

  for (const [clipId, clip] of Object.entries(project.anims.clips)) {
    const gun = gunOf.get(clipId);
    const held = new Set(clip.events.filter((e) => HAND_MARKERS.has(e.event) && e.value).map((e) => e.value as string));
    for (const item of propItems(clip.events)) {
      const def = project.scripts.items[item];
      const stock = def ? undefined : vanillaRound(item);
      if (held.has(item) && def && !isWeapon(def) && !carriedModel(def)) {
        out.push(finding(`${clipId}:${item}`, {
          rule: 'ANIM003', severity: 'warning',
          gun, station: 'animation', path: `anims.clips.${clipId}.events`,
          title: `${item.split('.').pop()} invisible in reload`,
          why: "It has no model to show when it is held. The preview shows it, but the game won't.",
          howToFix: def.worldStaticModel ? 'Use its ground model.' : 'Give the item a model in the Model station.',
          detail: `"${item}" is put in a hand by clip "${clipId}" but has no StaticModel`,
          fix: def.worldStaticModel
            ? { label: 'Use the ground model', kind: 'copyWorldStaticModel', args: { fullType: item } }
            : undefined,
        }));
        continue;
      }
      if (stock && held.has(item)) {
        out.push(finding(`${clipId}:${item}`, {
          rule: 'ANIM003', severity: 'warning',
          gun, station: 'animation', path: `anims.clips.${clipId}.events`,
          title: `${item.split('.').pop()} invisible in reload`,
          why: `${stock.label} rounds have no model to show when they are held.`,
          howToFix: 'Use a hidden stand-in item for the hand. The real round still loads.',
          detail: `"${item}" has no StaticModel`,
          fix: { label: 'Add a stand-in', kind: 'carryStandIn', args: { item, module: gun ? gun.split('.')[0] : project.meta.modId } },
        }));
        continue;
      }
      if (held.has(item) && def && !isWeapon(def)) continue;
      if (propRender(project, gun ?? '', item)) continue;
      const known = Boolean(def);
      out.push(finding(`${clipId}:${item}`, {
        rule: 'ANIM003', severity: 'warning',
        gun, station: 'animation', path: `anims.clips.${clipId}.events`,
        title: `${item.split('.').pop()} invisible in reload`,
        why: known
          ? 'It has no model to show when it is held.'
          : "It isn't in this project.",
        howToFix: known
          ? 'Give the item a model in the Model station.'
          : 'Check the spelling or pick it from the list. Items from other mods are fine.',
        detail: known
          ? `"${item}" is moved by an event on clip "${clipId}" but has no StaticModel or WorldStaticModel`
          : `"${item}" is moved by an event on clip "${clipId}" and isn't an item in this project`,
      }));
    }
  }
  return out;
};

const unsatisfiableRequirement: Rule = ({ project, guns }) => {
  const out: Finding[] = [];
  const rules = project.gunworks.requiredAttachments;
  if (!rules.length) return out;

  const provided = new Set<string>();
  for (const item of Object.values(project.scripts.items)) {
    provided.add(item.id);
    if (item.partType) provided.add(item.partType);
  }
  for (const gun of guns) for (const slot of gun.attachments) provided.add(slot.partType);

  const parentsOf = (r: (typeof rules)[number]): string[] =>
    (Array.isArray(r.parents) ? r.parents : [...(r.parents.all ?? []), ...(r.parents.any ?? [])]);

  for (const r of [...rules].sort((a, b) => a.childType.localeCompare(b.childType))) {
    const ours = parentsOf(r).filter((x) => x.startsWith(`${project.meta.modId}.`));
    const missing = ours.filter((x) => !provided.has(x));
    if (missing.length) {
      out.push(finding(`${r.childType}:missing`, {
        rule: 'PARTS001', severity: 'warning', station: 'rules', tab: 'parts',
        title: 'Part can never be fitted',
        why: `It needs ${missing.join(', ')} fitted first, which this project doesn't have.`,
        howToFix: 'Add that part, or drop the requirement.',
        detail: `RequiredAttachment rule for "${r.childType}" names unknown parent(s): ${missing.join(', ')}`,
      }));
    }
  }

  const requires = new Map(rules.map((r) => [r.childType, new Set(parentsOf(r))]));
  for (const [child, parents] of [...requires].sort((a, b) => a[0].localeCompare(b[0]))) {
    for (const parent of [...parents].sort()) {
      if (!requires.get(parent)?.has(child)) continue;
      if (child > parent) continue;
      out.push(finding(`${child}:${parent}:cycle`, {
        rule: 'PARTS001', severity: 'blocker', station: 'rules', tab: 'parts',
        title: 'Parts need each other',
        why: 'Each needs the other fitted first, so neither fits.',
        howToFix: 'Remove one requirement.',
        detail: `RequiredAttachment cycle between "${child}" and "${parent}"`,
      }));
    }
  }
  return out;
};

const missingMagazine: Rule = ({ project, guns }) => {
  const out: Finding[] = [];
  for (const gun of guns) {
    const reload = project.gunworks.weapons[gun.id]?.reload?.[0];
    if (!reload || isNonMagArchetype(reload.archetype)) continue;
    if (gun.magazineType) continue;
    out.push(finding(gun.id, {
      rule: 'AMMO001', severity: 'blocker', gun: gun.id, station: 'ammo',
      title: 'No magazine',
      why: "This gun won't reload in game.",
      howToFix: 'Create a magazine, or change how it feeds.',
      detail: `${gun.id} has archetype "${reload.archetype}" but no MagazineType`,
      fix: { label: 'Create a magazine', kind: 'createMagazine', args: { fullType: gun.id } },
    }));
  }
  return out;
};

const missingTexture: Rule = ({ project, guns }) => {
  const out: Finding[] = [];
  for (const gun of guns) {
    const model = project.scripts.models[gun.modelId];
    if (!model?.meshAssetId || model.textureAssetId) continue;
    if (project.assets.records[model.meshAssetId]?.origin === 'external') continue;
    out.push(finding(gun.id, {
      rule: 'ART002', severity: 'warning', gun: gun.id, station: 'model',
      title: 'No texture',
      why: 'The gun shows plain white in game.',
      howToFix: 'Add the texture in the Model station.',
      detail: `model "${gun.modelId}" has a mesh but no texture`,
    }));
  }
  return out;
};

const neverSpawns: Rule = ({ project, guns, env }) => {
  const placed = new Set<string>();
  for (const items of lootTable(project.world.distribution).values()) for (const i of items.keys()) placed.add(i);
  const byLua = project.world.luaSpawns ?? {};
  for (const u of project.gunworks.underbarrels) placed.add(u.underbarrelType);
  return guns.filter((g) => !placed.has(g.id) && !byLua[g.id]).map((g) => {
    const twin = env.lootContainers ? suggestTwin(project, env.lootContainers, g.id) : null;
    return finding(g.id, {
      rule: 'WORLD001', severity: 'warning', gun: g.id, station: 'loot',
      title: 'Never spawns',
      why: "It isn't in any loot container, so players can only get it with cheats.",
      howToFix: twin
        ? `Spawn it where the ${twin.replace(/^Base\./, '')} does, half as often, or pick containers in Where it spawns.`
        : 'Pick containers in Where it spawns.',
      detail: `no distribution entry places ${g.id}`,
      fix: twin
        ? { label: `Spawn it like the ${twin.replace(/^Base\./, '')}`, kind: 'seedDistribution', args: { fullType: g.id, spots: spawnLike(env.lootContainers!, twin, 0.5) } }
        : undefined,
    });
  });
};

const unknownContainers: Rule = ({ project, env }) => {
  const known = env.lootContainers ?? {};
  if (!Object.keys(known).length) return [];
  const out: Finding[] = [];
  for (const [container, items] of lootTable(project.world.distribution)) {
    if (known[container]) continue;
    const first = [...items.keys()][0];
    const def = project.scripts.items[first];
    const gun = def && isWeapon(def) ? first : undefined;
    out.push(finding(`loot:${container}`, {
      rule: 'WORLD002', severity: 'warning', gun, item: gun ? undefined : first, station: 'loot',
      title: `Unknown container ${container}`,
      why: `No game or mod defines it, so ${items.size === 1 ? 'this item' : `these ${items.size} items`} never spawn there.`,
      howToFix: 'Check the spelling or pick it from the list.',
      detail: `${container} is not in ProceduralDistributions.list: ${[...items.keys()].join(', ')}`,
    }));
  }
  return out;
};

const unusedAmmo: Rule = ({ project }) => {
  const out: Finding[] = [];
  const guns = Object.values(project.scripts.items).filter(isWeapon);
  const recipes = Object.values(project.scripts.recipes ?? {}).map((r) => JSON.stringify(r));
  for (const item of Object.values(project.scripts.items)) {
    if (item.kind !== 'ammo' && item.kind !== 'magazine') continue;
    if (itemUsers(project, item.id).length) continue;
    if (guns.some((g) => gunMagazines(project, g.id).includes(item.id))) continue;
    if (recipes.some((r) => r.includes(`"${item.id}"`))) continue;
    const round = item.kind === 'ammo';
    out.push(finding(item.id, {
      rule: 'AMMO002', severity: 'warning', item: item.id, station: 'ammo',
      title: round ? 'Unused round' : 'Unused magazine',
      why: 'No gun uses it, but it still spawns in the world.',
      howToFix: round ? 'Give a gun this round, or remove it.' : 'Give a gun this magazine, or remove it.',
      detail: `${item.id} is used by no gun, magazine, reload or recipe`,
      fix: { label: 'Remove the item', kind: 'removeItem', args: { fullType: item.id } },
    }));
  }
  return out;
};

const missingIcons: Rule = ({ project, env }) => {
  const out: Finding[] = [];
  for (const item of Object.values(project.scripts.items)) {
    if (!item.icon) continue;
    if (item.iconAssetId && project.assets.records[item.iconAssetId]) continue;
    if (env.gameIcons?.has(item.icon.toLowerCase())) continue;
    out.push(finding(item.id, {
      rule: 'ART001', severity: 'warning', gun: isWeapon(item) ? item.id : undefined,
      item: isWeapon(item) ? undefined : item.id, station: 'icon',
      title: 'No item icon',
      why: 'It shows a missing-image square in the inventory.',
      howToFix: 'Render one in the Icon station, or import one.',
      detail: `item "${item.id}" names icon "${item.icon}" with no image`,
      fix: { label: 'Render an icon', kind: 'renderIcon', args: { fullType: item.id } },
    }));
  }
  return out;
};

const missingTranslations: Rule = ({ project }) => {
  const names = project.i18n.entries['ItemName'] ?? {};
  const out: Finding[] = [];
  for (const item of Object.values(project.scripts.items)) {
    const key = `${item.module}.${item.name}`;
    if (names[key]?.EN) continue;
    out.push(finding(item.id, {
      rule: 'TEXT001', severity: 'warning', gun: isWeapon(item) ? item.id : undefined, item: isWeapon(item) ? undefined : item.id, station: 'text',
      title: "Name can't be translated",
      why: "It has no entry in the translation file, so every language shows the same name.",
      howToFix: 'Set the name in the Text station.',
      detail: `ItemName.json has no EN entry for ${key}`,
      fix: { label: 'Use the display name', kind: 'seedTranslation', args: { fullType: item.id } },
    }));
  }
  return out;
};

const magazineCopyOnGun: Rule = ({ project, guns }) => guns
  .filter((g) => {
    const profile = project.gunworks.weapons[g.id]?.reload[0];
    const key = profile?.style === 'attachments' ? profile.attachments?.magPart : undefined;
    const shown = key ? profile!.attachments?.parts?.[key]?.itemType : undefined;
    return Boolean(shown && project.scripts.items[shown]?.kind !== 'magazine' && g.magazineType && project.scripts.items[g.magazineType]);
  })
  .map((g) => finding(g.id, {
    rule: 'GW018', severity: 'warning', gun: g.id, station: 'animation', path: `gunworks.weapons.${g.id}.reload`,
    title: 'Magazine drops off after loading',
    why: "The gun shows a copy of the magazine, and Gunworks removes anything on that mount that isn't the magazine itself.",
    howToFix: 'Show the magazine itself instead of a copy.',
    detail: `reload profile of "${g.id}" moves "${project.gunworks.weapons[g.id].reload[0].attachments?.parts?.[project.gunworks.weapons[g.id].reload[0].attachments!.magPart!]?.itemType}", which is not a magazine`,
    fix: { label: 'Show the magazine itself', kind: 'magazineAsPart', args: { fullType: g.id } },
  }));

const emptyRoundFamily: Rule = ({ project }) => {
  const { families, itemFamilies, familySources = {} } = project.gunworks.ammo;
  return Object.entries(itemFamilies)
    .filter(([family, items]) => items.length && !families[family]?.length)
    .filter(([family]) => !project.meta.require.includes(familySources[family] ?? '\u0000'))
    .map(([family, items]) => {
      const gun = items.find((i) => { const it = project.scripts.items[i]; return it && isWeapon(it); });
      const from = familySources[family];
      if (from) {
        return finding(`family:${family}`, {
          rule: 'GW017', severity: 'warning', gun, station: 'ammo', path: `gunworks.ammo.familySources.${family}`,
          title: 'Right-click throws an error without its mod',
          why: `Its "${family}" rounds come from ${from}, which this pack doesn't require.`,
          howToFix: `Require ${from}, or pick another round family.`,
          detail: `family "${family}" is registered by ${from}; meta.require is [${project.meta.require.join(', ')}]`,
          fix: { label: `Require ${from}`, kind: 'addRequire', args: { modId: from } },
        });
      }
      return finding(`family:${family}`, {
        rule: 'GW017', severity: 'warning', gun, station: 'ammo', path: `gunworks.ammo.itemFamilies.${family}`,
        title: 'Right-click throws an error',
        why: `It takes "${family}" rounds, but this project never defines them.`,
        howToFix: 'Remove it from that list. Keep it only if a required mod defines those rounds.',
        detail: `Ammo.RegisterItemWithFamily("${family}", { ${items.join(', ')} }) with no Ammo.RegisterAmmoFamily("${family}", ...)`,
        fix: { label: 'Remove it from the list', kind: 'dropRoundFamily', args: { family } },
      });
    });
};

const noHitChance: Rule = ({ guns }) => guns
  .filter((g) => ![...Object.keys(g.raw), ...Object.keys(g.stats)].some((k) => k.toLowerCase() === 'hitchance'))
  .map((g) => {
    const m = missingHandling(g);
    return finding(g.id, {
      rule: 'GUN001', severity: 'warning', gun: g.id, station: 'stats', path: `scripts.items.${g.id}.stats`,
      title: 'No hit chance',
      why: 'The game reads it as zero, so the gun rarely hits. Shots also cost endurance and sound wrong.',
      howToFix: 'Copy the handling from the closest vanilla gun. You can change it later.',
      detail: `no HitChance on "${g.id}"; would add ${[...Object.keys(m.stats), ...Object.keys(m.raw)].join(', ')}`,
      fix: { label: `Copy the ${m.like.split('.').pop()} handling`, kind: 'fillHandling', args: { fullType: g.id } },
    });
  });

const styleSteps: Rule = ({ project }) => {
  const out: Finding[] = [];
  for (const [fullType, entry] of Object.entries(project.gunworks.weapons)) {
    const profile = entry.reload[0];
    const style = profile ? activeStyle(profile) : undefined;
    if (!profile || !style || !profile.stages.load?.clipId) continue;
    const missing = style.stages.filter((s) => !profile.stages[s]?.clipId);
    if (!missing.length) continue;
    out.push(finding(`${fullType}:style`, {
      rule: 'ANIM004', severity: 'warning',
      gun: fullType, station: 'animation', path: `gunworks.weapons.${fullType}.reload.0.stages`,
      title: `${style.label}: ${missing.map((s) => STAGE_LABEL[s].toLowerCase()).join(', ')} not animated yet`,
      why: 'Steps without their own animation play the full reload animation instead.',
      howToFix: 'Edit the reload in Survivor Studio.',
      detail: `style "${style.id}" uses ${missing.join(', ')} with no clip`,
    }));
  }
  return out;
};

export const RULES: Rule[] = [
  gw001, gw002, gw004, gw011, gw016, gw005, gw006, gw007, gw008, gw009, gw010, gw012, gw013, gw014, gw015,
  requireSwmg, duplicateFullTypes, unregisteredAmmo, ambiguousWhen, unsatisfiableRequirement,
  missingMagazine, missingTexture, noHitChance, emptyRoundFamily, magazineCopyOnGun,
  markerRange, gwSetPartTargets, propsWithoutModels, incompletePartRules, craftRecipes, unknownContainers,
  neverSpawns, missingIcons, missingTranslations, styleSteps, unusedAmmo,
];

export const RULE_IDS = [
  'GW001', 'GW002', 'GW003', 'GW004', 'GW005', 'GW006', 'GW007', 'GW008', 'GW009', 'GW010',
  'GW011', 'GW012', 'GW013', 'GW014', 'GW015', 'GW016', 'GW017', 'GW018',
  'PACK001', 'PACK002', 'PACK003', 'PACK004', 'PARTS001', 'PARTS002', 'AMMO001', 'AMMO002',
  'ANIM001', 'ANIM002', 'ANIM003', 'ANIM004', 'CRAFT001', 'CRAFT002', 'CRAFT003', 'CRAFT004',
  'WORLD001', 'WORLD002', 'ART001', 'ART002', 'TEXT001', 'GUN001',
] as const;
