import type { Patch } from '../model/patch';
import {
  isWeapon, type DistributionOp, type ItemKind, type LootContainerInfo, type LootSpot, type LuaSpawn, type WeaponPackProject,
} from '../model/project';
import { captureDistributionLua, readLootContainers } from '../lua/distribution-sandbox';
import { parseScriptFile } from '../scripts/item-parse';

type Loot = Readonly<Record<string, LootContainerInfo>>;

export interface LootSource {
  id: string;
  isMod: boolean;
  modId?: string;
  listDir(relDir: string): Promise<Array<{ name: string; kind: 'file' | 'dir' }>>;
  readText(relPath: string): Promise<string>;
}

export async function scanLootContainers(sources: LootSource[]): Promise<Record<string, LootContainerInfo>> {
  const out: Record<string, LootContainerInfo> = {};
  for (const src of sources.filter((s) => !s.isMod)) {
    try {
      const text = await src.readText('media/lua/server/Items/ProceduralDistributions.lua');
      for (const c of readLootContainers(text, 'ProceduralDistributions.lua') ?? []) {
        out[c.name] = { rolls: c.rolls, items: c.items, source: 'game' };
      }
    } catch {  }
  }
  for (const src of sources.filter((s) => s.isMod)) {
    const walk = async (dir: string, budget: { left: number }): Promise<void> => {
      let entries: Array<{ name: string; kind: 'file' | 'dir' }>;
      try { entries = await src.listDir(dir); } catch { return; }
      for (const e of entries) {
        if (budget.left-- <= 0) return;
        const rel = `${dir}/${e.name}`;
        if (e.kind === 'dir') { await walk(rel, budget); continue; }
        if (!e.name.toLowerCase().endsWith('.lua')) continue;
        let text: string;
        try { text = await src.readText(rel); } catch { continue; }
        if (!text.includes('ProceduralDistributions')) continue;
        for (const name of captureDistributionLua(text, rel).defined) {
          if (!out[name]) out[name] = { rolls: 0, items: [], source: src.modId ?? src.id };
        }
      }
    };
    await walk('media/lua/server', { left: 2000 });
  }
  return out;
}

const TWIN_BY_RELOAD: Record<string, string> = {
  shotgun: 'Base.Shotgun',
  doublebarrelshotgun: 'Base.DoubleBarrelShotgun',
  doublebarrelshotgunsawn: 'Base.DoubleBarrelShotgunSawnoff',
  revolver: 'Base.Revolver',
  handgun: 'Base.Pistol',
  boltactionnomag: 'Base.HuntingRifle',
  leveraction: 'Base.L94_Rifle',
  boltaction: 'Base.AssaultRifle',
};

export const RARITY = [
  { label: 'Much rarer', scale: 0.25 },
  { label: 'Rarer', scale: 0.5 },
  { label: 'Just as common', scale: 1 },
  { label: 'More common', scale: 2 },
] as const;

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function luaSpawnText(spawn: LuaSpawn | undefined): string | null {
  if (!spawn) return null;
  const name = (t: string) => t.slice(t.indexOf('.') + 1);
  if (spawn.via === 'spawner') return `The mod's own Lua spawns it: it comes out of ${name(spawn.from)}.`;
  if (spawn.via === 'replaces') return `The mod's own Lua spawns it in place of ${name(spawn.from)}.`;
  if (spawn.via === 'underbarrel') return `The mod's own Lua swaps it in while ${name(spawn.from)} is fitted.`;
  return "The mod's own Lua adds it to loot.";
}

export function lootOf(ops: DistributionOp[], item: string): LootSpot[] {
  const by = new Map<string, number>();
  const add = (containers: string[], weight: number) => {
    for (const c of containers) by.set(c, (by.get(c) ?? 0) + weight);
  };
  for (const op of ops) {
    if (op.op === 'place' && op.item === item) for (const s of op.spots) add([s.container], s.weight);
    if (op.op === 'insert' && op.newItem === item) add(op.tables, op.chance);
    if (op.op === 'insertMany' && op.items.includes(item)) add(op.tables, op.chance);
    if (op.op === 'setChance' && op.item === item) add(op.tables, op.chance);
  }
  return [...by].map(([container, weight]) => ({ container, weight: round2(weight) }))
    .sort((a, b) => a.container.localeCompare(b.container));
}

export function lootTable(ops: DistributionOp[]): Map<string, Map<string, number>> {
  const items = new Set<string>();
  for (const op of ops) {
    if (op.op === 'place' || op.op === 'setChance') items.add(op.item);
    if (op.op === 'insert') items.add(op.newItem);
    if (op.op === 'insertMany') for (const i of op.items) items.add(i);
  }
  const out = new Map<string, Map<string, number>>();
  for (const item of [...items].sort()) {
    for (const s of lootOf(ops, item)) {
      if (s.weight <= 0) continue;
      if (!out.has(s.container)) out.set(s.container, new Map());
      out.get(s.container)!.set(item, s.weight);
    }
  }
  return out;
}

