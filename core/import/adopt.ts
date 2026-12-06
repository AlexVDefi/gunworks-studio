import { detectWeaponUse, type WeaponUse } from '../model/weapon-use';
import { WEAPON_ORDER } from '../emit/script-emit';
import { itemNameEntries } from '../emit/world-emit';
import { EMPTY_EXTERNAL, newId } from '../model/defaults';
import { SCHEMA_VERSION, isWeapon } from '../model/project';
import type {
  AmmoTypeReg, AssetRecord, AttachmentSlotDef, ExternalIndex, GunworksWeaponEntry, ImportedClip, ImportedGwCall,
  ImportedItem, ImportedModelScript, ImportedPartLine, ItemDef, ItemKind, ModelScriptDef, PackLayout,
  ReloadArchetype, ScriptValue, WeaponItemDef, WeaponPackProject, WeaponSoundKey,
} from '../model/project';
import { isMagArchetype } from '../model/project';
import { isStatName, type StatName } from '../gunworks/stat-registry';
import { isVanillaAmmoType } from '../gunworks/vanilla-ammo';
import { adoptModReload, modReload, reloadItemRefs, type ResolvedClip } from './adopt-reload';
import { resolveLuaSpawns } from '../lua/spawn-scan';

export interface SurveyedPart {
  itemFullType: string;
  partType: string;
  inThisMod: boolean;
}

export interface SurveyedGun {
  fullType: string;
  name: string;
  displayName: string;
  modelName: string | null;
  meshPath?: string;
  texturePath?: string;
  archetype: ReloadArchetype;
  use: WeaponUse;
  feedsFromMagazine: boolean;
  magazineType?: string;
  ammoType?: string;
  parts: SurveyedPart[];
  brings: string[];
  notes: string[];
}

export interface ModSurvey {
  modId: string;
  name: string;
  author?: string;
  description?: string;
  module: string;
  guns: SurveyedGun[];
  counts: {
    items: number; models: number; clips: number; animNodes: number; gunworksCalls: number;
  };
  registrations: Array<{ system: string; fn: string; found: number; readable: number }>;
  ammoTypes: AmmoTypeReg[];
  itemTags: string[];
}

export interface SurveyMeta {
  modId?: string;
  name?: string;
  author?: string;
  description?: string;
}

interface PartPlan {
  line: ImportedPartLine;
  item?: ImportedItem;
  model?: ImportedModelScript;
  partType: string;
  modelId: string;
}

interface GunPlan {
  gun: ImportedItem;
  model?: ImportedModelScript;
  modelId: string;
  parts: PartPlan[];
  magazine?: ImportedItem;
  round?: ImportedItem;
  reloadItems: ImportedItem[];
  carried: ImportedModelScript[];
  archetype: ReloadArchetype;
  notes: string[];
}

const splitModule = (token: string): { module: string | null; name: string } => {
  const i = token.lastIndexOf('.');
  return i < 0 ? { module: null, name: token } : { module: token.slice(0, i), name: token.slice(i + 1) };
};

function lookupItem(idx: ExternalIndex, token: string | undefined, module: string): ImportedItem | undefined {
  if (!token) return undefined;
  const direct = idx.items[token];
  if (direct) return direct;
  const { module: mod, name } = splitModule(token);
  if (!mod) {
    const qualified = idx.items[`${module}.${name}`];
    if (qualified) return qualified;
  }
  return Object.values(idx.items).find((i) => i.name === name);
}

function archetypeOf(props: Record<string, ScriptValue[]>, hasMagazine: boolean, twoHanded: boolean): ReloadArchetype {
  const reloadType = String(props.WeaponReloadType?.[0] ?? '').toLowerCase();
  if (hasMagazine) return reloadType === 'handgun' || !twoHanded ? 'magazinehandgun' : 'magazine';
  switch (reloadType) {
    case 'revolver': return 'revolver';
    case 'shotgun': return 'shotgun';
    case 'doublebarrelshotgun': return 'doublebarrel';
    case 'lever': return 'lever';
    default: return 'boltactionnomag';
  }
}

const first = (props: Record<string, ScriptValue[]>, key: string): ScriptValue | undefined => props[key]?.[0];
const str = (props: Record<string, ScriptValue[]>, key: string): string | undefined => {
  const v = first(props, key);
  return v === undefined || v === '' ? undefined : String(v);
};
const numOf = (props: Record<string, ScriptValue[]>, key: string): number | undefined => {
  const v = first(props, key);
  const n = typeof v === 'number' ? v : Number.parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : undefined;
};

