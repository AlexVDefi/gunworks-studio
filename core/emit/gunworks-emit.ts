import type {
  FoldingEntry, ReloadProfile, RequiredAttachmentRule, StatModifier, WeaponPackProject, WhenClause,
} from '../model/project';
import { isMagArchetype } from '../model/project';
import { activeStyle, presetName, rulesNamespace, type ReloadRuleName, type ReloadStyleDef } from '../model/reload-style';
import { STAT_REGISTRY, isAppOnlyStage } from '../gunworks/stat-registry';
import { luaComment, luaValue, raw, type LuaValue } from '../lua/lua-value';

export interface GwLuaFile { file: string; body: string }
export interface GwEmitResult { files: GwLuaFile[]; notes: string[] }

const PROFILE_KEY_ORDER = [
  'reload', 'grip', 'animatedParts', 'customStates',
  'animId', 'archetype', 'style', 'magItem', 'sprite', 'attachments', 'durations',
  'shortRackAfterInsert', 'autoRack', 'rules', 'partState', 'consumes', 'id',
  'when', 'attach', 'present',
] as const;

export function emitGunworksLua(p: WeaponPackProject): GwEmitResult {
  const notes: string[] = [];
  const files: GwLuaFile[] = [];
  const add = (file: string, body: string | null) => { if (body) files.push({ file, body }); };

  add('RegisterWeapons.lua', weaponsFile(p, notes));
  add('RegisterAmmo.lua', ammoFile(p));
  add('RegisterMagazines.lua', magazineFile(p));
  add('RegisterRateOfFire.lua', rateOfFireFile(p));
  add('RegisterAttachments.lua', attachmentsFile(p));
  add('RegisterMovingParts.lua', movingPartsFile(p));
  add('RegisterReloadRules.lua', reloadRulesFile(p));

  return { files, notes };
}

function luaFile(o: {
  header: string;
  requires: string[];
  fnName: string;
  body: string[];
}): string | null {
  const lines = o.body.filter((l) => l.trim().length > 0);
  if (!lines.length) return null;

  const body = o.body
    .filter((l, i, a) => l.trim() || (i > 0 && a[i - 1]?.trim()))
    .filter((l, i, a) => l.trim() || i < a.length - 1);

  const req = [...new Set(o.requires)].sort()
    .map((m) => `local ${m} = require("${requirePath(m)}")`);

  return [
    luaComment(o.header),
    '',
    ...req,
    '',
    '---@return nil',
    `local function ${o.fnName}()`,
    ...body.map((l) => (l.trim() ? indent(l) : '')),
    'end',
    '',
    `Events.OnGameBoot.Add(${o.fnName})`,
    '',
  ].join('\n');
}

const indent = (block: string): string =>
  block.split('\n').map((l) => (l.trim() ? `    ${l}` : '')).join('\n');

const MODULE_PATHS: Record<string, string> = { Gunworks: 'WeaponSystems/Gunworks', ReloadRules: 'WeaponSystems/ReloadAnim/Rules' };
const requirePath = (m: string): string => MODULE_PATHS[m] ?? `WeaponSystems/Utils/${m}`;

const call = (fn: string, args: LuaValue[], depth = 0): string =>
  `${fn}(${args.map((a) => luaValue(a, { depth, keyOrder: PROFILE_KEY_ORDER })).join(', ')})`;

const sorted = <T,>(rec: Record<string, T>): Array<[string, T]> =>
  Object.entries(rec).sort((a, b) => a[0].localeCompare(b[0]));

const modifierExpr = (m: StatModifier): LuaValue => {
  switch (m.op) {
    case 'set': return raw(`StatsFactory.Set(${luaValue(m.stat)}, ${luaValue(m.value as LuaValue)})`);
    case 'multiply': return raw(`StatsFactory.Multiply(${luaValue(m.stat)}, ${luaValue(m.factor)})`);
    case 'adjust': return raw(`StatsFactory.Adjust(${luaValue(m.stat)}, ${luaValue(m.offset)})`);
  }
};

const modifierList = (mods: StatModifier[]): LuaValue => mods.map(modifierExpr);

