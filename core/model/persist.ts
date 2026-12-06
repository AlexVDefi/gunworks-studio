import { SCHEMA_VERSION, type SerializedProject, type WeaponPackProject } from './project';
import { EMPTY_EXTERNAL } from './defaults';

export const PROJECT_FILE = '.rcpz/project.json';
export const OWNED_FILE = '.rcpz/owned.json';
export const SOURCES_DIR = '.rcpz/sources';
export const CACHE_DIR = '.rcpz/cache';

export class ProjectLoadError extends Error {}

export function serializeProject(p: WeaponPackProject): string {
  const { external: _external, ...rest } = p;
  return JSON.stringify(rest as SerializedProject, sortedReplacer, 2) + '\n';
}

function sortedReplacer(this: unknown, _key: string, value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  const src = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(src).sort()) out[k] = src[k];
  return out;
}

export function parseProject(text: string): WeaponPackProject {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new ProjectLoadError(`That project file isn't valid JSON: ${(e as Error).message}`);
  }
  if (!raw || typeof raw !== 'object') throw new ProjectLoadError('That project file is empty.');
  const obj = raw as Record<string, unknown>;
  if (typeof obj.schemaVersion !== 'number') {
    throw new ProjectLoadError("That file isn't a PZ Gunworks Studio project.");
  }
  if (obj.schemaVersion > SCHEMA_VERSION) {
    throw new ProjectLoadError(
      `This project was made with a newer version of the app (format ${obj.schemaVersion}, this app reads ${SCHEMA_VERSION}). Update the app to open it.`,
    );
  }
  return hydrate(migrate(obj));
}

function migrate(obj: Record<string, unknown>): Record<string, unknown> {
  let cur = obj;
  cur.schemaVersion = SCHEMA_VERSION;
  return cur;
}

