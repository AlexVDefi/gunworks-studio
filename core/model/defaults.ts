import { mountPartType } from './mount-kinds';
import { SCHEMA_VERSION } from './project';
import type {
  AttachmentSlotDef, GunworksWeaponEntry, ItemDef, ModelScriptDef, PackLayout, PackMeta,
  RecipeSnapshot, WeaponItemDef, WeaponPackProject,
} from './project';
import { type GunTypeRecipe, recipeSnapshot, vanillaFeel } from './recipes';
import { isNonMagArchetype } from '../gunworks/stat-registry';
import { vanillaAmmo } from '../gunworks/vanilla-ammo';
import { setPath, type Patch } from './patch';

let seq = 0;
export const newId = (prefix: string): string => `${prefix}_${(++seq).toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

export const safeName = (s: string): string =>
  s.replace(/[^A-Za-z0-9_]/g, '').replace(/^(\d)/, '_$1') || 'Item';

export const EMPTY_EXTERNAL = {
  mods: [], items: {}, models: {}, animNodes: {}, clips: {},
  gunworksCalls: [], ammoTypes: [], itemTags: [], lootContainers: {},
};

export interface NewPackOptions {
  modId: string;
  name: string;
  author?: string;
  description?: string;
  layoutKind?: PackLayout['kind'];
  buildFolder?: string;
}

export function emptyProject(o: NewPackOptions): WeaponPackProject {
  const modId = safeName(o.modId);
  const meta: PackMeta = {
    modId,
    name: o.name,
    description: o.description ?? '',
    author: o.author ?? '',
    versionMin: '42.13',
    packVersion: '1.0.0',
    require: ['SWMG'],
    loadModAfter: ['SWMG'],
    loadModBefore: [],
    incompatible: [],
  };
  const layout: PackLayout = {
    kind: o.layoutKind ?? 'contents',
    buildFolder: o.buildFolder ?? '42.13',
    mediaSplit: 'common',
    luaNamespace: modId,
    scriptFolder: modId,
    defaultModule: modId,
  };
  return {
    schemaVersion: SCHEMA_VERSION,
    id: newId('pack'),
    meta,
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
      title: o.name, visibility: 'private', tags: ['Build 42', 'Weapons', 'Items', 'Models'],
      descriptionBBCode: '', changelog: '', emitUploadScripts: true,
    },
    recipeDefaults: {},
    external: EMPTY_EXTERNAL,
  };
}

export interface NewGunOptions {
  displayName: string;
  itemName?: string;
  module?: string;
  meshAssetId?: string;
  textureAssetId?: string;
  round?: string | null;
}

export interface BuiltGun {
  fullType: string;
  weapon: WeaponItemDef;
  model: ModelScriptDef;
  magazine?: ItemDef;
  bullet?: ItemDef;
  ammoTypeId: string;
  gunworks: GunworksWeaponEntry;
  rof: { rpm: number; burstCount?: number; enableSpread: boolean; sustainedSpread?: number; maxSpread?: number };
  snapshot: RecipeSnapshot;
  magProfile?: string;
  ammoFamily: string;
}

export function gunFromRecipe(
  recipe: GunTypeRecipe,
  project: WeaponPackProject,
  o: NewGunOptions,
): BuiltGun {
  const module = o.module ?? project.layout.defaultModule;
  const name = safeName(o.itemName ?? o.displayName);
  const fullType = `${module}.${name}`;
  const modelId = name;

  const attachments: AttachmentSlotDef[] = recipe.mountPoints
    .filter((m) => m !== 'world')
    .map((point) => ({
      id: newId('slot'),
      partType: mountPartType(point) ?? point,
      attachmentNameSelf: point,
      attachmentNameParent: point,
      parts: [],
    }));

  const model: ModelScriptDef = {
    id: modelId,
    meshAssetId: o.meshAssetId ?? '',
    textureAssetId: o.textureAssetId,
    scale: 1,
    isStatic: false,
    attachments: Object.fromEntries(
      recipe.mountPoints.map((p) => [p, { offset: [0, 0, 0] as [number, number, number], rotate: [0, 0, 0] as [number, number, number] }]),
    ),
  };

  const magFullType = `${module}.${name}Magazine`;
  const feedsFromMagazine = recipe.magazineCapacity != null && !isNonMagArchetype(recipe.archetype);
  const ammoFamily = `${module}_${name}_ammo`;

  const stock = o.round === null ? undefined : vanillaAmmo(o.round ?? recipe.round);
  const bulletFullType = `${module}.${name}Bullets`;
  const ammoTypeId = stock?.id ?? `${module.toLowerCase()}:${name.toLowerCase()}`;
  const bullet: ItemDef | undefined = stock ? undefined : {
    id: bulletFullType,
    module,
    name: `${name}Bullets`,
    kind: 'ammo',
    displayName: `${o.displayName} Rounds`,
    icon: `${name}Bullets`,
    weight: 0.01,
    tags: ['base:ammo'],
    raw: { CanStack: [true], Count: [5] },
  };

  const weapon: WeaponItemDef = {
    id: fullType,
    module,
    name,
    kind: 'weapon',
    displayName: o.displayName,
    icon: name,
    weight: recipe.twoHanded ? 3.0 : 1.2,
    tags: ['base:firearm', 'base:hasmetal'],
    raw: vanillaFeel(recipe).raw,
    modelId,
    weaponReloadType: recipe.weaponReloadType,
    fireMode: recipe.fireModes[0],
    fireModePossibilities: recipe.fireModes,
    maxAmmo: recipe.magazineCapacity ?? (recipe.stats.MaxAmmo as number | undefined),
    ammoType: ammoTypeId,
    magazineType: feedsFromMagazine ? magFullType : undefined,
    stats: { ...recipe.stats },
    attachments,
    sounds: vanillaFeel(recipe).sounds,
  };

  const magazine: ItemDef | undefined = feedsFromMagazine
    ? {
        id: magFullType,
        module,
        name: `${name}Magazine`,
        kind: 'magazine',
        displayName: `${o.displayName} Magazine`,
        icon: `${name}Magazine`,
        weight: 0.3,
        tags: [],
        raw: {
          MaxAmmo: [recipe.magazineCapacity!],
          AmmoType: [ammoTypeId],
          GunType: [fullType],
          CanStack: [false],
        },
      }
    : undefined;

  const gunworks: GunworksWeaponEntry = {
    fullType,
    reload: [{
      id: newId('reload'),
      animId: `${module}${name}`,
      archetype: recipe.archetype,
      style: 'none',
      shortRackAfterInsert: feedsFromMagazine,
      stages: {},
    }],
    grip: [],
  };

  return {
    fullType,
    weapon,
    model,
    magazine,
    bullet,
    ammoTypeId,
    gunworks,
    rof: { ...recipe.rof },
    snapshot: { recipeId: recipe.id, values: recipeSnapshot(recipe) },
    magProfile: feedsFromMagazine ? `${name}_mags` : undefined,
    ammoFamily,
  };
}

export function addGunPatch(g: BuiltGun, project: WeaponPackProject): Patch {
  const ammoTypes = project.scripts.registries.ammoTypes;
  const ops: Patch['ops'] = [
    { op: 'set', path: ['scripts', 'items', g.fullType], value: g.weapon },
    { op: 'set', path: ['scripts', 'models', g.model.id], value: g.model },
    { op: 'set', path: ['gunworks', 'weapons', g.fullType], value: g.gunworks },
    { op: 'set', path: ['gunworks', 'rateOfFire', 'weapons', g.fullType], value: g.rof },
    { op: 'set', path: ['recipeDefaults', g.fullType], value: g.snapshot },
  ];
  if (g.bullet) {
    ops.splice(1, 0, { op: 'set', path: ['scripts', 'items', g.bullet.id], value: g.bullet });
    if (!ammoTypes.some((a) => a.id === g.ammoTypeId)) {
      ops.push({
        op: 'set',
        path: ['scripts', 'registries', 'ammoTypes'],
        value: [...ammoTypes, { id: g.ammoTypeId, item: g.bullet.id }],
      });
    }
  }
  if (g.magazine) {
    ops.push({ op: 'set', path: ['scripts', 'items', g.magazine.id], value: g.magazine });
  }
  if (g.magProfile && g.magazine) {
    ops.push({ op: 'set', path: ['gunworks', 'magazines', 'profiles', g.magProfile], value: [g.magazine.id] });
    ops.push({ op: 'set', path: ['gunworks', 'magazines', 'weaponProfiles', g.magProfile], value: [g.fullType] });
  }
  return { label: `Add ${g.weapon.displayName}`, ops };
}

export const setPackName = (name: string): Patch => setPath('Rename the project', ['meta', 'name'], name);