function planGun(idx: ExternalIndex, fullType: string): GunPlan | null {
  const gun = idx.items[fullType];
  if (!gun || gun.kind !== 'weapon') return null;

  const props = gun.props ?? {};
  const notes: string[] = [];

  const model = gun.weaponSprite ? idx.models[gun.weaponSprite] : undefined;
  const sprite = str(props, 'WeaponSprite') ?? gun.weaponSprite ?? gun.name;
  const modelId = model ? gun.weaponSprite! : (sprite.includes('.') ? sprite : `Base.${sprite}`);

  if (!gun.weaponSprite) notes.push("No model, so it's invisible until you give it one.");
  else if (!model) notes.push(`Its model "${sprite}" isn't in this mod, so it still points at the existing one.`);

  const parts: PartPlan[] = [];
  for (const line of gun.parts ?? []) {
    const item = lookupItem(idx, line.partItem, gun.module);
    const partModel = idx.models[line.modelName];
    const { module: modelModule, name: modelName } = splitModule(line.partModel);
    parts.push({
      line,
      item,
      model: partModel,
      partType: item?.partType || line.attachParent || line.attachSelf || 'Part',
      modelId: !modelModule || modelModule === gun.module ? modelName : line.partModel,
    });
  }

  const magazine = lookupItem(idx, str(props, 'MagazineType'), gun.module);
  const ammoType = str(props, 'AmmoType');
  const roundType = ammoType
    ? idx.ammoTypes.find((a) => a.id.toLowerCase() === ammoType.toLowerCase())?.item
    : undefined;
  const round = lookupItem(idx, roundType, gun.module);

  const twoHanded = first(props, 'TwoHandWeapon') === true;
  const archetype = archetypeOf(props, !!str(props, 'MagazineType'), twoHanded);

  const magType = str(props, 'MagazineType');
  if (magType && !magazine && !/^base\./i.test(magType)) {
    notes.push("Its magazine isn't in this mod, so it stays linked to the mod that owns it.");
  }
  if (ammoType && !roundType && !isVanillaAmmoType(ammoType)) {
    notes.push(`It takes "${ammoType}", which isn't in this mod, so its round comes from another mod.`);
  }

  const known = new Set([fullType, magazine?.fullType, round?.fullType, ...parts.map((x) => x.item?.fullType)]);
  const reloadItems = reloadItemRefs(modReload(idx, fullType))
    .map((t) => lookupItem(idx, t, gun.module))
    .filter((i): i is ImportedItem => !!i && !known.has(i.fullType));
  const carried: ImportedModelScript[] = [];
  for (const item of [magazine, round, ...reloadItems]) {
    for (const key of ['StaticModel', 'WorldStaticModel']) {
      const ref = item?.props ? str(item.props, key) : undefined;
      if (!ref) continue;
      const { module: m, name } = splitModule(ref);
      const hit = (!m || m === gun.module) ? idx.models[name] : undefined;
      if (hit && !carried.includes(hit)) carried.push(hit);
    }
  }

  return { gun, model, modelId, parts, magazine, round, reloadItems, carried, archetype, notes };
}

function dominantModule(idx: ExternalIndex): string {
  const counts = new Map<string, number>();
  for (const item of Object.values(idx.items)) {
    const weight = item.kind === 'weapon' ? 100 : 1;
    counts.set(item.module, (counts.get(item.module) ?? 0) + weight);
  }
  let best = '';
  let bestCount = -1;
  for (const [module, n] of [...counts].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (n > bestCount) { best = module; bestCount = n; }
  }
  return best;
}

export function surveyMod(idx: ExternalIndex, meta: SurveyMeta = {}): ModSurvey {
  const module = dominantModule(idx);
  const guns: SurveyedGun[] = [];

  for (const item of Object.values(idx.items)) {
    if (item.kind !== 'weapon') continue;
    const plan = planGun(idx, item.fullType);
    if (!plan) continue;
    const props = item.props ?? {};

    guns.push({
      fullType: item.fullType,
      name: item.name,
      displayName: str(props, 'DisplayName') ?? item.name,
      modelName: item.weaponSprite ?? null,
      meshPath: item.weaponSprite ? idx.models[item.weaponSprite]?.mesh : undefined,
      texturePath: item.weaponSprite ? idx.models[item.weaponSprite]?.texture ?? undefined : undefined,
      archetype: plan.archetype,
      use: detectWeaponUse(item.name, (k) => { const x = props[k]; return x === undefined ? undefined : String(Array.isArray(x) ? x[0] : x); }, str(props, 'AmmoType')),
      feedsFromMagazine: isMagArchetype(plan.archetype),
      magazineType: plan.magazine?.fullType ?? str(props, 'MagazineType'),
      ammoType: str(props, 'AmmoType'),
      parts: plan.parts.map((p) => ({
        itemFullType: p.line.partItem,
        partType: p.partType,
        inThisMod: !!p.item,
      })),
      brings: broughtWith(plan).sort(),
      notes: plan.notes,
    });
  }
  guns.sort((a, b) => a.displayName.localeCompare(b.displayName));

  return {
    modId: meta.modId ?? idx.mods[0]?.infoId ?? idx.mods[0]?.modId ?? module,
    name: meta.name ?? idx.mods[0]?.name ?? module,
    author: meta.author ?? idx.mods[0]?.author,
    description: meta.description,
    module,
    guns,
    counts: {
      items: Object.keys(idx.items).length,
      models: Object.keys(idx.models).length,
      clips: Object.keys(idx.clips).length,
      animNodes: Object.keys(idx.animNodes).length,
      gunworksCalls: idx.gunworksCalls.length,
    },
    registrations: groupRegistrations(idx.gunworksCalls),
    ammoTypes: idx.ammoTypes,
    itemTags: idx.itemTags,
  };
}

