import type { StatName } from '../gunworks/stat-registry';
import type { IconSettings } from './icon-settings';
import type { KeyCurve } from '../anim/fcurve';

export const SCHEMA_VERSION = 1;

export type Vec3 = [number, number, number];
export type ScriptValue = string | number | boolean;

export interface PackMeta {
  modId: string;
  name: string;
  description: string;
  author: string;
  versionMin: string;
  packVersion: string;
  require: string[];
  loadModAfter: string[];
  loadModBefore: string[];
  incompatible: string[];
  iconAssetId?: string;
  posterAssetId?: string;
  extraInfo?: Array<[string, string]>;
}

export interface PackLayout {
  kind: 'repo' | 'contents';
  buildFolder: string;
  mediaSplit: 'common' | 'build';
  luaNamespace: string;
  scriptFolder: string;
  defaultModule: string;
  modFolder?: string;
}

export type AssetKind = 'mesh' | 'texture' | 'sound' | 'image' | 'clip';

export interface AssetRecord {
  id: string;
  kind: AssetKind;
  name: string;
  fileName: string;
  sha256: string;
  bytes: number;
  origin: 'imported' | 'generated' | 'external';
  externalPath?: string;
  meshMeta?: { subMeshes: string[]; bones: string[]; hasSkin: boolean; triangles: number };
  clipMeta?: { animSetName: string; lengthSeconds: number; ticksPerSecond: number; bones: string[] };
  textureMeta?: { width: number; height: number };
}

export interface AssetLibrary { records: Record<string, AssetRecord> }

export type ItemKind = 'weapon' | 'magazine' | 'ammo' | 'weaponPart' | 'reloadProp' | 'fakeItem' | 'spawner' | 'generic';

export interface ItemDefBase {
  id: string;
  module: string;
  name: string;
  kind: ItemKind;
  displayName: string;
  icon: string | null;
  iconAssetId?: string;
  weight: number;
  tags: string[];
  staticModel?: string;
  worldStaticModel?: string;
  partType?: string;
  mountOn?: string[];
  raw: Record<string, ScriptValue[]>;
  omitDisplayName?: boolean;
}

export type WeaponSoundKey =
  | 'swing' | 'click' | 'rack' | 'break' | 'shellFall' | 'impact' | 'doorHit' | 'hitFloor' | 'bulletOut';

export interface AttachmentSlotDef {
  id: string;
  partType: string;
  attachmentNameSelf: string;
  attachmentNameParent: string;
  parts: Array<{ itemFullType: string; modelId: string }>;
}

export interface AttachmentTransform { offset: Vec3; rotate: Vec3; scale?: number }

export interface ModelScriptDef {
  id: string;
  meshAssetId: string;
  subMesh?: string;
  textureAssetId?: string;
  scale: number;
  isStatic: boolean;
  attachments: Record<string, AttachmentTransform>;
  shader?: string;
  invertX?: boolean;
}

export interface WeaponItemDef extends ItemDefBase {
  kind: 'weapon';
  modelId: string;
  ammoType?: string;
  magazineType?: string;
  maxAmmo?: number;
  clipSize?: number;
  weaponReloadType: string;
  fireMode?: string;
  fireModePossibilities?: string[];
  stats: Partial<Record<StatName, ScriptValue>>;
  attachments: AttachmentSlotDef[];
  sounds: Partial<Record<WeaponSoundKey, string>>;
  use?: 'firearm' | 'melee' | 'thrown' | 'spawner' | 'other';
}

export type ItemDef = ItemDefBase | WeaponItemDef;
export const isWeapon = (i: ItemDef): i is WeaponItemDef => i.kind === 'weapon';

export interface RecipeInput {
  count: number;
  items?: string[];
  tags?: string[];
  keep?: boolean;
  flags?: string[];
}

export interface RecipeOutput { item: string; count: number }

export interface RecipeDef {
  id: string;
  name: string;
  inputs: RecipeInput[];
  outputs: RecipeOutput[];
  tags: string[];
  category?: string;
  timedAction?: string;
  time?: number;
  skill?: { perk: string; level: number };
  xpAward?: { perk: string; amount: number };
  needToBeLearn?: boolean;
  autoLearn?: Array<{ perk: string; level: number }>;
  raw: Record<string, ScriptValue[]>;
}