export const restoreStatsFor = (mods: StatModifier[]): string[] =>
  [...new Set(mods.filter((m) => STAT_REGISTRY[m.stat]).map((m) => m.stat))].sort();

const needsStatsFactory = (mods: StatModifier[]) => mods.length > 0;

export function reloadRejection(profile: ReloadProfile): string | null {
  if (!profile.animId) return 'animId is required and must match the AnimSet GunworksReloadAnim value';

  const style = profile.style;
  if (style === 'none') return null;

  if (style === 'attachments') {
    if (!profile.magItem) return 'magItem is required for style = attachments';
    const magPart = profile.attachments?.magPart;
    if (!magPart) return 'attachments.magPart is required for style = attachments';
    if (!profile.attachments?.parts?.[magPart]) return 'attachments.magPart must name a key in attachments.parts';
    return null;
  }

  if (!profile.sprite?.loaded) return 'sprite.loaded is required';
  if (!profile.sprite?.unloaded) return 'sprite.unloaded is required';
  if (!profile.magItem) return 'magItem is required';
  return null;
}

export const isPlaceholderReload = (r: ReloadProfile): boolean =>
  r.style === 'none' && Object.keys(r.stages).length === 0 && !r.partState && !r.consumes?.length;

function durationsOf(profile: ReloadProfile): Record<string, number> | undefined {
  const out: Record<string, number> = {};
  for (const [stage, def] of Object.entries(profile.stages)) {
    if (stage === 'rackAim') continue;
    if (def?.clipLength) out[stage] = def.clipLength;
  }
  if (profile.stages.rackAim?.clipId && !isAppOnlyStage(profile.archetype, 'rackAim')) delete out.rack;
  return Object.keys(out).length ? out : undefined;
}

const whenTable = (w: WhenClause): LuaValue => ({ attach: w.attach, present: w.present });

const PROP_MARKERS = new Set(['gwSetProp', 'gwSetHandProp', 'gwPartToHand', 'gwPartToGun']);

function partStateOf(p: WeaponPackProject, profile: ReloadProfile): ReloadProfile['partState'] {
  const marked = new Set(profile.partState?.props ?? []);
  for (const stage of Object.values(profile.stages)) {
    for (const e of (stage?.clipId ? p.anims.clips[stage.clipId]?.events : undefined) ?? []) {
      if (PROP_MARKERS.has(e.event) && e.value) marked.add(e.value);
    }
  }
  if (!marked.size) return profile.partState;
  return { ...profile.partState, props: [...marked].sort() };
}

function reloadProfileTable(p: WeaponPackProject, profile: ReloadProfile): LuaValue {
  return {
    animId: profile.animId,
    archetype: profile.archetype,
    style: profile.style === 'none' && !isMagArchetype(profile.archetype) ? undefined : profile.style,
    magItem: profile.magItem,
    sprite: profile.sprite ? { loaded: profile.sprite.loaded, unloaded: profile.sprite.unloaded } : undefined,
    attachments: profile.attachments as unknown as LuaValue,
    durations: durationsOf(profile),
    shortRackAfterInsert: profile.shortRackAfterInsert || undefined,
    autoRack: profile.autoRack === false ? false : undefined,
    rules: activeStyle(profile) ? presetName(p.meta.modId, profile.rules!) : undefined,
    partState: partStateOf(p, profile) as unknown as LuaValue,
    when: profile.when ? whenTable(profile.when) : undefined,
  };
}

const profileBlock = (profiles: LuaValue[]): LuaValue => (profiles.length === 1 ? profiles[0] : profiles);

