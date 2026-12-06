import schema from './schema.json';

export type GunworksSchema = typeof schema;
export const GUNWORKS_SCHEMA = schema;

export const STAT_REGISTRY = schema.stats as Record<string, { get: string; set: string }>;
export type StatName = keyof typeof schema.stats & string;

export const STAT_NAMES = Object.keys(STAT_REGISTRY).sort() as StatName[];
export const isStatName = (s: string): s is StatName => Object.prototype.hasOwnProperty.call(STAT_REGISTRY, s);

export const isBooleanStat = (s: StatName): boolean => /^(is|have)/.test(STAT_REGISTRY[s]?.get ?? '');

const STRING_STATS = new Set<string>([
  'WeaponSprite', 'AmmoType', 'MagazineType', 'WeaponReloadType', 'FireMode', 'MuzzleFlashModelKey',
  'SwingSound', 'ClickSound', 'RackSound', 'BreakSound', 'ShellFallSound', 'ImpactSound',
  'DoorHitSound', 'HitFloorSound', 'BulletOutSound',
]);
export const isStringStat = (s: StatName): boolean => STRING_STATS.has(s);

const STATE_STATS = new Set<string>([
  'CurrentAmmoCount', 'Jammed', 'Condition', 'RoundChambered', 'SpentRoundChambered', 'SpentRoundCount',
  'ContainsClip', 'FireMode',
]);
export const isStateStat = (s: string): boolean => STATE_STATS.has(s);

export const MODIFIER_STATS = STAT_NAMES.filter((s) => !isStateStat(s));

export const isListStat = (s: StatName): boolean => s === 'FireModePossibilities';

export const supportsArithmetic = (s: StatName): boolean =>
  !isBooleanStat(s) && !isStringStat(s) && !isListStat(s);

export type ReloadArchetype = keyof typeof schema.archetypes.bases & string;
export type ReloadStage = keyof typeof schema.stages.spec & string;

export const ARCHETYPES = schema.archetypes.all as ReloadArchetype[];
export const NON_MAG_ARCHETYPES = new Set<string>(schema.archetypes.nonMag);
export const isNonMagArchetype = (a: string): boolean => NON_MAG_ARCHETYPES.has(a);

export const STAGE_SPEC = schema.stages.spec as Record<ReloadStage, {
  stateVar: string; finish: string; suffix: string; sound: string; startSound: string; blendTime: number;
  conditions?: Array<{ name: string; type: 'BOOL' | 'STRING'; value: string }>;
  priority?: number;
}>;
export const STAGE_EMIT_ORDER = schema.stages.emitOrder as ReloadStage[];

export const frameworkStagesFor = (a: ReloadArchetype): ReloadStage[] =>
  (schema.archetypes.bases[a]?.stages ?? []) as ReloadStage[];

const APP_STAGES: Partial<Record<ReloadArchetype, ReloadStage[]>> = { doublebarrel: ['rackAim'] };

export const isAppOnlyStage = (a: ReloadArchetype, stage: ReloadStage): boolean =>
  !!APP_STAGES[a]?.includes(stage) && !frameworkStagesFor(a).includes(stage);

export const stagesFor = (a: ReloadArchetype): ReloadStage[] =>
  [...frameworkStagesFor(a), ...(APP_STAGES[a] ?? []).filter((s) => !frameworkStagesFor(a).includes(s))];

export function defaultBaseClip(a: ReloadArchetype, stage: ReloadStage): string | null {
  const b = schema.archetypes.bases[a] as { load?: string; rack?: string; rackAim?: string } | undefined;
  if (!b) return null;
  if (stage === 'rack' || stage === 'rackOpen' || stage === 'rackClose') return b.rack ?? null;
  if (stage === 'rackAim') return b.rackAim ?? null;
  return b.load ?? null;
}

export const ANIM_VARS = schema.animVars;
export type GwEventName = keyof typeof schema.events & string;
export const GW_EVENTS = schema.events as Record<GwEventName, {
  slot: string; valueKind: string; clears: boolean; doc: string;
}>;
export const GW_EVENT_NAMES = Object.keys(GW_EVENTS) as GwEventName[];

export const NODE_INVARIANTS = schema.nodeInvariants;
