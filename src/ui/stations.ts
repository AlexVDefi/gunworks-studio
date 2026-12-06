import type { WeaponPackProject, WeaponItemDef } from '@core/model/project';
import { isWeapon } from '@core/model/project';
import { lootOf } from '@core/world/loot';
import { recipeById, vanillaFeel } from '@core/model/recipes';
import { vanillaAmmo } from '@core/gunworks/vanilla-ammo';
import type { Finding } from '@core/validate/findings';

export type { StationId } from '@core/validate/stations-shared';
import type { StationId } from '@core/validate/stations-shared';

export type StationStatus = 'empty' | 'default' | 'doing' | 'done' | 'notNeeded' | 'warn' | 'blocked';

const COMPLETE: ReadonlySet<StationStatus> = new Set(['done', 'default', 'notNeeded']);
export const isComplete = (s: StationStatus): boolean => COMPLETE.has(s);

export const STATUS_LABEL: Record<StationStatus, string> = {
  empty: 'Not started', default: 'Using defaults', doing: 'In progress', done: 'Done',
  notNeeded: 'Not needed', warn: 'Check this', blocked: 'Must fix',
};

export type StationGroup = 'build' | 'handling' | 'world';

export const GROUP_LABEL: Record<StationGroup, string> = { build: 'Build', handling: 'Handling', world: 'In the world' };

export interface Station {
  id: StationId;
  label: string;
  group: StationGroup;
  needs?: { station: StationId; why: string };
}

export const STATIONS: Station[] = [
  { id: 'model', label: 'Model', group: 'build' },
  { id: 'attachments', label: 'Attachments', group: 'build', needs: { station: 'model', why: 'Add the model first.' } },
  { id: 'icon', label: 'Icon', group: 'build', needs: { station: 'model', why: 'Add the model first.' } },
  { id: 'ammo', label: 'Ammo', group: 'handling' },
  { id: 'fire', label: 'Fire', group: 'handling' },
  { id: 'stats', label: 'Stats', group: 'handling' },
  { id: 'animation', label: 'Animation', group: 'handling', needs: { station: 'ammo', why: 'Set how it reloads in Ammo first.' } },
  { id: 'sound', label: 'Sound', group: 'handling' },
  { id: 'text', label: 'Text', group: 'world' },
  { id: 'craft', label: 'Crafting', group: 'world' },
  { id: 'loot', label: 'Where it spawns', group: 'world' },
];

export const stationById = (id: StationId): Station => STATIONS.find((s) => s.id === id)!;

const RANK: Record<StationStatus, number> = { blocked: 4, warn: 3, doing: 2, empty: 1, default: 0, notNeeded: 0, done: 0 };

export interface StationState {
  status: StationStatus;
  note?: string;
  locked?: boolean;
}

export type GunStations = Record<StationId, StationState>;