function weaponSpec(p: WeaponPackProject, fullType: string, notes: string[]): LuaValue | null {
  const entry = p.gunworks.weapons[fullType];
  const spec: Record<string, LuaValue> = {};

  const reloads: LuaValue[] = [];
  for (const profile of entry.reload) {
    if (isPlaceholderReload(profile)) continue;
    if (!Object.keys(profile.stages).length) continue;
    const rejected = reloadRejection(profile);
    if (rejected) {
      notes.push(`${fullType}: custom reload left out, Gunworks would refuse it (${rejected}).`);
      continue;
    }
    reloads.push(reloadProfileTable(p, profile));
  }
  if (reloads.length) spec.reload = profileBlock(reloads);

  const grips: LuaValue[] = [];
  for (const grip of entry.grip) {
    if (!grip.animId) continue;
    grips.push({ animId: grip.animId, when: grip.when ? whenTable(grip.when) : undefined });
  }
  if (grips.length) spec.grip = profileBlock(grips);

  const animated = entry.animatedParts?.attachments;
  const models = entry.animatedParts?.models;
  if (models?.open && models.locked) {
    spec.animatedParts = { models: { open: models.open, locked: models.locked } };
  } else if (animated && Object.keys(animated).length) {
    spec.animatedParts = { attachments: animated as unknown as LuaValue };
  }
  if (entry.customStates?.length) spec.customStates = entry.customStates as unknown as LuaValue;

  return Object.keys(spec).length ? spec : null;
}

function weaponsFile(p: WeaponPackProject, notes: string[]): string | null {
  const body: string[] = [];
  const requires = ['Gunworks'];
  const consumes: string[] = [];

  for (const [fullType] of sorted(p.gunworks.weapons)) {
    const spec = weaponSpec(p, fullType, notes);
    if (spec) body.push(call('Gunworks.RegisterWeapon', [fullType, spec]));

    for (const profile of p.gunworks.weapons[fullType].reload) {
      if (profile.consumes?.length) {
        consumes.push(call('ReloadAnim.RegisterConsumes', [fullType, [...profile.consumes]]));
      }
    }
  }

  if (consumes.length) {
    requires.push('ReloadAnim');
    body.push('', ...consumes);
  }

  return luaFile({
    header: 'How each gun reloads, how it is held, and which of its parts move.\n\n'
      + 'One Gunworks.RegisterWeapon call per gun covers all of it. A profile carrying a `when`\n'
      + 'block only applies while that part is attached; the framework turns it into a predicate,\n'
      + 'so this file stays plain data.\n\n'
      + 'durations are the clip lengths. For a non-magazine gun that is the PER-ROUND interval,\n'
      + 'so it must stay equal to the clip or the reload finishes at a different moment on a server\n'
      + 'than it does in singleplayer.',
    requires,
    fnName: 'registerWeapons',
    body,
  });
}

function ammoFile(p: WeaponPackProject): string | null {
  const { families, itemFamilies, ammoStats } = p.gunworks.ammo;
  const body: string[] = [];
  const requires = ['Ammo'];

  for (const [family, bullets] of sorted(families)) {
    body.push(call('Ammo.RegisterAmmoFamily', [family, bullets.map((b) => ({
      type: b.type,
      enum: b.enum && /^[A-Za-z_]\w*(\.[A-Za-z_]\w*)*$/.test(b.enum) ? raw(b.enum) : undefined,
      profile: b.profile,
    }))]));
  }

  for (const [family, items] of sorted(itemFamilies)) {
    if (!items.length) continue;
    body.push(call('Ammo.RegisterItemWithFamily', [family, [...items].sort()]));
  }

  const allMods = Object.values(ammoStats).flat();
  if (Object.keys(ammoStats).length) {
    if (needsStatsFactory(allMods)) requires.push('StatsFactory');
    body.push('');
    const table: Record<string, LuaValue> = {};
    for (const [profile, mods] of sorted(ammoStats)) table[profile] = modifierList(mods);
    body.push(call('Ammo.RegisterMultipleAmmoStats', [table]));

    const restore = restoreStatsFor(allMods);
    if (restore.length) {
      body.push('');
      body.push(luaComment('Every stat the profiles above touch. A stat left out of this list is\nnever put back, so its modifier compounds on every recalculation.'));
      body.push(call('Ammo.RegisterRestoreStats', [restore]));
    }
  }

  return luaFile({
    header: 'Which rounds each gun accepts, and what each round does.',
    requires,
    fnName: 'registerAmmo',
    body,
  });
}