export interface SoundScriptDef {
  id: string;
  category: string;
  clips: Array<{ assetId: string; volume?: number; distanceMax?: number }>;
}

export interface AmmoTypeReg { id: string; item: string }

export interface ScriptModel {
  items: Record<string, ItemDef>;
  models: Record<string, ModelScriptDef>;
  sounds: Record<string, SoundScriptDef>;
  recipes: Record<string, RecipeDef>;
  registries: { ammoTypes: AmmoTypeReg[]; itemTags: string[] };
  verbatim?: Array<{ module: string; type: string; name: string; text: string }>;
}

export type StatModifier =
  | { op: 'set'; stat: StatName; value: ScriptValue | string[] }
  | { op: 'multiply'; stat: StatName; factor: number }
  | { op: 'adjust'; stat: StatName; offset: number };

export interface WhenClause { attach: string; present: boolean }

export type ReloadArchetype =
  | 'magazine' | 'magazinehandgun' | 'shotgun' | 'revolver'
  | 'boltactionnomag' | 'doublebarrel' | 'lever';

export type ReloadStage =
  | 'load' | 'loadShort' | 'rack' | 'rackAim' | 'unload'
  | 'rackOpen' | 'rackClose' | 'loadChamber' | 'clip';

export type ReloadStyle = 'twoStroke' | 'lockBack' | 'openToLoad' | 'chamberFirst';

export const NON_MAG_ARCHETYPES: ReloadArchetype[] = [
  'shotgun', 'revolver', 'boltactionnomag', 'doublebarrel', 'lever',
];
export const isMagArchetype = (a: ReloadArchetype) => !NON_MAG_ARCHETYPES.includes(a);

export const ENGINE_RELOAD_TYPES = [
  'boltaction', 'boltactionnomag', 'doublebarrelshotgun', 'doublebarrelshotgunsawn',
  'handgun', 'leveraction', 'revolver', 'shotgun',
] as const;
export const isEngineReloadType = (t: string): boolean =>
  (ENGINE_RELOAD_TYPES as readonly string[]).includes(t);

export interface ReloadStageDef {
  clipId: string;
  blendTime: number;
  clipLength: number;
}

export interface ReloadProfile {
  id: string;
  animId: string;
  archetype: ReloadArchetype;
  style: 'none' | 'sprite' | 'attachments';
  sprite?: { loaded: string; unloaded: string };
  magItem?: string;
  attachments?: {
    magPart?: string;
    parts?: Record<string, { partType: string; itemType: string }>;
    states?: Record<string, { attach?: string[]; detach?: string[] }>;
    loadedState?: string;
    unloadedState?: string;
  };
  shortRackAfterInsert: boolean;
  autoRack?: boolean;
  consumes?: string[];
  partState?: {
    ammoParts?: Array<{ partType: string; loaded: string; unloaded: string }>;
    ensure?: string[];
    props?: string[];
  };
  when?: WhenClause;
  rules?: ReloadStyle;
  stages: Partial<Record<ReloadStage, ReloadStageDef>>;
}

export interface GripProfile { id: string; animId: string; when?: WhenClause; setId?: string }

export const gripProfileOf = (entry: { grip?: GripProfile[] } | undefined, variant?: string | null): GripProfile | undefined =>
  variant ? entry?.grip?.find((g) => g.id === variant) : entry?.grip?.find((g) => !g.when);

export interface GunworksWeaponEntry {
  fullType: string;
  reload: ReloadProfile[];
  grip: GripProfile[];
  animatedParts?: { attachments?: Record<string, string>; models?: { open: string; locked: string } };
  customStates?: Array<{ threshold: number; part: string; slot: string }>;
}

export interface AmmoBullet { type: string; enum?: string; profile?: string }

export interface AmmoModel {
  families: Record<string, AmmoBullet[]>;
  itemFamilies: Record<string, string[]>;
  familySources?: Record<string, string>;
  ammoStats: Record<string, StatModifier[]>;
}