function broughtWith(plan: GunPlan): string[] {
  const out = new Set<string>();
  if (plan.magazine) out.add(plan.magazine.fullType);
  if (plan.round) out.add(plan.round.fullType);
  for (const p of plan.parts) if (p.item) out.add(p.item.fullType);
  for (const i of plan.reloadItems) out.add(i.fullType);
  return [...out];
}

function groupRegistrations(calls: ImportedGwCall[]): ModSurvey['registrations'] {
  const by = new Map<string, { system: string; fn: string; found: number; readable: number }>();
  for (const c of calls) {
    const key = `${c.system}.${c.fn}`;
    const hit = by.get(key) ?? { system: c.system, fn: c.fn, found: 0, readable: 0 };
    hit.found++;
    if (c.confidence !== 'unparsed') hit.readable++;
    by.set(key, hit);
  }
  return [...by.values()].sort((a, b) => (b.found - a.found) || a.system.localeCompare(b.system));
}

export interface AssetRefs {
  meshes: string[];
  textures: string[];
  icons: string[];
  clips: ImportedClip[];
}

export interface ResolvedAssets {
  meshes: Record<string, AssetRecord>;
  textures: Record<string, AssetRecord>;
  icons: Record<string, AssetRecord>;
  clips?: Record<string, ResolvedClip>;
  images?: Record<string, AssetRecord>;
  borrowed?: string[];
}

export const NO_ASSETS: ResolvedAssets = { meshes: {}, textures: {}, icons: {} };

const meshFile = (mesh: string): string => mesh.split('|')[0].trim();

export function assetRefs(idx: ExternalIndex, picks: string[]): AssetRefs {
  const meshes = new Set<string>();
  const textures = new Set<string>();
  const icons = new Set<string>();
  const clips = new Map<string, ImportedClip>();

  const takeModel = (m?: ImportedModelScript) => {
    if (!m) return;
    if (m.mesh) meshes.add(meshFile(m.mesh));
    if (m.texture) textures.add(m.texture);
  };
  const takeIcon = (item?: ImportedItem) => {
    const icon = item?.props ? str(item.props, 'Icon') : undefined;
    if (icon) icons.add(icon);
  };

  for (const fullType of picks) {
    const plan = planGun(idx, fullType);
    if (!plan) continue;
    takeModel(plan.model);
    takeIcon(plan.gun);
    takeIcon(plan.magazine);
    takeIcon(plan.round);
    for (const i of plan.reloadItems) takeIcon(i);
    for (const p of plan.parts) { takeModel(p.model); takeIcon(p.item); }
    for (const m of plan.carried) takeModel(m);
    for (const st of modReload(idx, fullType).stages) clips.set(st.clip.animName, st.clip);
  }
  return {
    meshes: [...meshes].sort(), textures: [...textures].sort(), icons: [...icons].sort(),
    clips: [...clips.values()].sort((a, b) => a.animName.localeCompare(b.animName)),
  };
}

export function assetRefsWhole(idx: ExternalIndex): AssetRefs & { images: string[] } {
  const guns = Object.values(idx.items).filter((i) => i.kind === 'weapon').map((i) => i.fullType);
  const base = assetRefs(idx, guns);
  const meshes = new Set(base.meshes);
  const textures = new Set(base.textures);
  const icons = new Set(base.icons);
  for (const m of Object.values(idx.models)) {
    if (m.mesh) meshes.add(meshFile(m.mesh));
    if (m.texture) textures.add(m.texture);
  }
  for (const item of Object.values(idx.items)) {
    const icon = item.props ? str(item.props, 'Icon') : undefined;
    if (icon) icons.add(icon);
  }
  const info = new Map(idx.whole?.modInfo ?? []);
  const images = ['poster', 'icon'].map((k) => info.get(k)).filter((v): v is string => !!v);
  return {
    meshes: [...meshes].sort(), textures: [...textures].sort(), icons: [...icons].sort(),
    clips: base.clips, images: [...new Set(images)].sort(),
  };
}