function magazineFile(p: WeaponPackProject): string | null {
  const body: string[] = [];
  const requires: string[] = [];
  const { profiles, weaponProfiles } = p.gunworks.magazines;

  if (Object.keys(profiles).length) {
    requires.push('Magazine');
    for (const [name, mags] of sorted(profiles)) {
      body.push(call('Magazine.RegisterMagazineProfile', [name, [...mags]]));
    }
    for (const [name, weapons] of sorted(weaponProfiles)) {
      if (!weapons.length) continue;
      body.push(call('Magazine.RegisterWeaponWithProfile', [name, [...weapons].sort()]));
    }
  }

  if (Object.keys(p.gunworks.speedLoaders).length) {
    requires.push('SpeedLoader');
    body.push('');
    for (const [weapon, loaders] of sorted(p.gunworks.speedLoaders)) {
      body.push(call('SpeedLoader.RegisterWeapon', [[weapon], [...loaders].sort()]));
    }
  }

  return luaFile({
    header: 'Which magazines fit which guns. The first magazine in a profile is the one the gun\nprefers when more than one fits.',
    requires,
    fnName: 'registerMagazines',
    body,
  });
}

function rateOfFireFile(p: WeaponPackProject): string | null {
  const { weapons, spreadParts, spreadAmmo } = p.gunworks.rateOfFire;
  const body: string[] = [];

  if (Object.keys(weapons).length) {
    const table: Record<string, LuaValue> = {};
    for (const [fullType, e] of sorted(weapons)) {
      table[fullType] = {
        rpm: e.rpm,
        burstCount: e.burstCount,
        enableSpread: e.enableSpread || undefined,
        initialSpread: e.enableSpread ? e.initialSpread : undefined,
        sustainedSpread: e.enableSpread ? e.sustainedSpread : undefined,
        maxSpread: e.enableSpread ? e.maxSpread : undefined,
      };
    }
    body.push(call('RateOfFire.RegisterMultipleWeapons', [table]));
  }

  for (const [partType, mod] of sorted(spreadParts)) {
    body.push(call('RateOfFire.RegisterSpreadPartModifier', [partType, mod as unknown as LuaValue]));
  }
  for (const [ammoType, mod] of sorted(spreadAmmo)) {
    body.push(call('RateOfFire.RegisterSpreadAmmoModifier', [ammoType, mod as unknown as LuaValue]));
  }

  return luaFile({
    header: 'How fast each gun fires, and how much the shots wander when held down.',
    requires: ['RateOfFire'],
    fnName: 'registerRateOfFire',
    body,
  });
}

