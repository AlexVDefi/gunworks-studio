import { describe, expect, it } from 'vitest';
import { discoverWorkshopMods } from '../src/platform/mod-discovery';

type Tree = { [name: string]: Tree | string };

function dir(name: string, tree: Tree): FileSystemDirectoryHandle {
  const handle = {
    kind: 'directory' as const,
    name,
    async *values() {
      for (const [k, v] of Object.entries(tree)) {
        yield typeof v === 'string'
          ? { kind: 'file' as const, name: k, getFile: async () => ({ text: async () => v }) }
          : dir(k, v);
      }
    },
    async getDirectoryHandle(child: string) {
      const v = tree[child];
      if (!v || typeof v === 'string') throw new Error(`no dir ${child}`);
      return dir(child, v);
    },
    async getFileHandle(child: string) {
      const v = tree[child];
      if (typeof v !== 'string') throw new Error(`no file ${child}`);
      return { kind: 'file' as const, name: child, getFile: async () => ({ text: async () => v }) };
    },
  };
  return handle as unknown as FileSystemDirectoryHandle;
}

const MOD_INFO = 'name=N-A-Guns\nid=NAGuns\n';

const SPLIT: Tree = {
  '42.13': { 'mod.info': MOD_INFO, media: { scripts: { 'guns.txt': '' }, lua: {}, AnimSets: {} } },
  common: { media: { models_X: { NA_GUNS: { 'NA_P90_NOMAG.fbx': '' } }, textures: { NA_GUNS: { 'NA_P90.png': '' } } } },
  ZomboidLua: {},
};

const FLAT: Tree = {
  '42.13': { 'mod.info': MOD_INFO, media: { scripts: { 'guns.txt': '' }, models_X: { 'X.fbx': '' }, textures: { 'X.png': '' } } },
};

const LUA_ONLY_BUILD: Tree = {
  '42.13': { 'mod.info': MOD_INFO, media: { lua: { client: { 'x.lua': '' } } } },
  common: { media: { scripts: { 'guns.txt': '' }, models_X: { 'X.fbx': '' }, textures: { 'X.png': '' } } },
};

const rootNames = (roots: FileSystemDirectoryHandle[]) => roots.map((r) => r.name);

describe('pointing the app at a mod folder', () => {
  it('takes the build dir AND the sibling common when the mod is split', async () => {
    const mods = await discoverWorkshopMods(dir('N-A-Guns', SPLIT));

    expect(mods.length).toBe(1);
    expect(mods[0].key).toBe('N-A-Guns');
    expect(rootNames(mods[0].roots)).toEqual(['42.13', 'common']);
  });

  it('takes just the build dir when there is no common', async () => {
    const mods = await discoverWorkshopMods(dir('FlatMod', FLAT));
    expect(mods.length).toBe(1);
    expect(rootNames(mods[0].roots)).toEqual(['42.13']);
  });

  it('takes both roots when only the lua lives in the build dir', async () => {
    const mods = await discoverWorkshopMods(dir('SharedMod', LUA_ONLY_BUILD));
    expect(mods.length).toBe(1);
    expect(rootNames(mods[0].roots)).toEqual(['42.13', 'common']);
  });

  it('still enumerates a folder that holds several mods', async () => {
    const mods = await discoverWorkshopMods(dir('mods', { 'N-A-Guns': SPLIT, FlatMod: FLAT }));
    expect(mods.map((m) => m.key).sort()).toEqual(['FlatMod', 'N-A-Guns']);
    expect(rootNames(mods.find((m) => m.key === 'N-A-Guns')!.roots)).toEqual(['42.13', 'common']);
  });

  it('reads mod.info from the build dir, not just the mod root', async () => {
    const mods = await discoverWorkshopMods(dir('N-A-Guns', SPLIT));
    expect(mods[0].name).toBe('N-A-Guns');
    expect(mods[0].infoId).toBe('NAGuns');
  });
});