export interface AdoptOptions {
  index: ExternalIndex;
  survey: ModSurvey;
  picks: string[];
  layout: Partial<PackLayout>;
  assets?: ResolvedAssets;
  takeover?: boolean;
}

export interface AdoptResult {
  project: WeaponPackProject;
  notes: string[];
}

const SOUND_KEYS: Array<[WeaponSoundKey, string]> = [
  ['swing', 'SwingSound'], ['click', 'ClickSound'], ['rack', 'RackSound'], ['break', 'BreakSound'],
  ['shellFall', 'ShellFallSound'], ['impact', 'ImpactSound'], ['doorHit', 'DoorHitSound'],
  ['hitFloor', 'HitFloorSound'], ['bulletOut', 'BulletOutSound'],
];

const COMMON_KEYS = ['DisplayName', 'Icon', 'Weight', 'Tags'];

const WEAPON_KEYS = new Set([
  ...COMMON_KEYS,
  'Ranged', 'IsAimedFirearm', 'RequiresEquippedBothHands', 'WeaponSprite',
  'AmmoType', 'MagazineType', 'MaxAmmo', 'ClipSize', 'WeaponReloadType',
  'FireMode', 'FireModePossibilities', 'ModelWeaponPart',
  ...WEAPON_ORDER.filter(isStatName),
  ...SOUND_KEYS.map(([, k]) => k),
]);

const PLAIN_KEYS = new Set([...COMMON_KEYS, 'StaticModel', 'WorldStaticModel', 'PartType', 'MountOn']);

const rawExcept = (props: Record<string, ScriptValue[]>, known: Set<string>): Record<string, ScriptValue[]> => {
  const out: Record<string, ScriptValue[]> = {};
  for (const [k, v] of Object.entries(props)) if (!known.has(k)) out[k] = [...v];
  return out;
};

const semi = (v: string | undefined): string[] =>
  (v ?? '').split(';').map((s) => s.trim()).filter(Boolean);

const slash = (v: string | undefined): string[] =>
  (v ?? '').split('/').map((s) => s.trim()).filter(Boolean);

function adoptedKind(item: ImportedItem, fallback: ItemKind): ItemKind {
  const declared = String(item.props?.ItemType?.[0] ?? '').toLowerCase();
  if (declared.includes('weaponpart')) return 'weaponPart';
  if (item.kind === 'weapon') return 'weaponPart';
  return item.kind === 'generic' ? fallback : item.kind;
}

function adoptPlainItem(item: ImportedItem, kind: ItemKind, assets: ResolvedAssets): ItemDef {
  const props = item.props ?? {};
  const icon = str(props, 'Icon') ?? null;
  const iconRec = icon ? assets.icons[icon.toLowerCase()] : undefined;
  return {
    id: item.fullType,
    module: item.module,
    name: item.name,
    kind,
    displayName: str(props, 'DisplayName') ?? item.name,
    icon,
    iconAssetId: iconRec?.id,
    weight: numOf(props, 'Weight') ?? 0.1,
    tags: semi(str(props, 'Tags')),
    staticModel: str(props, 'StaticModel'),
    worldStaticModel: str(props, 'WorldStaticModel'),
    partType: item.partType,
    mountOn: semi(str(props, 'MountOn')).length ? semi(str(props, 'MountOn')) : (item.mountOn?.length ? item.mountOn : undefined),
    raw: rawExcept(props, PLAIN_KEYS),
  };
}

function adoptWeapon(plan: GunPlan, assets: ResolvedAssets): WeaponItemDef {
  const { gun } = plan;
  const props = gun.props ?? {};
  const icon = str(props, 'Icon') ?? null;
  const iconRec = icon ? assets.icons[icon.toLowerCase()] : undefined;

  const stats: Partial<Record<StatName, ScriptValue>> = {};
  for (const key of WEAPON_ORDER) {
    const v = first(props, key);
    if (v !== undefined && isStatName(key)) stats[key] = v;
  }

  const sounds: Partial<Record<WeaponSoundKey, string>> = {};
  for (const [key, scriptKey] of SOUND_KEYS) {
    const v = str(props, scriptKey);
    if (v) sounds[key] = v;
  }

  return {
    id: gun.fullType,
    module: gun.module,
    name: gun.name,
    kind: 'weapon',
    displayName: str(props, 'DisplayName') ?? gun.name,
    icon,
    iconAssetId: iconRec?.id,
    weight: numOf(props, 'Weight') ?? 1,
    tags: semi(str(props, 'Tags')),
    raw: rawExcept(props, WEAPON_KEYS),
    modelId: plan.modelId,
    ammoType: str(props, 'AmmoType'),
    magazineType: str(props, 'MagazineType'),
    maxAmmo: numOf(props, 'MaxAmmo'),
    clipSize: numOf(props, 'ClipSize'),
    weaponReloadType: str(props, 'WeaponReloadType') ?? 'boltaction',
    fireMode: str(props, 'FireMode'),
    fireModePossibilities: slash(str(props, 'FireModePossibilities')),
    stats,
    attachments: adoptSlots(plan),
    sounds,
  };
}

