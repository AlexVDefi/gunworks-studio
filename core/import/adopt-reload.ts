import { STAGE_SPEC, type ReloadStage } from '../gunworks/stat-registry';
import { magazinePart } from '../anim/prop-choices';
import { isPropEvent } from '../anim/markers';
import {
  isMagArchetype, type AssetRecord, type ClipDef, type ExternalIndex, type ImportedAnimNode, type ImportedClip,
  type ReloadArchetype, type ReloadProfile, type WeaponPackProject,
} from '../model/project';

export interface ResolvedClip { record: AssetRecord; seconds: number; sourceAnimName?: string | null }

export interface ModReloadStage { stage: ReloadStage; node: ImportedAnimNode; clip: ImportedClip }

export interface ModReload {
  profile: Record<string, unknown> | null;
  animId: string | null;
  stages: ModReloadStage[];
}

const GW_VAR = 'GunworksReloadAnim';
const SUFFIX: Record<string, ReloadStage> = { Load: 'load', LoadShort: 'loadShort', Rack: 'rack', RackAim: 'rackAim', Unload: 'unload' };
const truthy = (v: string) => v.toLowerCase() === 'true';

function stageOf(node: ImportedAnimNode): ReloadStage | null {
  let best: { stage: ReloadStage; n: number } | null = null;
  for (const [stage, spec] of Object.entries(STAGE_SPEC) as Array<[ReloadStage, (typeof STAGE_SPEC)[ReloadStage]]>) {
    const has = (name: string, value: string) => node.conditions.some((c) => c.name === name && c.value.toLowerCase() === value.toLowerCase());
    if (!node.conditions.some((c) => c.name === spec.stateVar && truthy(c.value))) continue;
    if (!(spec.conditions ?? []).every((c) => has(c.name, c.value))) continue;
    const n = (spec.conditions ?? []).length;
    if (!best || n > best.n) best = { stage, n };
  }
  return best?.stage ?? null;
}

export function modReload(idx: ExternalIndex, fullType: string): ModReload {
  const regs = (idx.reloadRegs ?? []).filter((r) => r.fullType === fullType);
  const profile = regs.find((r) => !r.profile.when)?.profile ?? null;
  const animId = typeof profile?.animId === 'string' ? profile.animId : null;
  const nodes = Object.values(idx.animNodes);
  const out: ModReloadStage[] = [];
  const take = (stage: ReloadStage | null, node: ImportedAnimNode) => {
    const clip = idx.clips[node.animName];
    if (stage && clip && !out.some((s) => s.stage === stage)) out.push({ stage, node, clip });
  };

  if (animId) {
    for (const node of nodes) {
      if (node.conditions.some((c) => c.name === GW_VAR && c.value === animId)) take(stageOf(node), node);
    }
  } else {
    const gun = (fullType.split('.').pop() ?? fullType).toLowerCase();
    for (const node of nodes) {
      const m = /^(.+)_(LoadShort|Load|RackAim|Rack|Unload)$/.exec(node.nodeName);
      const base = m?.[1].toLowerCase();
      if (m && base && base.endsWith(gun) && base.length - gun.length <= 4) take(SUFFIX[m[2]], node);
    }
  }
  return { profile, animId, stages: out };
}