function attachmentsFile(p: WeaponPackProject): string | null {
  const gw = p.gunworks;
  const body: string[] = [];
  const requires: string[] = [];

  if (Object.keys(gw.railing.railings).length || Object.keys(gw.railing.weaponExclusions).length || gw.railing.exclusives.length) {
    requires.push('Railing');
    for (const [type, accessories] of sorted(gw.railing.railings)) {
      body.push(call('Railing.RegisterRailing', [type, [...accessories].sort()]));
    }
    for (const [weapon, accessories] of sorted(gw.railing.weaponExclusions)) {
      body.push(call('Railing.RegisterWeaponExclusions', [weapon, [...accessories].sort()]));
    }
    for (const [a, b] of [...gw.railing.exclusives].sort(pairCmp)) {
      body.push(call('Railing.SetExclusives', [a, b]));
    }
  }

  const partMods = Object.values(gw.partStats).flat();
  if (Object.keys(gw.partStats).length) {
    requires.push('CustomStatsAttachments');
    if (needsStatsFactory(partMods)) requires.push('StatsFactory');
    body.push('');
    const table: Record<string, LuaValue> = {};
    for (const [part, mods] of sorted(gw.partStats)) table[part] = modifierList(mods);
    body.push(call('CustomStatsAttachments.RegisterMultipleParts', [table]));

    const restore = restoreStatsFor(partMods);
    if (restore.length) {
      body.push(luaComment('Every stat the parts above touch, so removing a part puts it back.'));
      body.push(call('CustomStatsAttachments.RegisterRestoreStats', [restore]));
    }
  }

  if (gw.dynamicPairs.length) {
    requires.push('DynamicAttachment');
    body.push('');
    for (const [a, b] of [...gw.dynamicPairs].sort(pairCmp)) {
      body.push(call('DynamicAttachment.RegisterPair', [a, b]));
    }
  }

  if (gw.upgradeExclusives.length) {
    requires.push('UpgradeExclusives');
    body.push('');
    for (const [a, b] of [...gw.upgradeExclusives].sort(pairCmp)) {
      body.push(call('UpgradeExclusives.SetExclusives', [a, b]));
    }
  }

  if (gw.requiredAttachments.length) {
    requires.push('RequiredAttachment');
    body.push('');
    for (const rule of [...gw.requiredAttachments].sort((a, b) => a.childType.localeCompare(b.childType))) {
      body.push(call('RequiredAttachment.RegisterRequired', [rule.childType, requiredParents(rule.parents)]));
    }
  }

  if (gw.preventRemoval.length) {
    requires.push('PreventRemoval');
    body.push('');
    body.push(call('PreventRemoval.Register', [[...gw.preventRemoval].sort()]));
  }

  if (gw.universal.outcomes.length) {
    requires.push('UniversalAttachment');
    body.push('');
    for (const o of [...gw.universal.outcomes].sort((a, b) => a.weaponType.localeCompare(b.weaponType))) {
      body.push(call('UniversalAttachment.RegisterOutcomes', [o.weaponType, o.genericItemType, [...o.outcomes]]));
    }
  }

  if (gw.underbarrels.length) {
    requires.push('Underbarrel');
    body.push('');
    for (const u of [...gw.underbarrels].sort((a, b) => a.attachmentType.localeCompare(b.attachmentType))) {
      body.push(call('Underbarrel.Register', [{
        attachment: u.attachmentType, weapon: u.underbarrelType, model: u.model === 'self' ? 'self' : undefined,
      }]));
    }
  }

  return luaFile({
    header: 'What can be bolted onto what, and what each part changes.',
    requires,
    fnName: 'registerAttachments',
    body,
  });
}

const RULE_STEPS: Record<ReloadRuleName, string[]> = {
  openWhenChamberEmpty: ['open'],
  rackInTwoStrokes: ['open', 'close'],
  openToLoad: ['open', 'close'],
  stripperClips: ['insertClip'],
  chamberFirstWhenEmpty: ['open', 'loadChamber', 'close'],
};

const RULE_HELPERS: Record<ReloadRuleName, string[]> = {
  openWhenChamberEmpty: ['openIfChamberEmpty'],
  rackInTwoStrokes: [],
  openToLoad: ['openIfClosed', 'closeIfOpen'],
  stripperClips: [],
  chamberFirstWhenEmpty: [],
};

const HELPER_LUA: Record<string, string> = {
  openIfChamberEmpty: `local function openIfChamberEmpty(ctx)
    if ctx.hasChamber and not ctx.chambered and not ctx.boltOpen then
        return { "open" }
    end
end`,
  openIfClosed: `local function openIfClosed(ctx)
    if not ctx.boltOpen then
        return { "open" }
    end
end`,
  closeIfOpen: `local function closeIfOpen(ctx)
    if ctx.boltOpen and not ctx.rackQueued then
        return { "close" }
    end
end`,
};

const STEP_LUA: Record<string, string> = {
  open: `if not ReloadRules.steps.open then
    ReloadRules.RegisterStep("open", {
        create = function(ctx) return ISRackFirearm:new(ctx.character, ctx.gun, ReloadAnim.RACK_PHASE_OPEN) end,
    })
end`,
  close: `if not ReloadRules.steps.close then
    ReloadRules.RegisterStep("close", {
        create = function(ctx) return ISRackFirearm:new(ctx.character, ctx.gun, ReloadAnim.RACK_PHASE_CLOSE) end,
    })
end`,
  insertClip: `if not ReloadRules.steps.insertClip then
    ReloadRules.RegisterStep("insertClip", {
        create = function(ctx)
            if not ctx.bestClip then
                return nil
            end
            local action = ISInsertMagazine:new(ctx.character, ctx.gun, ctx.bestClip)
            if luautils.haveToBeTransfered(ctx.character, ctx.bestClip) then
                return {
                    ISInventoryTransferUtil.newInventoryTransferAction(ctx.character, ctx.bestClip, ctx.bestClip:getContainer(), ctx.character:getInventory()),
                    action,
                }
            end
            return action
        end,
    })
end`,
  loadChamber: `if not ReloadRules.steps[ReloadRules.STEP_LOAD_CHAMBER] then
    ReloadRules.RegisterStep(ReloadRules.STEP_LOAD_CHAMBER, {
        create = function(ctx)
            local ammoType = ctx.action and ctx.action.ammoTypeOverride or nil
            return ISReloadWeaponAction:new(ctx.character, ctx.gun, 1, ammoType, nil, ReloadRules.STEP_LOAD_CHAMBER)
        end,
        dropsRackAfter = true,
    })
end`,
};