export interface MagazineModel {
  profiles: Record<string, string[]>;
  weaponProfiles: Record<string, string[]>;
}

export interface RofEntry {
  rpm: number;
  burstCount?: number;
  enableSpread: boolean;
  initialSpread?: number;
  sustainedSpread?: number;
  maxSpread?: number;
}
export interface SpreadMod { sustainedSpreadMult?: number; maxSpreadMult?: number }
export interface RateOfFireModel {
  weapons: Record<string, RofEntry>;
  spreadParts: Record<string, SpreadMod>;
  spreadAmmo: Record<string, SpreadMod>;
}

export interface RailingModel {
  railings: Record<string, string[]>;
  weaponExclusions: Record<string, string[]>;
  exclusives: Array<[string, string]>;
}

export interface RequiredAttachmentRule {
  childType: string;
  parents: string[] | { all?: string[]; any?: string[] };
}

export interface FoldingEntry {
  attachments?: { partType: string; folded: string; deployed: string };
  models?: { folded: string; deployed: string };
  initialState: 'folded' | 'deployed';
  modifiers: { folded: StatModifier[]; deployed: StatModifier[] };
}

export interface IntegratedBayonetEntry {
  weaponRef?: string;
  initialState?: 'folded' | 'deployed';
  attachments?: { partType: string; deployed: string; folded: string };
  models?: { deployed: string; folded: string };
  spearType?: string;
}
export interface BayonetModel {
  mountable: Record<string, string[]>;
  knives: Array<{ knifeType: string; bayonetType: string; spearType: string }>;
  integrated: Record<string, IntegratedBayonetEntry>;
  exclusives: Array<[string, string]>;
}

export interface UnderbarrelEntry {
  attachmentType: string;
  underbarrelType: string;
  model?: 'host' | 'self';
}

export interface UniversalAttachmentModel {
  outcomes: Array<{ weaponType: string; genericItemType: string; outcomes: string[] }>;
}

export interface OrdnanceModel {
  items: Record<string, Record<string, ScriptValue>>;
  ammo: Record<string, Record<string, ScriptValue>>;
}

export interface GunworksModel {
  weapons: Record<string, GunworksWeaponEntry>;
  ammo: AmmoModel;
  magazines: MagazineModel;
  speedLoaders: Record<string, string[]>;
  rateOfFire: RateOfFireModel;
  railing: RailingModel;
  partStats: Record<string, StatModifier[]>;
  universal: UniversalAttachmentModel;
  dynamicPairs: Array<[string, string]>;
  upgradeExclusives: Array<[string, string]>;
  requiredAttachments: RequiredAttachmentRule[];
  preventRemoval: string[];
  foldingBipod: Record<string, FoldingEntry>;
  foldingStock: Record<string, FoldingEntry>;
  bayonets: BayonetModel;
  underbarrels: UnderbarrelEntry[];
  ordnance: OrdnanceModel;
}

export type GwEventName = 'gwSetProp' | 'gwSetHandProp' | 'gwPartToHand' | 'gwPartToGun' | 'gwSetPart';

export interface ClipEvent {
  event: GwEventName | 'changeWeaponSprite' | 'changeWeaponPart' | 'InsertMag' | 'playReloadSound' | string;
  timePc?: number;
  time?: 'Start' | 'End';
  value?: string;
}

export type EulerOrder = 'XYZ' | 'XZY' | 'YXZ' | 'YZX' | 'ZXY' | 'ZYX';
export interface BoneKey extends KeyCurve {
  pole?: boolean;
  knee?: number;
  tick: number;
  rot: Vec3;
  pos: Vec3;
  auto?: boolean;
}

export interface SolvedKey { tick: number; q: [number, number, number, number]; pos: Vec3 }

export interface HoldTrack {
  hand: string;
  f: [number, number, number, number];
  keys: Array<{ t: number; w: number; p: Vec3; q: [number, number, number, number] }>;
}

export interface SolvedPose { sig: string; bones: Record<string, SolvedKey[]> }