export function reloadItemRefs(found: ModReload): string[] {
  const out = new Set<string>();
  const add = (v: unknown) => { if (typeof v === 'string' && v) out.add(v); };
  for (const { node } of found.stages) {
    for (const e of node.events) {
      if (!isPropEvent(e.event)) continue;
      add(e.event === 'gwSetPart' ? e.value?.split('=')[1] : e.value);
    }
  }
  const p = found.profile ?? {};
  const ps = (p.partState ?? {}) as Record<string, unknown>;
  for (const v of [...(strings(ps.props) ?? []), ...(strings(ps.ensure) ?? []), ...(strings(p.consumes) ?? [])]) add(v);
  if (Array.isArray(ps.ammoParts)) for (const a of ps.ammoParts as Array<Record<string, unknown>>) { add(a?.loaded); add(a?.unloaded); }
  add(p.magItem);
  add((p.prop as Record<string, unknown> | undefined)?.item);
  return [...out].sort();
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const strings = (v: unknown): string[] | undefined =>
  (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined);

export function adoptModReload(
  project: WeaponPackProject,
  idx: ExternalIndex,
  gun: { fullType: string; module: string; name: string },
  archetype: ReloadArchetype,
  clips: Record<string, ResolvedClip>,
  notes: string[],
): ReloadProfile | null {
  const found = modReload(idx, gun.fullType);
  if (!found.stages.length) {
    if (found.animId) notes.push(`${gun.name}: no animation in this mod plays its reload "${found.animId}", so it uses the game's reload.`);
    return null;
  }
  const p = found.profile ?? {};
  const animId = found.animId ?? `${gun.module}${gun.name}`;
  const arch = (str(p.archetype) as ReloadArchetype | undefined) ?? archetype;
  const durations = (p.durations && typeof p.durations === 'object' ? p.durations : {}) as Record<string, unknown>;

  const stages: ReloadProfile['stages'] = {};
  for (const { stage, node, clip } of found.stages) {
    const hit = clips[clip.animName.toLowerCase()];
    if (!hit) {
      notes.push(`${gun.name}: couldn't read the ${stage} animation "${clip.animName}", so that step uses the game's.`);
      continue;
    }
    const clipId = `clip-${animId}-${stage}`.toLowerCase();
    if (!project.anims.clips[clipId]) {
      project.assets.records[hit.record.id] = hit.record;
      const def: ClipDef = {
        id: clipId,
        animName: clip.animName,
        lengthSeconds: hit.seconds,
        source: clip.format === 'x'
          ? { kind: 'baseDelta', baseClip: hit.sourceAnimName ?? clip.animName, baseFrom: 'mod', deltas: {}, order: 'XYZ', mode: 'post' }
          : {
            kind: 'baseDelta', baseClip: clip.animName, baseFrom: 'authored', deltas: {}, order: 'XYZ', mode: 'post',
            authored: { assetId: hit.record.id, format: 'glb', propFix: false, sourceAnimName: hit.sourceAnimName ?? undefined },
          },
        events: node.events,
      };
      project.anims.clips[clipId] = def;
    }
    const authored = durations[stage];
    if (typeof authored === 'number' && Math.abs(authored - hit.seconds) >= 0.01) {
      notes.push(`${gun.name}: the mod times its ${stage} step at ${authored}s but the animation runs ${hit.seconds}s, so the project uses the animation's length.`);
    }
    stages[stage] = { clipId, blendTime: node.blendTime ?? STAGE_SPEC[stage].blendTime, clipLength: hit.seconds };
  }
  if (!Object.keys(stages).length) return null;

  const sprite = p.sprite as Record<string, unknown> | undefined;
  const att = p.attachments as ReloadProfile['attachments'] | undefined;
  const style = str(p.style) === 'attachment' ? 'attachments' : str(p.style);
  const profile: ReloadProfile = {
    id: `reload-${animId}`.toLowerCase(),
    animId,
    archetype: arch,
    style: (style as ReloadProfile['style'] | undefined) ?? (isMagArchetype(arch) ? 'sprite' : 'none'),
    ...(sprite && str(sprite.loaded) && str(sprite.unloaded) ? { sprite: { loaded: str(sprite.loaded)!, unloaded: str(sprite.unloaded)! } } : {}),
    ...(str(p.magItem) ?? str((p.prop as Record<string, unknown> | undefined)?.item) ? { magItem: str(p.magItem) ?? str((p.prop as Record<string, unknown>).item) } : {}),
    ...(att && typeof att === 'object' ? { attachments: att } : {}),
    shortRackAfterInsert: typeof p.shortRackAfterInsert === 'boolean' ? p.shortRackAfterInsert : isMagArchetype(arch),
    ...(typeof p.autoRack === 'boolean' ? { autoRack: p.autoRack } : {}),
    ...(strings(p.consumes)?.length ? { consumes: strings(p.consumes) } : {}),
    ...(p.partState && typeof p.partState === 'object' ? { partState: p.partState as ReloadProfile['partState'] } : {}),
    stages,
  };

  if (!found.profile && isMagArchetype(arch)) {
    const part = magazinePart(project, gun.fullType);
    if (part) {
      profile.style = 'attachments';
      profile.attachments = { magPart: 'mag', parts: { mag: part } };
    }
  }
  if (!found.profile) notes.push(`${gun.name}: this mod never set up its reload animations, so they start as a new reload here.`);
  return profile;
}