function adoptSlots(plan: GunPlan): AttachmentSlotDef[] {
  const bySlot = new Map<string, AttachmentSlotDef>();
  for (const p of plan.parts) {
    const self = p.line.attachSelf ?? 'none';
    const parent = p.line.attachParent ?? 'none';
    const key = `${p.partType}\0${self}\0${parent}`;
    const slot = bySlot.get(key) ?? {
      id: newId('slot'),
      partType: p.partType,
      attachmentNameSelf: self,
      attachmentNameParent: parent,
      parts: [],
    };
    if (!slot.parts.some((x) => x.itemFullType === p.line.partItem)) {
      slot.parts.push({ itemFullType: p.line.partItem, modelId: p.modelId });
    }
    bySlot.set(key, slot);
  }
  return [...bySlot.values()];
}

function adoptModel(m: ImportedModelScript, assets: ResolvedAssets, notes: string[]): ModelScriptDef {
  const file = meshFile(m.mesh);
  const bar = m.mesh.indexOf('|');
  const meshRec = assets.meshes[file.toLowerCase()];
  const texRec = m.texture ? assets.textures[m.texture.toLowerCase()] : undefined;

  const borrowed = new Set(assets.borrowed ?? []);
  if (!meshRec && !borrowed.has(file.toLowerCase())) notes.push(`Couldn't read the model file for "${m.name}" (${file}), so it wasn't copied in.`);
  if (m.texture && !texRec && !borrowed.has(m.texture.toLowerCase())) notes.push(`Couldn't read the texture for "${m.name}" (${m.texture}), so it wasn't copied in.`);

  return {
    id: m.name,
    meshAssetId: meshRec?.id ?? externalMesh(file).id,
    subMesh: bar >= 0 ? m.mesh.slice(bar + 1).trim() || undefined : undefined,
    textureAssetId: texRec?.id ?? (m.texture ? externalTexture(m.texture).id : undefined),
    scale: m.scale,
    isStatic: !!m.isStatic,
    attachments: m.attachments,
  };
}

