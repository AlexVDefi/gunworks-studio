import { setPath, type Patch } from '../model/patch';
import { isWeapon, type ItemDef, type LootSpot, type WeaponPackProject } from '../model/project';
import { lootOf, setLoot } from '../world/loot';
import { vanillaRound } from '../gunworks/vanilla-ammo';
import { missingHandling } from '../model/recipes';
import { deleteItemPatch, fitMagazinePatch } from '../model/items';
import { gunMagazinePatch } from '../model/magazine';
import type { Finding } from './findings';

const IMPLEMENTED = new Set([
  'removeModifier', 'setNodeReverse', 'addRequire', 'addAmmoType', 'seedTranslation',
  'copyWorldStaticModel', 'carryStandIn', 'seedDistribution', 'fillHandling', 'dropRoundFamily', 'magazineAsPart', 'createMagazine', 'removeItem',
]);

export const canFix = (finding: Finding): boolean =>
  Boolean(finding.fix && IMPLEMENTED.has(finding.fix.kind));

export function fixFor(project: WeaponPackProject, finding: Finding): Patch | null {
  const fix = finding.fix;
  if (!fix || !IMPLEMENTED.has(fix.kind)) return null;
  const args = (fix.args ?? {}) as Record<string, string>;

  switch (fix.kind) {
    case 'removeItem':
      return deleteItemPatch(project, args.fullType);

    case 'removeModifier':
      return removeModifier(project, args.system, args.stat);

    case 'setNodeReverse': {
      const node = project.anims.nodes[args.nodeId];
      if (!node || node.reverse) return null;
      return setPath('Play the unload backwards', ['anims', 'nodes', args.nodeId, 'reverse'], true);
    }

    case 'addRequire': {
      const have = project.meta.require;
      if (have.includes(args.modId)) return null;
      const after = project.meta.loadModAfter.includes(args.modId)
        ? project.meta.loadModAfter
        : [...project.meta.loadModAfter, args.modId];
      return {
        label: `Require ${args.modId}`,
        ops: [
          { op: 'set', path: ['meta', 'require'], value: [...have, args.modId] },
          { op: 'set', path: ['meta', 'loadModAfter'], value: after },
        ],
      };
    }

    case 'addAmmoType': {
      const id = args.ammoType;
      const reg = project.scripts.registries.ammoTypes;
      if (reg.some((a) => a.id === id)) return null;
      const item = ammoItemFor(project, id);
      if (!item) return null;
      return setPath(`Add ammo type ${id}`, ['scripts', 'registries', 'ammoTypes'], [...reg, { id, item }]);
    }

    case 'seedTranslation': {
      const item = project.scripts.items[args.fullType];
      if (!item?.displayName) return null;
      const key = `${item.module}.${item.name}`;
      const names = project.i18n.entries.ItemName ?? {};
      if (names[key]?.EN) return null;
      return setPath(
        `Use ${item.displayName} as the English name`,
        ['i18n', 'entries', 'ItemName', key],
        { ...(names[key] ?? {}), EN: item.displayName },
      );
    }

    case 'copyWorldStaticModel': {
      const item = project.scripts.items[args.fullType];
      if (!item?.worldStaticModel || item.staticModel) return null;
      return setPath(`Use the ground model for ${item.name}`, ['scripts', 'items', args.fullType, 'staticModel'], item.worldStaticModel);
    }

    case 'carryStandIn':
      return carryStandIn(project, args.item, args.module);

    case 'createMagazine': {
      const patch = gunMagazinePatch(project, args.fullType);
      return patch ? { ...patch, label: fix.label } : null;
    }

    case 'magazineAsPart': {
      const patch = fitMagazinePatch(project, args.fullType);
      return patch ? { ...patch, label: fix.label } : null;
    }

    case 'dropRoundFamily': {
      const { families, itemFamilies, familySources } = project.gunworks.ammo;
      if (!itemFamilies[args.family] || families[args.family]?.length || familySources?.[args.family]) return null;
      return { label: fix.label, ops: [{ op: 'delete', path: ['gunworks', 'ammo', 'itemFamilies', args.family] }] };
    }

    case 'fillHandling': {
      const gun = project.scripts.items[args.fullType];
      if (!gun || !isWeapon(gun)) return null;
      const m = missingHandling(gun);
      const ops: Patch['ops'] = [
        ...Object.entries(m.stats).map(([k, v]) => ({ op: 'set' as const, path: ['scripts', 'items', gun.id, 'stats', k], value: v })),
        ...Object.entries(m.raw).map(([k, v]) => ({ op: 'set' as const, path: ['scripts', 'items', gun.id, 'raw', k], value: v })),
      ];
      return ops.length ? { label: fix.label, ops } : null;
    }

    case 'seedDistribution': {
      const spots = (fix.args?.spots ?? []) as LootSpot[];
      if (!spots.length || lootOf(project.world.distribution, args.fullType).length) return null;
      return setLoot(project, args.fullType, spots, fix.label);
    }

    default:
      return null;
  }
}

