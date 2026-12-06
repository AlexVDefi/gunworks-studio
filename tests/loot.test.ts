import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { captureDistributionLua, readLootContainers } from '@core/lua/distribution-sandbox';
import { emitDistribution } from '@core/emit/world-emit';
import { lootOf, lootTable, setLoot, spawnLike, spotsLike, suggestTwin } from '@core/world/loot';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import type { LootContainerInfo, WeaponPackProject } from '@core/model/project';

const GS_LOOT = fs.readFileSync(fileURLToPath(new URL(
  './fixtures/gunsmithing-1.1.0/lua/server/Gunsmithing/GunsmithingDistribution.lua', import.meta.url,
)), 'utf8');

function pack(recipeId = 'pump-shotgun') {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns' });
  const g = gunFromRecipe(recipeById(recipeId)!, p, { displayName: 'Coach Gun' });
  p = applyPatch(p, addGunPatch(g, p)).next;
  return { project: p as WeaponPackProject, fullType: g.fullType };
}

const index = (containers: Record<string, LootContainerInfo>) => containers;

describe('reading a loot script', () => {
  it('captures every placement Gunsmithing makes, and that it does nothing else', () => {
    const c = captureDistributionLua(GS_LOOT, 'GunsmithingDistribution.lua');
    expect(c.pure).toBe(true);
    expect(c.defined).toEqual([]);
    expect(c.placements).toHaveLength(90);
    expect(c.placements).toContainEqual({ container: 'GunStoreRifles', item: 'Gunsmithing.Musket1770', weight: 1 });
    expect(c.placements).toContainEqual({ container: 'ArmyStorageAmmunition', item: 'Gunsmithing.CapsPackage', weight: 3 });
  });

  it.each([
    ['reads a sandbox option', 'local w = SandboxVars.MyMod.Rate\ntable.insert(ProceduralDistributions.list.GunStoreGuns.items, "M.Gun")\ntable.insert(ProceduralDistributions.list.GunStoreGuns.items, w)'],
    ['hooks another event', 'Events.OnGameStart.Add(function() end)'],
    ['replaces a container\'s items', 'ProceduralDistributions.list.GunStoreGuns.items = { "M.Gun", 1 }'],
    ['defines its own container', 'ProceduralDistributions.list.MyCrate = { rolls = 1, items = { "M.Gun", 1 } }'],
    ['adds junk', 'table.insert(ProceduralDistributions.list.GunStoreGuns.junk.items, "M.Gun")\ntable.insert(ProceduralDistributions.list.GunStoreGuns.junk.items, 1)'],
  ])('is not pure when it %s', (_why, src) => {
    expect(captureDistributionLua(src, 'x.lua').pure).toBe(false);
  });

  it('names a container a mod defines', () => {
    expect(captureDistributionLua('ProceduralDistributions.list.MyCrate = { rolls = 1, items = {} }', 'x.lua').defined)
      .toEqual(['MyCrate']);
  });

  it('reads a ProceduralDistributions list, qualifying vanilla\'s bare names', () => {
    const list = readLootContainers(`ProceduralDistributions = {}
ProceduralDistributions.list = { A = { rolls = 2, items = { "Shotgun", 10, "Mod.Thing", 0.5 }, junk = ClutterTables.BinJunk } }`, 'pd.lua');
    expect(list).toEqual([{ name: 'A', rolls: 2, items: [['Base.Shotgun', 10], ['Mod.Thing', 0.5]] }]);
  });
});