const RULE_LUA = (ns: string): Record<ReloadRuleName, string> => ({
  openWhenChamberEmpty: `ReloadRules.Register("${ns}_openWhenChamberEmpty", {
    before = { ejectMag = openIfChamberEmpty, insertMag = openIfChamberEmpty },
})`,
  rackInTwoStrokes: `ReloadRules.Register("${ns}_rackInTwoStrokes", {
    instead = {
        rack = function(ctx)
            if ctx.boltOpen then
                return { "close" }
            end
            return { "open", "close" }
        end,
    },
})`,
  openToLoad: `ReloadRules.Register("${ns}_openToLoad", {
    instead = {
        loadRounds = function(ctx)
            if ctx.rounds + (ctx.chambered and 1 or 0) >= ctx.maxAmmo then
                return {}
            end
        end,
    },
    before = { loadRounds = openIfClosed, insertClip = openIfClosed, unloadRounds = openIfClosed },
    after = { loadRounds = closeIfOpen, insertClip = closeIfOpen },
})`,
  stripperClips: `ReloadRules.Register("${ns}_stripperClips", {
    instead = {
        loadRounds = function(ctx)
            if ctx.bestClip and ctx.clipRounds > 0 and ctx.clipRounds <= ctx.freeSpace then
                return { "insertClip" }
            end
        end,
    },
})`,
  chamberFirstWhenEmpty: `ReloadRules.Register("${ns}_chamberFirstWhenEmpty", {
    before = {
        loadRounds = function(ctx)
            if not ctx.hasChamber or ctx.chambered or ctx.rounds > 0 then
                return nil
            end
            if ctx.boltOpen then
                return { "loadChamber", "close" }
            end
            return { "open", "loadChamber", "close" }
        end,
    },
})`,
});