export type ClipSource =
  | {
      kind: 'baseDelta';
      baseClip: string;
      baseFrom: 'vanilla' | 'mod' | 'cleanBase' | 'authored';
      authored?: { assetId: string; format: 'glb'; propFix: boolean; sourceAnimName?: string };
      deltas: Record<string, { rot: Vec3; pos: Vec3 }>;
      keyframes?: Record<string, BoneKey[]>;
      holds?: HoldTrack[];
      solved?: SolvedPose;
      lengthScale?: number;
      clipEnd?: number | null;
      freezeAt?: number | null;
      order: EulerOrder;
      mode: 'pre' | 'post';
    }
  | {
      kind: 'import'; assetId: string; format: 'fbx' | 'glb'; propFix: boolean;
      sourceAnimName?: string;
    };

export interface ClipDef {
  id: string;
  animName: string;
  lengthSeconds: number;
  source: ClipSource;
  events: ClipEvent[];
  done?: boolean;
  gripClip?: string;
  link?: ClipLink;
  reverseOf?: string;
}

export interface ClipLink { app: 'survivor'; base: string; assetId: string; at: number }

export interface LinkRecord { app: 'survivor'; revision: number; at: number; state: unknown }

export interface AnimNodeDef {
  id: string;
  nodeName: string;
  animName: string;
  stage?: ReloadStage;
  conditions: Array<{ name: string; type: 'STRING' | 'BOOL'; value: string }>;
  events: ClipEvent[];
  blendTime: number;
  reverse: boolean;
  speedScale: string;
  conditionPriority: number;
  looped: false;
  earlyTransitionOut: boolean;
  deferredBoneAxis: 'X' | 'Y' | 'Z';
}

export interface GripSetDef {
  id: string;
  namePrefix: string;
  animId: string;
  variable: string;
  tag?: string;
  priority: number;
  clipIds: string[];
  gripClass?: string;
  allClips?: boolean;
}

export interface AnimModel {
  clips: Record<string, ClipDef>;
  nodes: Record<string, AnimNodeDef>;
  gripSets: Record<string, GripSetDef>;
  cleanBases: Record<string, string>;
}

export type DistributionOp =
  | { op: 'insert'; baseItem: string; chance: number; tables: string[]; newItem: string }
  | { op: 'insertMany'; baseItem: string; chance: number; tables: string[]; items: string[] }
  | { op: 'removeEverywhere'; tables: string[]; item: string }
  | { op: 'setChance'; item: string; chance: number; tables: string[] }
  | { op: 'place'; item: string; spots: LootSpot[] };

export interface LootSpot { container: string; weight: number }

export interface SandboxOptionDef {
  name: string;
  type: 'boolean' | 'integer' | 'double' | 'string' | 'enum';
  defaultValue: ScriptValue;
  min?: number;
  max?: number;
  valueList?: string[];
}

export interface WorldModel {
  distribution: DistributionOp[];
  sandbox: SandboxOptionDef[];
  luaSpawns?: Record<string, LuaSpawn>;
}

export interface LuaSpawnReading {
  placed: string[];
  turnsInto: Array<{ from: string; items: string[] }>;
  swapsIn?: Array<{ from: string; item: string }>;
}

export type LuaSpawn =
  | { via: 'loot'; file: ModPath }
  | { via: 'spawner' | 'replaces' | 'underbarrel'; from: string; file: ModPath };

export interface TranslationModel {
  languages: string[];
  entries: Record<string, Record<string, Record<string, string>>>;
}

export interface PublishModel {
  workshopId?: string;
  title: string;
  visibility: 'public' | 'friends' | 'private' | 'unlisted';
  tags: string[];
  descriptionBBCode: string;
  changelog: string;
  emitUploadScripts: boolean;
}

export interface ImportedPartLine {
  partName: string; modelName: string;
  partItem: string; partModel: string;
  attachSelf: string | null; attachParent: string | null;
}