describe('writing it back', () => {
  it('emits a script that places exactly what Gunsmithing\'s own did', () => {
    const { project } = pack();
    const before = captureDistributionLua(GS_LOOT, 'g.lua').placements;
    const byItem = new Map<string, Array<{ container: string; weight: number }>>();
    for (const p of before) byItem.set(p.item, [...(byItem.get(p.item) ?? []), { container: p.container, weight: p.weight }]);
    const p = applyPatch(project, setPath('loot', ['world', 'distribution'],
      [...byItem].map(([item, spots]) => ({ op: 'place', item, spots })))).next;
    const after = captureDistributionLua(emitDistribution(p)!, 'Distribution.lua');
    expect(after.pure).toBe(true);
    const summed = (ps: typeof before) => {
      const m = new Map<string, number>();
      for (const x of ps) m.set(`${x.container}|${x.item}`, Math.round(((m.get(`${x.container}|${x.item}`) ?? 0) + x.weight) * 100) / 100);
      return Object.fromEntries([...m].sort());
    };
    expect(summed(after.placements)).toEqual(summed(before));
  });

  it('merges every op shape into one container table', () => {
    const t = lootTable([
      { op: 'insert', baseItem: '', chance: 2, tables: ['A', 'B'], newItem: 'M.Gun' },
      { op: 'place', item: 'M.Ammo', spots: [{ container: 'A', weight: 4 }] },
      { op: 'insertMany', baseItem: '', chance: 1, tables: ['B'], items: ['M.Part', 'M.Ammo'] },
    ]);
    expect(Object.fromEntries([...t].map(([c, m]) => [c, Object.fromEntries(m)]))).toEqual({
      A: { 'M.Ammo': 4, 'M.Gun': 2 },
      B: { 'M.Ammo': 1, 'M.Gun': 2, 'M.Part': 1 },
    });
  });
});

describe('editing where an item spawns', () => {
  it('takes the item out of a shared op and leaves the rest of it alone', () => {
    const { project } = pack();
    const p = applyPatch(project, setPath('seed', ['world', 'distribution'], [
      { op: 'insertMany', baseItem: '', chance: 1, tables: ['B'], items: ['M.Part', 'M.Ammo'] },
    ])).next;
    const next = applyPatch(p, setLoot(p, 'M.Ammo', [{ container: 'C', weight: 3 }], 'move')).next;
    expect(lootOf(next.world.distribution, 'M.Ammo')).toEqual([{ container: 'C', weight: 3 }]);
    expect(lootOf(next.world.distribution, 'M.Part')).toEqual([{ container: 'B', weight: 1 }]);
  });

  it('copies where a vanilla item spawns, scaled', () => {
    const idx = index({
      GunStoreShotguns: { rolls: 4, items: [['Base.Shotgun', 20], ['Base.ShotgunShells', 10]], source: 'game' },
      PoliceStorageGuns: { rolls: 2, items: [['Base.Shotgun', 8], ['Base.Shotgun', 2]], source: 'game' },
      GunStorePistols: { rolls: 2, items: [['Base.Pistol', 10]], source: 'game' },
    });
    expect(spawnLike(idx, 'Base.Shotgun', 0.5)).toEqual([
      { container: 'GunStoreShotguns', weight: 10 },
      { container: 'PoliceStorageGuns', weight: 5 },
    ]);
  });

  it('copies a sibling in this pack before looking in the game, and needs no game for it', () => {
    const ops = [{ op: 'place' as const, item: 'M.Musket', spots: [{ container: 'GunStoreRifles', weight: 1 }, { container: 'HuntingLockers', weight: 0.8 }] }];
    expect(spotsLike({}, ops, 'M.Musket', 0.5)).toEqual([
      { container: 'GunStoreRifles', weight: 0.5 },
      { container: 'HuntingLockers', weight: 0.4 },
    ]);
    const idx = index({ GunStorePistols: { rolls: 2, items: [['Base.Pistol', 10]], source: 'game' } });
    expect(spotsLike(idx, ops, 'Base.Pistol', 1)).toEqual([{ container: 'GunStorePistols', weight: 10 }]);
  });

  it('suggests the vanilla gun with the same reload type', () => {
    const { project, fullType } = pack('pump-shotgun');
    const idx = index({ GunStoreShotguns: { rolls: 4, items: [['Base.Shotgun', 20]], source: 'game' } });
    expect(suggestTwin(project, idx, fullType)).toBe('Base.Shotgun');
    expect(suggestTwin(project, index({}), fullType)).toBeNull();
  });
});