function reloadRulesFile(p: WeaponPackProject): string | null {
  const styles = new Map<string, ReloadStyleDef>();
  for (const w of Object.values(p.gunworks.weapons)) {
    for (const r of w.reload) {
      const s = activeStyle(r);
      if (s) styles.set(s.id, s);
    }
  }
  if (!styles.size) return null;
  const ns = rulesNamespace(p.meta.modId);
  const rules = [...new Set([...styles.values()].flatMap((s) => s.rules))];
  const steps = new Set(rules.flatMap((r) => RULE_STEPS[r]));
  const helpers = new Set(rules.flatMap((r) => RULE_HELPERS[r]));
  const ruleLua = RULE_LUA(ns);

  const body: string[] = [];
  for (const name of ['open', 'close', 'insertClip', 'loadChamber']) if (steps.has(name)) body.push(STEP_LUA[name]);
  body.push('');
  for (const h of ['openIfChamberEmpty', 'openIfClosed', 'closeIfOpen']) if (helpers.has(h)) body.push(HELPER_LUA[h]);
  body.push('');
  for (const r of rules) body.push(ruleLua[r]);
  body.push('');
  for (const s of [...styles.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    body.push(call('ReloadRules.RegisterPreset', [presetName(p.meta.modId, s.id), s.rules.map((r) => `${ns}_${r}`)]));
  }

  return luaFile({
    header: 'How each reload is made of steps: open and close strokes, stripper clips, a round into the chamber.',
    requires: [...(steps.has('open') || steps.has('close') ? ['ReloadAnim'] : []), 'ReloadRules'],
    fnName: 'registerReloadRules',
    body,
  });
}

const pairCmp = (x: [string, string], y: [string, string]) => x[0].localeCompare(y[0]) || x[1].localeCompare(y[1]);

function requiredParents(parents: RequiredAttachmentRule['parents']): LuaValue {
  if (Array.isArray(parents)) return [...parents].sort();
  return {
    all: parents.all?.length ? [...parents.all].sort() : undefined,
    any: parents.any?.length ? [...parents.any].sort() : undefined,
  };
}

function foldingTable(e: FoldingEntry, active: 'folded' | 'deployed'): LuaValue {
  const parts = e.attachments?.partType && e.attachments.folded && e.attachments.deployed ? e.attachments : undefined;
  return {
    attachments: parts as unknown as LuaValue,
    models: parts ? undefined : e.models as unknown as LuaValue,
    initialState: e.initialState,
    modifiers: e.modifiers[active].length ? { [active]: modifierList(e.modifiers[active]) } : undefined,
  };
}

function bipodRestParts(p: WeaponPackProject): string[] {
  const out = new Set<string>();
  const folded = new Set<string>();
  for (const e of Object.values(p.gunworks.foldingBipod)) {
    if (!e.attachments?.partType) continue;
    if (e.attachments.deployed) out.add(e.attachments.deployed);
    if (e.attachments.folded) folded.add(e.attachments.folded);
  }
  for (const [ft, item] of Object.entries(p.scripts.items)) {
    if (item.kind === 'weaponPart' && /^bipod$/i.test(item.partType ?? '') && !folded.has(ft)) out.add(ft);
  }
  return [...out].sort();
}

function movingPartsFile(p: WeaponPackProject): string | null {
  const gw = p.gunworks;
  const body: string[] = [];
  const requires: string[] = [];
  const allMods: StatModifier[] = [];

  for (const [system, entries, active] of [
    ['FoldingBipod', gw.foldingBipod, 'deployed'],
    ['FoldingStock', gw.foldingStock, 'folded'],
  ] as const) {
    if (!Object.keys(entries).length) continue;
    requires.push(system);
    const mods = Object.values(entries).flatMap((e) => e.modifiers[active]);
    allMods.push(...mods);
    if (needsStatsFactory(mods)) requires.push('StatsFactory');

    const table: Record<string, LuaValue> = {};
    for (const [weapon, e] of sorted(entries)) table[weapon] = foldingTable(e, active);
    body.push(call(`${system}.RegisterMultipleWeapons`, [table]));

    const restore = restoreStatsFor(mods);
    if (restore.length) body.push(call(`${system}.RegisterRestoreStats`, [restore]));
    body.push('');
  }

  const restingBipods = bipodRestParts(p);
  if (restingBipods.length) {
    requires.push('BipodSystem');
    body.push(call('BipodSystem.RegisterMultipleBipods', [restingBipods]));
    body.push('');
  }

  const bay = gw.bayonets;
  if (Object.keys(bay.mountable).length || bay.knives.length || Object.keys(bay.integrated).length || bay.exclusives.length) {
    requires.push('Bayonet');
    for (const [bayonetType, weapons] of sorted(bay.mountable)) {
      body.push(call('Bayonet.RegisterMountableWeapon', [bayonetType, [...weapons].sort()]));
    }
    for (const k of [...bay.knives].sort((a, b) => a.knifeType.localeCompare(b.knifeType))) {
      body.push(call('Bayonet.RegisterBayonetKnife', [k.knifeType, k.bayonetType, k.spearType]));
    }
    for (const [weapon, e] of sorted(bay.integrated)) {
      body.push(call('Bayonet.RegisterIntegratedBayonet', [weapon, e as unknown as LuaValue]));
    }
    for (const [a, b] of [...bay.exclusives].sort(pairCmp)) {
      body.push(call('Bayonet.SetExclusives', [a, b]));
    }
    body.push('');
  }

  return luaFile({
    header: 'Parts that move on their own: folding stocks and bipods, and bayonets.',
    requires,
    fnName: 'registerMovingParts',
    body,
  });
}