export function gunStations(p: WeaponPackProject, fullType: string, findings: Finding[] = []): GunStations {
  const item = p.scripts.items[fullType];
  const weapon = item && isWeapon(item) ? (item as WeaponItemDef) : null;
  const model = weapon ? p.scripts.models[weapon.modelId] : undefined;
  const gw = p.gunworks.weapons[fullType];
  const rof = p.gunworks.rateOfFire.weapons[fullType];

  const hasMesh = !!model?.meshAssetId;
  const spots = weapon && model ? [...new Set(weapon.attachments.map((a) => a.attachmentNameParent))] : [];
  const placedPoints = spots.filter((n) => model?.attachments[n] && isPlaced(model.attachments[n])).length;
  const totalPoints = spots.length;
  const reload = gw?.reload?.[0];
  const stagesBuilt = reload ? Object.keys(reload.stages).length : 0;

  const st = (status: StationStatus, note?: string): StationState => ({ status, note });

  const snap = p.recipeDefaults[fullType];
  const live = (key: string): unknown => {
    if (key.startsWith('stats.')) return (weapon?.stats as Record<string, unknown> | undefined)?.[key.slice(6)];
    if (key.startsWith('rof.')) return (rof as unknown as Record<string, unknown> | undefined)?.[key.slice(4)];
    if (key === 'fireModes') return weapon?.fireModePossibilities;
    if (key === 'weaponReloadType') return weapon?.weaponReloadType;
    if (key === 'magazineCapacity') return weapon?.maxAmmo;
    if (key === 'archetype') return reload?.archetype;
    return undefined;
  };
  const untouched = (pick: (key: string) => boolean): boolean => !!snap
    && Object.entries(snap.values).filter(([k]) => pick(k)).every(([k, v]) => JSON.stringify(live(k)) === JSON.stringify(v));
  const recipe = snap ? recipeById(snap.recipeId) : undefined;
  const templateSounds = recipe ? vanillaFeel(recipe).sounds : null;
  const templateRound = recipe ? vanillaAmmo(recipe.round)?.id : undefined;

  const out: GunStations = {
    model: hasMesh ? st('done') : st('empty', 'No model yet.'),

    attachments: totalPoints === 0
      ? st('notNeeded', 'No attachment spots. Many guns need none.')
      : placedPoints === 0
        ? st('empty', 'No spots placed yet.')
        : placedPoints < totalPoints
          ? st('doing', `${placedPoints} of ${totalPoints} spots placed.`)
          : st('done'),

    stats: !weapon || !Object.keys(weapon.stats).length
      ? st('empty')
      : untouched((k) => k.startsWith('stats.')) ? st('default', "Using the gun type's values.") : st('done'),
    ammo: !weapon?.ammoType
      ? st('empty')
      : untouched((k) => k === 'weaponReloadType' || k === 'magazineCapacity' || k === 'archetype') && weapon.ammoType === templateRound
        ? st('default', "Using the gun type's round and feed.")
        : st('done'),
    fire: !rof
      ? st('default', "Using the game's fire rate.")
      : untouched((k) => k.startsWith('rof.') || k === 'fireModes') ? st('default', "Using the gun type's fire rate.") : st('done'),

    rules: hasPartRules(p, fullType) ? st('done') : st('notNeeded', 'No part rules. Most guns need none.'),

    animation: (() => {
      const set = gw?.grip?.[0]?.setId ? p.anims.gripSets[gw.grip[0].setId] : undefined;
      const gripTotal = set?.clipIds.length ?? 0;
      const gripDone = set ? set.clipIds.filter((id) => p.anims.clips[id]?.done).length : 0;
      const gripNote = gripTotal && gripDone < gripTotal ? `Grip: ${gripDone} of ${gripTotal} done.` : null;

      if (!reload || reload.style === 'none') {
        if (gripTotal) return gripNote ? st('doing', gripNote) : st('done');
        return st('default', 'Using the built-in animation.');
      }
      if (stagesBuilt === 0 && !gripTotal) return st('doing', 'No animations yet.');
      if (gripNote) return st('doing', gripNote);
      return stagesBuilt === 0 ? st('doing', 'No animations yet.') : st('done');
    })(),

    sound: !weapon
      ? st('empty')
      : !Object.keys(weapon.sounds).length || (templateSounds && JSON.stringify(sortKeys(weapon.sounds)) === JSON.stringify(sortKeys(templateSounds)))
        ? st('default', 'Using the built-in sounds.')
        : st('done'),
    icon: weapon?.iconAssetId ? st('done') : st('empty', 'No icon yet.'),
    text: weapon?.displayName ? st('done') : st('empty'),

    craft: Object.values(p.scripts.recipes).some((r) => r.outputs.some((o) => o.item === fullType))
      ? st('done')
      : st('notNeeded', 'No recipe. Players can only find it.'),
    loot: lootOf(p.world.distribution, fullType).length || p.world.luaSpawns?.[fullType] ? st('done') : st('empty'),
  };

  for (const f of findings) {
    const station = f.where.station;
    if (!station || !(station in out)) continue;
    if (f.where.gun !== fullType) continue;
    const status: StationStatus | null =
      f.severity === 'blocker' ? 'blocked' : f.severity === 'warning' ? 'warn' : null;
    if (!status) continue;
    if (RANK[status] > RANK[out[station].status]) out[station] = { status, note: f.title };
  }

  for (const s of STATIONS) {
    if (!s.needs) continue;
    const dep = out[s.needs.station].status;
    if (dep === 'empty' || dep === 'blocked') out[s.id] = { ...out[s.id], locked: true };
  }
  return out;
}

const sortKeys = (o: object): Array<[string, unknown]> => Object.entries(o).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b));

const isPlaced = (t: { offset: [number, number, number]; rotate: [number, number, number] }): boolean =>
  t.offset.some((v) => v !== 0) || t.rotate.some((v) => v !== 0);

function hasPartRules(p: WeaponPackProject, _fullType: string): boolean {
  const gw = p.gunworks;
  return gw.requiredAttachments.length > 0
    || gw.upgradeExclusives.length > 0
    || gw.dynamicPairs.length > 0
    || gw.preventRemoval.length > 0
    || gw.railing.exclusives.length > 0;
}

export function worstStatus(s: GunStations): StationStatus {
  let worst: StationStatus = 'done';
  for (const x of STATIONS) if (RANK[s[x.id].status] > RANK[worst]) worst = s[x.id].status;
  return worst;
}

export function gunProgress(s: GunStations): { done: number; total: number } {
  return { done: STATIONS.filter((x) => isComplete(s[x.id].status)).length, total: STATIONS.length };
}

export function nextStation(s: GunStations, current: StationId): StationId | null {
  const order = STATIONS.map((x) => x.id);
  const from = order.indexOf(current) + 1;
  const open = (id: StationId) => !s[id].locked && !isComplete(s[id].status);
  for (let i = 0; i < order.length; i++) {
    const id = order[(from + i) % order.length];
    if (id !== current && open(id)) return id;
  }
  return null;
}

export const DOT_CLASS: Record<StationStatus, string> = {
  empty: '', default: 'default', doing: 'doing', done: 'done', notNeeded: 'skip', warn: 'warn', blocked: 'bad',
};