export function setLoot(project: WeaponPackProject, item: string, spots: LootSpot[], label: string): Patch {
  const next: DistributionOp[] = [];
  for (const op of project.world.distribution) {
    if (op.op === 'place' && op.item === item) continue;
    if (op.op === 'insert' && op.newItem === item) continue;
    if (op.op === 'setChance' && op.item === item) continue;
    if (op.op === 'insertMany' && op.items.includes(item)) {
      const items = op.items.filter((i) => i !== item);
      if (items.length) next.push({ ...op, items });
      continue;
    }
    next.push(op);
  }
  const kept = spots.filter((s) => s.container.trim());
  if (kept.length) next.push({ op: 'place', item, spots: kept.map((s) => ({ container: s.container.trim(), weight: s.weight })) });
  return { label, ops: [{ op: 'set', path: ['world', 'distribution'], value: next }] };
}

export function spawnLike(containers: Loot, model: string, scale: number): LootSpot[] {
  const out: LootSpot[] = [];
  for (const [container, info] of Object.entries(containers)) {
    let weight = 0;
    for (const [it, w] of info.items) if (it === model) weight += w;
    if (weight > 0) out.push({ container, weight: round2(weight * scale) });
  }
  return out.sort((a, b) => a.container.localeCompare(b.container));
}

export function spotsLike(containers: Loot, ops: DistributionOp[], model: string, scale: number): LootSpot[] {
  const own = lootOf(ops, model);
  if (own.length) return own.map((s) => ({ container: s.container, weight: round2(s.weight * scale) }));
  return spawnLike(containers, model, scale);
}

export function suggestTwin(project: WeaponPackProject, containers: Loot, item: string): string | null {
  const def = project.scripts.items[item];
  if (!def || !isWeapon(def)) return null;
  const twin = TWIN_BY_RELOAD[(def.weaponReloadType ?? '').toLowerCase()];
  return twin && spawnLike(containers, twin, 1).length ? twin : null;
}

export function lootModels(containers: Loot): string[] {
  const count = new Map<string, number>();
  for (const info of Object.values(containers)) {
    for (const [it] of info.items) count.set(it, (count.get(it) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([it]) => it);
}

export function scriptItemKinds(files: ReadonlyArray<{ rel: string; text: string }>): Record<string, ItemKind> {
  const out: Record<string, ItemKind> = {};
  for (const f of files) {
    for (const it of parseScriptFile(f.text, f.rel, undefined, { keepProps: true }).items) {
      if (it.fullType in out) continue;
      const cat = it.props?.DisplayCategory;
      const ammo = String(Array.isArray(cat) ? cat[0] : cat ?? '').trim().toLowerCase() === 'ammo';
      const sub = it.props?.SubCategory;
      const firearm = String(Array.isArray(sub) ? sub[0] : sub ?? '').trim().toLowerCase() === 'firearm';
      out[it.fullType] = it.kind === 'generic' && ammo ? 'ammo' : it.kind === 'weapon' && !firearm ? 'generic' : it.kind;
    }
  }
  return out;
}

const NEAR: Partial<Record<ItemKind, ItemKind[]>> = {
  magazine: ['magazine', 'ammo'],
  ammo: ['ammo', 'magazine'],
  weapon: ['weapon', 'weaponPart'],
  weaponPart: ['weaponPart', 'weapon'],
};

export function rankLootModels(kind: ItemKind | undefined, items: string[], kindOf: (id: string) => ItemKind | undefined): string[] {
  const near = (kind && NEAR[kind]) || [];
  if (!near.length) return items;
  const rank = (id: string) => { const k = kindOf(id); const i = k ? near.indexOf(k) : -1; return i < 0 ? near.length : i; };
  return items.map((id, i) => ({ id, i, r: rank(id) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.id);
}

export function containerSummary(containers: Loot, container: string, focus?: string, max = 4): string | null {
  const info = containers[container];
  if (!info) return null;
  if (!info.items.length) return `added by ${info.source}`;
  const by = new Map<string, number>();
  for (const [it, w] of info.items) by.set(it, round2((by.get(it) ?? 0) + w));
  const name = (it: string) => it.replace(/^Base\./, '');
  const lead = focus && by.has(focus) ? `${name(focus)} ${by.get(focus)} here. ` : '';
  const top = [...by].filter(([it]) => it !== focus).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max)
    .map(([it, w]) => `${name(it)} ${w}`);
  return `${lead}${by.size} items, e.g. ${top.join(', ')}`;
}