export interface ImportedItem {
  fullType: string; module: string; name: string; kind: ItemKind;
  partType?: string; mountOn?: string[]; weaponSprite?: string;
  modId?: string; sourceFile: string;
  props?: Record<string, ScriptValue[]>;
  parts?: ImportedPartLine[];
}
export interface ImportedModelScript {
  name: string; module: string; mesh: string; texture?: string; scale: number;
  isStatic?: boolean;
  attachments: Record<string, AttachmentTransform>;
  modId?: string; sourceFile: string;
}
export interface ImportedAnimNode {
  state: string; nodeName: string; animName: string;
  conditions: Array<{ name: string; value: string }>;
  events: ClipEvent[];
  blendTime?: number;
  reverse?: boolean;
  modId?: string; sourceFile: string;
}
export interface ImportedClip {
  animName: string; rel: string; format: string;
  lengthSeconds?: number; modId?: string;
}
export interface ImportedGwCall {
  system: string; fn: string;
  args: unknown[] | null;
  sourceFile: string; range: [number, number];
  confidence: 'literal' | 'alias' | 'unparsed';
}

export interface ImportedReloadReg {
  fullType: string;
  profile: Record<string, unknown>;
  sourceFile: string;
}

export interface ExternalMod {
  modId: string; infoId?: string; name: string; author?: string;
  requires: string[]; buildFolders: string[]; roots: string[];
}

export interface ExternalIndex {
  pzInstall?: { rootKey: string; build: string };
  mods: ExternalMod[];
  items: Record<string, ImportedItem>;
  models: Record<string, ImportedModelScript>;
  animNodes: Record<string, ImportedAnimNode>;
  clips: Record<string, ImportedClip>;
  gunworksCalls: ImportedGwCall[];
  reloadRegs?: ImportedReloadReg[];
  ammoTypes: AmmoTypeReg[];
  itemTags: string[];
  lootContainers: Record<string, LootContainerInfo>;
  whole?: WholeModReading;
}

export type ModPath = string;

export interface WholeModReading {
  verbatim: Array<{ module: string; type: string; name: string; text: string; file: ModPath }>;
  translations: Array<{ lang: string; file: string; entries: Record<string, string>; path: ModPath }>;
  modInfo: Array<[string, string]>;
  modInfoPath?: ModPath;
  registriesPath?: ModPath;
  lua: Array<LuaReading>;
  spawns: Array<{ path: ModPath; reading: LuaSpawnReading }>;
  scripts: Array<{ path: ModPath; items: string[]; models: string[]; verbatim: number }>;
  nodes: Array<{ nodeName: string; path: ModPath }>;
  clips: Array<{ animName: string; path: ModPath }>;
  files: ModPath[];
}

export interface LootContainerInfo {
  rolls: number;
  items: Array<[string, number]>;
  source: string;
}

export interface LuaReading {
  path: ModPath;
  loot: Array<{ container: string; item: string; weight: number }>;
  consumes: Array<{ fullType: string; items: string[] }>;
  families: Array<{ family: string; bullets: Array<{ type: string; profile?: string; enum?: string }> }>;
  itemFamilies: Array<{ family: string; items: string[] }>;
  animatedParts: Array<{ fullType: string; entry: Record<string, unknown> }>;
  reloads: number;
  retirable: boolean;
}

export interface AnimOnly {
  out: 'mod' | 'folder';
  mod?: { label: string; path?: string };
  folder?: { label: string; path?: string };
  names?: Record<string, string>;
}

export interface TakeoverRecord {
  superseded: ModPath[];
  pending: boolean;
}

export interface WeaponPackProject {
  schemaVersion: number;
  id: string;
  meta: PackMeta;
  layout: PackLayout;
  takeover?: TakeoverRecord;
  assets: AssetLibrary;
  scripts: ScriptModel;
  gunworks: GunworksModel;
  anims: AnimModel;
  i18n: TranslationModel;
  world: WorldModel;
  publish: PublishModel;
  recipeDefaults: Record<string, RecipeSnapshot>;
  links?: Record<string, LinkRecord>;
  animOnly?: AnimOnly;
  iconSettings?: Record<string, Partial<IconSettings>>;
  external: ExternalIndex;
}

export interface RecipeSnapshot {
  recipeId: string;
  values: Record<string, unknown>;
}

export type SerializedProject = Omit<WeaponPackProject, 'external'>;