const externalMesh = (mediaRef: string): AssetRecord => ({
  id: `ext_mesh_${mediaRef.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
  kind: 'mesh',
  name: mediaRef.split('/').pop() ?? mediaRef,
  fileName: mediaRef.split('/').pop() ?? mediaRef,
  sha256: '',
  bytes: 0,
  origin: 'external',
  externalPath: mediaRef,
});

const externalTexture = (mediaRef: string): AssetRecord => ({
  id: `ext_tex_${mediaRef.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
  kind: 'texture',
  name: mediaRef.split('/').pop() ?? mediaRef,
  fileName: mediaRef.split('/').pop() ?? mediaRef,
  sha256: '',
  bytes: 0,
  origin: 'external',
  externalPath: mediaRef,
});

export function adoptMod(o: AdoptOptions): AdoptResult {
  const { index, survey, picks } = o;
  const assets = o.assets ?? NO_ASSETS;
  const notes: string[] = [];

  const module = survey.module || survey.modId;
  const home = o.layout.modFolder ?? survey.modId;
  const layout: PackLayout = {
    kind: o.layout.kind ?? 'contents',
    buildFolder: o.layout.buildFolder ?? '42.13',
    mediaSplit: o.layout.mediaSplit ?? 'common',
    luaNamespace: o.layout.luaNamespace ?? home,
    scriptFolder: o.layout.scriptFolder ?? home,
    defaultModule: module,
    ...(o.layout.modFolder ? { modFolder: o.layout.modFolder } : {}),
  };

  const project: WeaponPackProject = {
    schemaVersion: SCHEMA_VERSION,
    id: newId('pack'),
    meta: {
      modId: survey.modId,
      name: survey.name,
      description: survey.description ?? '',
      author: survey.author ?? '',
      versionMin: '42.13',
      packVersion: '1.0.0',
      require: ['SWMG'],
      loadModAfter: ['SWMG'],
      loadModBefore: [],
      incompatible: [],
    },
    layout,
    assets: { records: {} },
    scripts: { items: {}, models: {}, sounds: {}, recipes: {}, registries: { ammoTypes: [], itemTags: [] } },
    gunworks: {
      weapons: {},
      ammo: { families: {}, itemFamilies: {}, ammoStats: {} },
      magazines: { profiles: {}, weaponProfiles: {} },
      speedLoaders: {},
      rateOfFire: { weapons: {}, spreadParts: {}, spreadAmmo: {} },
      railing: { railings: {}, weaponExclusions: {}, exclusives: [] },
      partStats: {},
      universal: { outcomes: [] },
      dynamicPairs: [],
      upgradeExclusives: [],
      requiredAttachments: [],
      preventRemoval: [],
      foldingBipod: {},
      foldingStock: {},
      bayonets: { mountable: {}, knives: [], integrated: {}, exclusives: [] },
      underbarrels: [],
      ordnance: { items: {}, ammo: {} },
    },
    anims: { clips: {}, nodes: {}, gripSets: {}, cleanBases: {} },
    i18n: { languages: ['EN'], entries: {} },
    world: { distribution: [], sandbox: [] },
    publish: {
      title: survey.name, visibility: 'public', tags: ['Weapons', 'Build 42'],
      descriptionBBCode: '', changelog: '', emitUploadScripts: false,
    },
    recipeDefaults: {},
    external: EMPTY_EXTERNAL,
  };

  const addAsset = (rec: AssetRecord | undefined) => { if (rec) project.assets.records[rec.id] = rec; };
  const addModel = (m: ImportedModelScript | undefined) => {
    if (!m || project.scripts.models[m.name]) return;
    const def = adoptModel(m, assets, notes);
    project.scripts.models[def.id] = def;
    addAsset(assets.meshes[meshFile(m.mesh).toLowerCase()] ?? externalMesh(meshFile(m.mesh)));
    if (m.texture) addAsset(assets.textures[m.texture.toLowerCase()] ?? externalTexture(m.texture));
  };
  const addIconAsset = (item: ItemDef) => {
    if (item.iconAssetId) addAsset(assets.icons[(item.icon ?? '').toLowerCase()]);
  };

  const ammoIds = new Set<string>();

  for (const fullType of picks) {
    const plan = planGun(index, fullType);
    if (!plan) { notes.push(`"${fullType}" isn't a weapon in this mod, so it was skipped.`); continue; }

    const weapon = adoptWeapon(plan, assets);
    project.scripts.items[weapon.id] = weapon;
    addIconAsset(weapon);
    addModel(plan.model);
    for (const n of plan.notes) notes.push(`${weapon.displayName}: ${n}`);

    for (const p of plan.parts) {
      if (p.item && !project.scripts.items[p.item.fullType]) {
        const part = adoptPlainItem(p.item, adoptedKind(p.item, 'weaponPart'), assets);
        project.scripts.items[part.id] = part;
        addIconAsset(part);
      }
      if (p.model && !p.modelId.includes('.')) addModel(p.model);
    }

    if (plan.magazine && !project.scripts.items[plan.magazine.fullType]) {
      const mag = adoptPlainItem(plan.magazine, adoptedKind(plan.magazine, 'magazine'), assets);
      project.scripts.items[mag.id] = mag;
      addIconAsset(mag);
    }
    if (plan.round && !project.scripts.items[plan.round.fullType]) {
      const round = adoptPlainItem(plan.round, adoptedKind(plan.round, 'ammo'), assets);
      project.scripts.items[round.id] = round;
      addIconAsset(round);
    }
    for (const it of plan.reloadItems) {
      if (project.scripts.items[it.fullType]) continue;
      const item = adoptPlainItem(it, adoptedKind(it, 'reloadProp'), assets);
      project.scripts.items[item.id] = item;
      addIconAsset(item);
    }
    for (const m of plan.carried) addModel(m);

    const own = adoptModReload(project, index, { fullType: weapon.id, module: weapon.module, name: weapon.name },
      plan.archetype, assets.clips ?? {}, notes);
    const entry: GunworksWeaponEntry = {
      fullType: weapon.id,
      reload: own ? [own] : [{
        id: newId('reload'),
        animId: `${weapon.module}${weapon.name}`,
        archetype: plan.archetype,
        style: 'none',
        shortRackAfterInsert: isMagArchetype(plan.archetype),
        stages: {},
      }],
      grip: [],
    };
    project.gunworks.weapons[weapon.id] = entry;

    if (plan.magazine && isMagArchetype(plan.archetype)) {
      const profile = `${weapon.name}_mags`;
      project.gunworks.magazines.profiles[profile] = [plan.magazine.fullType];
      project.gunworks.magazines.weaponProfiles[profile] = [weapon.id];
    }

    if (weapon.ammoType) ammoIds.add(weapon.ammoType);
  }

  for (const item of Object.values(project.scripts.items)) {
    const tag = item.raw.AmmoType?.[0];
    if (typeof tag === 'string' && tag) ammoIds.add(tag);
  }

  const usedLower = new Set([...ammoIds].map((id) => id.toLowerCase()));
  project.scripts.registries.ammoTypes = index.ammoTypes
    .filter((a) => usedLower.has(a.id.toLowerCase()) && a.item)
    .sort((a, b) => a.id.localeCompare(b.id));
  const declaredLower = new Set(project.scripts.registries.ammoTypes.map((a) => a.id.toLowerCase()));
  const undeclared = [...ammoIds].filter(
    (id) => id.toLowerCase().startsWith(`${survey.modId.toLowerCase()}:`)
      && !declaredLower.has(id.toLowerCase()),
  );
  for (const id of undeclared.sort()) {
    notes.push(`Ammo type "${id}" has no round in this mod, so guns using it won't accept any.`);
  }

  project.i18n.entries.ItemName = itemNameEntries(project);

  if (o.takeover) takeOver(project, o, assets, { addAsset, addModel, addIconAsset }, notes);
  else keepModSpawns(project, o.index);

  const gunCount = Object.values(project.scripts.items).filter(isWeapon).length;
  if (!gunCount) notes.push('No guns came across.');
  if (survey.counts.gunworksCalls) {
    notes.push(`This mod registers ${survey.counts.gunworksCalls} thing${survey.counts.gunworksCalls === 1 ? '' : 's'} with Gunworks. Reloads come across with their animations and events, but grips and the rest don't yet.`);
  }

  return { project, notes };
}

function keepModSpawns(project: WeaponPackProject, idx: ExternalIndex): void {
  const whole = idx.whole;
  if (!whole) return;
  const all = resolveLuaSpawns(whole.spawns, (t) => idx.items[t]?.kind);
  for (const lua of whole.lua) for (const l of lua.loot) all[l.item] ??= { via: 'loot', file: lua.path };
  const kept = Object.entries(all).filter(([t]) => project.scripts.items[t]);
  if (kept.length) project.world.luaSpawns = Object.fromEntries(kept);
}

interface AdoptHelpers {
  addAsset: (rec: AssetRecord | undefined) => void;
  addModel: (m: ImportedModelScript | undefined) => void;
  addIconAsset: (item: ItemDef) => void;
}

function takeOver(project: WeaponPackProject, o: AdoptOptions, assets: ResolvedAssets, h: AdoptHelpers, notes: string[]): void {
  const idx = o.index;
  const whole = idx.whole;
  if (!whole) {
    notes.push("Read for its guns only, so it can't be taken over. Bring it in again with Whole mod.");
    return;
  }
  const superseded = new Set<string>();

  for (const item of Object.values(idx.items).sort((a, b) => a.fullType.localeCompare(b.fullType))) {
    if (project.scripts.items[item.fullType] || item.kind === 'weapon') continue;
    const def = adoptPlainItem(item, adoptedKind(item, item.kind), assets);
    project.scripts.items[def.id] = def;
    h.addIconAsset(def);
  }
  for (const m of Object.values(idx.models).sort((a, b) => a.name.localeCompare(b.name))) h.addModel(m);
  const foreignModels = Object.values(idx.models).filter((m) => m.module !== project.layout.defaultModule);
  if (foreignModels.length) {
    notes.push(`${foreignModels.length} model${foreignModels.length === 1 ? '' : 's'} sat in a module other than ${project.layout.defaultModule}, so ${foreignModels.length === 1 ? "it's" : "they're"} written back under ${project.layout.defaultModule}.`);
  }
  for (const item of Object.values(project.scripts.items)) {
    if (!idx.items[item.id]?.props?.DisplayName) item.omitDisplayName = true;
  }

  project.scripts.verbatim = whole.verbatim.map(({ module, type, name, text }) => ({ module, type, name, text }));

  if (whole.translations.length) {
    const entries: Record<string, Record<string, Record<string, string>>> = {};
    const langs = new Set<string>();
    for (const t of whole.translations) {
      langs.add(t.lang);
      const file = entries[t.file] ?? (entries[t.file] = {});
      for (const [key, value] of Object.entries(t.entries)) (file[key] ?? (file[key] = {}))[t.lang] = value;
      superseded.add(t.path);
    }
    project.i18n.languages = [...langs].sort();
    project.i18n.entries = entries;
    for (const item of Object.values(project.scripts.items)) {
      const named = entries.ItemName?.[`${item.module}.${item.name}`];
      const name = named?.EN ?? Object.values(named ?? {})[0];
      if (name) item.displayName = name;
    }
    for (const lang of langs) {
      const txt = whole.files.find((f) => f.toLowerCase().endsWith(`/translate/${lang.toLowerCase()}/language.txt`));
      if (txt) superseded.add(txt);
    }
  }

  project.scripts.registries.ammoTypes = idx.ammoTypes.filter((a) => a.item).sort((a, b) => a.id.localeCompare(b.id));
  project.scripts.registries.itemTags = [...idx.itemTags].sort();
  if (whole.registriesPath) superseded.add(whole.registriesPath);

  adoptModInfo(project, whole.modInfo, assets, h);
  if (whole.modInfoPath) superseded.add(whole.modInfoPath);

  const ammo = project.gunworks.ammo;
  const loot = new Map<string, Map<string, number>>();
  for (const lua of whole.lua) {
    for (const l of lua.loot) {
      const spots = loot.get(l.item) ?? new Map<string, number>();
      spots.set(l.container, Math.round(((spots.get(l.container) ?? 0) + l.weight) * 100) / 100);
      loot.set(l.item, spots);
    }
    for (const f of lua.families) {
      ammo.families[f.family] = [
        ...(ammo.families[f.family] ?? []),
        ...f.bullets.map((b) => ({ type: b.type, ...(b.enum ? { enum: b.enum } : {}), ...(b.profile ? { profile: b.profile } : {}) })),
      ];
    }
    for (const f of lua.itemFamilies) {
      ammo.itemFamilies[f.family] = [...new Set([...(ammo.itemFamilies[f.family] ?? []), ...f.items])];
    }
    for (const c of lua.consumes) {
      const profile = project.gunworks.weapons[c.fullType]?.reload[0];
      if (profile) profile.consumes = [...c.items];
      else notes.push(`${c.fullType} uses up ${c.items.join(', ')} per round but isn't a gun in this mod, so that rule was skipped.`);
    }
    for (const a of lua.animatedParts) {
      const entry = project.gunworks.weapons[a.fullType];
      if (entry) entry.animatedParts = a.entry as GunworksWeaponEntry['animatedParts'];
    }
    if (lua.retirable) superseded.add(lua.path);
  }
  project.world.distribution = [...loot].sort((a, b) => a[0].localeCompare(b[0])).map(([item, spots]) => ({
    op: 'place' as const,
    item,
    spots: [...spots].sort((a, b) => a[0].localeCompare(b[0])).map(([container, weight]) => ({ container, weight })),
  }));
  const luaSpawns = resolveLuaSpawns(whole.spawns.filter((s) => !superseded.has(s.path)), (t) => project.scripts.items[t]?.kind);
  if (Object.keys(luaSpawns).length) project.world.luaSpawns = luaSpawns;

  const nodePath = new Map(whole.nodes.map((n) => [n.nodeName, n.path]));
  const clipPath = new Map(whole.clips.map((c) => [c.animName, c.path]));
  for (const entry of Object.values(project.gunworks.weapons)) {
    if (!entry.reload.some((r) => Object.keys(r.stages).length)) continue;
    for (const st of modReload(idx, entry.fullType).stages) {
      const node = nodePath.get(st.node.nodeName);
      const clip = clipPath.get(st.clip.animName);
      if (node) superseded.add(node);
      if (clip) superseded.add(clip);
    }
  }

  for (const s of whole.scripts) superseded.add(s.path);

  project.takeover = { superseded: [...superseded].sort(), pending: true };
}

function adoptModInfo(project: WeaponPackProject, info: Array<[string, string]>, assets: ResolvedAssets, h: AdoptHelpers): void {
  if (!info.length) return;
  const list = (v: string) => v.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  const meta = project.meta;
  const extra: Array<[string, string]> = [];
  meta.require = [];
  meta.loadModAfter = [];
  meta.versionMin = '';
  for (const [k, v] of info) {
    switch (k.toLowerCase()) {
      case 'name': meta.name = v; break;
      case 'id': meta.modId = v; break;
      case 'description': meta.description = v; break;
      case 'author': meta.author = v; break;
      case 'modversion': meta.packVersion = v; break;
      case 'versionmin': meta.versionMin = v; break;
      case 'require': meta.require = list(v); break;
      case 'loadmodafter': meta.loadModAfter = list(v); break;
      case 'loadmodbefore': meta.loadModBefore = list(v); break;
      case 'incompatible': meta.incompatible = list(v); break;
      case 'poster': {
        const rec = assets.images?.[v];
        if (rec) { h.addAsset(rec); meta.posterAssetId = rec.id; } else extra.push([k, v]);
        break;
      }
      case 'icon': {
        const rec = assets.images?.[v];
        if (rec) { h.addAsset(rec); meta.iconAssetId = rec.id; } else extra.push([k, v]);
        break;
      }
      default: extra.push([k, v]);
    }
  }
  if (extra.length) meta.extraInfo = extra;
}