function hydrate(o: Record<string, unknown>): WeaponPackProject {
  const gw = (o.gunworks ?? {}) as Record<string, unknown>;
  const scripts = (o.scripts ?? {}) as Record<string, unknown>;
  const anims = (o.anims ?? {}) as Record<string, unknown>;
  const obj = <T>(v: unknown): T => ((v ?? {}) as T);
  const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

  return {
    schemaVersion: SCHEMA_VERSION,
    id: typeof o.id === 'string' ? o.id : 'pack',
    meta: obj(o.meta),
    layout: obj(o.layout),
    assets: { records: obj((o.assets as Record<string, unknown> | undefined)?.records) },
    scripts: {
      items: obj(scripts.items),
      models: obj(scripts.models),
      sounds: obj(scripts.sounds),
      recipes: Object.fromEntries(Object.entries(obj<Record<string, unknown>>(scripts.recipes)).filter(([, r]) => r && typeof r === 'object')) as WeaponPackProject['scripts']['recipes'],
      registries: {
        ammoTypes: arr((scripts.registries as Record<string, unknown> | undefined)?.ammoTypes),
        itemTags: arr((scripts.registries as Record<string, unknown> | undefined)?.itemTags),
      },
      ...(Array.isArray(scripts.verbatim) ? { verbatim: scripts.verbatim } : {}),
    },
    ...(o.takeover && typeof o.takeover === 'object' ? { takeover: o.takeover } : {}),
    ...(o.animOnly && typeof o.animOnly === 'object' ? { animOnly: o.animOnly } : {}),
    ...(o.iconSettings && typeof o.iconSettings === 'object' ? { iconSettings: o.iconSettings } : {}),
    gunworks: {
      weapons: obj(gw.weapons),
      ammo: {
        families: obj((gw.ammo as Record<string, unknown> | undefined)?.families),
        itemFamilies: obj((gw.ammo as Record<string, unknown> | undefined)?.itemFamilies),
        ammoStats: obj((gw.ammo as Record<string, unknown> | undefined)?.ammoStats),
        familySources: obj((gw.ammo as Record<string, unknown> | undefined)?.familySources),
      },
      magazines: {
        profiles: obj((gw.magazines as Record<string, unknown> | undefined)?.profiles),
        weaponProfiles: obj((gw.magazines as Record<string, unknown> | undefined)?.weaponProfiles),
      },
      speedLoaders: obj(gw.speedLoaders),
      rateOfFire: {
        weapons: obj((gw.rateOfFire as Record<string, unknown> | undefined)?.weapons),
        spreadParts: obj((gw.rateOfFire as Record<string, unknown> | undefined)?.spreadParts),
        spreadAmmo: obj((gw.rateOfFire as Record<string, unknown> | undefined)?.spreadAmmo),
      },
      railing: {
        railings: obj((gw.railing as Record<string, unknown> | undefined)?.railings),
        weaponExclusions: obj((gw.railing as Record<string, unknown> | undefined)?.weaponExclusions),
        exclusives: arr((gw.railing as Record<string, unknown> | undefined)?.exclusives),
      },
      partStats: obj(gw.partStats),
      universal: { outcomes: arr((gw.universal as Record<string, unknown> | undefined)?.outcomes) },
      dynamicPairs: arr(gw.dynamicPairs),
      upgradeExclusives: arr(gw.upgradeExclusives),
      requiredAttachments: arr(gw.requiredAttachments),
      preventRemoval: arr(gw.preventRemoval),
      foldingBipod: obj(gw.foldingBipod),
      foldingStock: obj(gw.foldingStock),
      bayonets: {
        mountable: obj((gw.bayonets as Record<string, unknown> | undefined)?.mountable),
        knives: arr((gw.bayonets as Record<string, unknown> | undefined)?.knives),
        integrated: obj((gw.bayonets as Record<string, unknown> | undefined)?.integrated),
        exclusives: arr((gw.bayonets as Record<string, unknown> | undefined)?.exclusives),
      },
      underbarrels: arr(gw.underbarrels),
      ordnance: {
        items: obj((gw.ordnance as Record<string, unknown> | undefined)?.items),
        ammo: obj((gw.ordnance as Record<string, unknown> | undefined)?.ammo),
      },
    },
    anims: {
      clips: obj(anims.clips),
      nodes: obj(anims.nodes),
      gripSets: obj(anims.gripSets),
      cleanBases: obj(anims.cleanBases),
    },
    i18n: {
      languages: arr<string>((o.i18n as Record<string, unknown> | undefined)?.languages).length
        ? arr<string>((o.i18n as Record<string, unknown> | undefined)?.languages)
        : ['EN'],
      entries: obj((o.i18n as Record<string, unknown> | undefined)?.entries),
    },
    world: {
      distribution: arr((o.world as Record<string, unknown> | undefined)?.distribution),
      sandbox: arr((o.world as Record<string, unknown> | undefined)?.sandbox),
      ...((o.world as Record<string, unknown> | undefined)?.luaSpawns ? { luaSpawns: obj((o.world as Record<string, unknown>).luaSpawns) } : {}),
    },
    publish: obj(o.publish),
    recipeDefaults: obj(o.recipeDefaults),
    links: obj(o.links),
    external: EMPTY_EXTERNAL,
  } as WeaponPackProject;
}

export interface OwnedFile { sha256: string; generator: string; marked: boolean }
export interface OwnershipManifest {
  schemaVersion: 1;
  projectId: string;
  generatedAt: string;
  files: Record<string, OwnedFile>;
}

export const emptyManifest = (projectId: string): OwnershipManifest => ({
  schemaVersion: 1, projectId, generatedAt: new Date(0).toISOString(), files: {},
});

export const serializeManifest = (m: OwnershipManifest): string => JSON.stringify(m, sortedReplacer, 2) + '\n';

export function parseManifest(text: string, projectId: string): OwnershipManifest {
  try {
    const m = JSON.parse(text) as OwnershipManifest;
    if (!m || typeof m !== 'object' || typeof m.files !== 'object') return emptyManifest(projectId);
    return { schemaVersion: 1, projectId: m.projectId ?? projectId, generatedAt: m.generatedAt ?? '', files: m.files ?? {} };
  } catch {
    return emptyManifest(projectId);
  }
}