function carryStandIn(project: WeaponPackProject, item: string, module: string): Patch | null {
  const round = vanillaRound(item);
  if (!round || !module) return null;
  const name = `${item.split('.').pop()}_Carried`;
  const fullType = `${module}.${name}`;
  const ops: Patch['ops'] = [];
  if (!project.scripts.items[fullType]) {
    const def: ItemDef = {
      id: fullType, module, name, kind: 'reloadProp', displayName: round.label, icon: null,
      weight: 0.01, tags: [], staticModel: round.worldModel, raw: { Hidden: [true] },
    };
    ops.push({ op: 'set', path: ['scripts', 'items', fullType], value: def });
    const names = project.i18n.entries.ItemName ?? {};
    if (!names[fullType]?.EN) {
      ops.push({ op: 'set', path: ['i18n', 'entries', 'ItemName', fullType], value: { ...(names[fullType] ?? {}), EN: round.label } });
    }
  }
  for (const [clipId, clip] of Object.entries(project.anims.clips)) {
    if (!clip.events.some((e) => e.value === item && HAND_MARKERS.has(e.event))) continue;
    const events = clip.events.map((e) => (e.value === item && HAND_MARKERS.has(e.event) ? { ...e, value: fullType } : e));
    ops.push({ op: 'set', path: ['anims', 'clips', clipId, 'events'], value: events });
  }
  return ops.length ? { label: `Add a stand-in for ${round.label.toLowerCase()}`, ops } : null;
}

const HAND_MARKERS = new Set(['gwSetProp', 'gwSetHandProp', 'gwPartToHand']);

function ammoItemFor(project: WeaponPackProject, ammoType: string): string | null {
  for (const item of Object.values(project.scripts.items)) {
    if (isWeapon(item) || item.kind !== 'ammo') continue;
    const full = `${item.module}.${item.name}`;
    for (const gun of Object.values(project.scripts.items)) {
      if (!isWeapon(gun) || gun.ammoType !== ammoType) continue;
      if (gun.name.toLowerCase().startsWith(item.name.replace(/Bullets?$/i, '').toLowerCase())) {
        return full;
      }
    }
  }
  const ammo = Object.values(project.scripts.items).find((i) => i.kind === 'ammo');
  return ammo ? `${ammo.module}.${ammo.name}` : null;
}

function removeModifier(project: WeaponPackProject, system: string, stat: string): Patch | null {
  const gw = project.gunworks;
  const strip = <T extends { stat: string }>(mods: T[]) => mods.filter((m) => m.stat !== stat);
  const ops: Patch['ops'] = [];

  if (system === 'Ammo') {
    for (const [k, mods] of Object.entries(gw.ammo.ammoStats)) {
      if (mods.some((m) => m.stat === stat)) {
        ops.push({ op: 'set', path: ['gunworks', 'ammo', 'ammoStats', k], value: strip(mods) });
      }
    }
  } else if (system === 'CustomStatsAttachments') {
    for (const [k, mods] of Object.entries(gw.partStats)) {
      if (mods.some((m) => m.stat === stat)) {
        ops.push({ op: 'set', path: ['gunworks', 'partStats', k], value: strip(mods) });
      }
    }
  } else if (system === 'FoldingBipod') {
    for (const [k, e] of Object.entries(gw.foldingBipod)) {
      if (e.modifiers.deployed.some((m) => m.stat === stat)) {
        ops.push({
          op: 'set',
          path: ['gunworks', 'foldingBipod', k, 'modifiers', 'deployed'],
          value: strip(e.modifiers.deployed),
        });
      }
    }
  } else if (system === 'FoldingStock') {
    for (const [k, e] of Object.entries(gw.foldingStock)) {
      if (e.modifiers.folded.some((m) => m.stat === stat)) {
        ops.push({
          op: 'set',
          path: ['gunworks', 'foldingStock', k, 'modifiers', 'folded'],
          value: strip(e.modifiers.folded),
        });
      }
    }
  }

  return ops.length ? { label: `Remove ${stat}`, ops } : null;
}
