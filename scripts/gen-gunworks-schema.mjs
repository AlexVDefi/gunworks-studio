import fs from 'node:fs';
import path from 'node:path';

const GW_ROOT = process.argv[2] || 'D:/Games/Steam/steamapps/workshop/content/108600/3722064198/mods/Gunworks_gang_framework';
const LUA = path.join(GW_ROOT, '42.13/media/lua/shared/WeaponSystems');
const OUT = 'core/gunworks/schema.json';

const read = (rel) => fs.readFileSync(path.join(LUA, rel), 'utf8');
const fail = (msg) => { console.error(`gen-gunworks-schema: ${msg}`); process.exit(1); };

function statRegistry() {
  const src = read('Utils/StatsFactory.lua');
  const start = src.indexOf('StatsFactory.Registry = {');
  if (start < 0) fail('could not find StatsFactory.Registry');
  const end = src.indexOf('\n}', start);
  const body = src.slice(start, end);
  const out = {};
  const re = /^\s*(\w+)\s*=\s*\{\s*get\s*=\s*"([^"]+)"\s*,\s*set\s*=\s*"([^"]+)"\s*\}/gm;
  let m;
  while ((m = re.exec(body))) out[m[1]] = { get: m[2], set: m[3] };
  const n = Object.keys(out).length;
  if (n < 50) fail(`StatsFactory.Registry parsed only ${n} entries, expected ~70`);
  return out;
}

function nonMagArchetypes() {
  const src = read('Utils/ReloadAnim.lua');
  const start = src.indexOf('ReloadAnim.NON_MAG_ARCHETYPES = {');
  if (start < 0) fail('could not find ReloadAnim.NON_MAG_ARCHETYPES');
  const body = src.slice(start, src.indexOf('\n}', start));
  const out = [...body.matchAll(/^\s*(\w+)\s*=\s*true/gm)].map((m) => m[1]);
  if (!out.length) fail('NON_MAG_ARCHETYPES parsed empty');
  return out;
}

function animVars() {
  const reload = read('Utils/ReloadAnim.lua');
  const grip = read('Utils/GripAnim.lua');
  const pick = (src, key) => {
    const m = new RegExp(`${key}\\s*=\\s*"([^"]+)"`).exec(src);
    return m ? m[1] : null;
  };
  return {
    reloadVariable: pick(reload, 'ReloadAnim.ANIM_VARIABLE') || 'GunworksReloadAnim',
    gripVariable: pick(grip, 'GripAnim.ANIM_VARIABLE') || 'GunworksGripAnim',
    magAttachLocation: pick(reload, 'ReloadAnim.RELOAD_ATTACH_LOCATION') || 'GunworksReloadMag',
    handAttachLocation: pick(reload, 'ReloadAnim.RELOAD_HAND_ATTACH_LOCATION') || 'GunworksReloadHand',
  };
}

const STAGE_SPEC = {
  load:      { stateVar: 'isLoading',      finish: 'loadFinished',    suffix: 'Load',      sound: 'load',   startSound: 'insertAmmoStart', blendTime: 0.20 },
  loadShort: { stateVar: 'isLoadingShort', finish: 'loadFinished',    suffix: 'LoadShort', sound: 'load',   startSound: 'insertAmmoStart', blendTime: 0.50 },
  rack:      { stateVar: 'isRacking',      finish: 'rackingFinished', suffix: 'Rack',      sound: 'rack',   startSound: 'rack',            blendTime: 0.60 },
  unload:    { stateVar: 'isUnloading',    finish: 'unloadFinished',  suffix: 'Unload',    sound: 'unload', startSound: 'ejectAmmoStart',  blendTime: 0.20 },
  rackAim:   { stateVar: 'isRacking',      finish: 'rackingFinished', suffix: 'RackAim',   sound: 'rack',   startSound: 'rack',            blendTime: 0.60,
    conditions: [{ name: 'RackAiming', type: 'BOOL', value: 'true' }], priority: 11 },
  rackOpen:    { stateVar: 'isRacking', finish: 'rackingFinished', suffix: 'RackOpen',    sound: 'rack', startSound: 'rack',            blendTime: 0.20,
    conditions: [{ name: 'GunworksRackPhase', type: 'STRING', value: 'open' }], priority: 12 },
  rackClose:   { stateVar: 'isRacking', finish: 'rackingFinished', suffix: 'RackClose',   sound: 'rack', startSound: 'rack',            blendTime: 0.20,
    conditions: [{ name: 'GunworksRackPhase', type: 'STRING', value: 'close' }], priority: 12 },
  loadChamber: { stateVar: 'isLoading', finish: 'loadFinished',    suffix: 'LoadChamber', sound: 'load', startSound: 'insertAmmoStart', blendTime: 0.20,
    conditions: [{ name: 'GunworksReloadStep', type: 'STRING', value: 'loadChamber' }], priority: 11 },
  clip:        { stateVar: 'isLoading', finish: 'loadFinished',    suffix: 'Clip',        sound: 'load', startSound: 'insertAmmoStart', blendTime: 0.20,
    conditions: [{ name: 'GunworksReloadStep', type: 'STRING', value: 'insertClip' }], priority: 11 },
};
const STAGE_ORDER = ['unload', 'load', 'loadShort', 'loadChamber', 'clip', 'rack', 'rackAim', 'rackOpen', 'rackClose'];

const ARCHETYPE_BASES = {
  magazine:        { stages: ['load', 'loadShort', 'rack', 'rackAim', 'unload'], load: 'Bob_Reload_Rifle_Load', rack: 'Bob_Reload_Rifle_Rack', rackAim: 'Bob_AttackRifle_AimBoltRack' },
  magazinehandgun: { stages: ['load', 'loadShort', 'rack', 'unload'], load: 'Bob_Reload_Handgun_Load',    rack: 'Bob_Reload_Handgun_Rack' },
  shotgun:         { stages: ['load', 'rack', 'rackAim', 'unload'],   load: 'Bob_Reload_Shotgun_Load',    rack: 'Bob_Reload_Shotgun_Rack', rackAim: 'Bob_AttackShotgun_AimRack' },
  revolver:        { stages: ['load', 'rack', 'unload'],              load: 'Bob_Reload_Revolver_Load',   rack: 'Bob_Reload_Revolver_Rack' },
  boltactionnomag: { stages: ['load', 'rack', 'rackAim', 'unload'],   load: 'Bob_Reload_Shotgun_Load',    rack: 'Bob_Reload_Bolt_Rack', rackAim: 'Bob_AttackRifle_AimBoltRack' },
  doublebarrel:    { stages: ['load', 'rack', 'unload'],              load: 'Bob_Reload_DBShotgun_Load',  rack: 'Bob_Reload_DBShotgun_Rack' },
  lever:           { stages: ['load', 'rack', 'rackAim', 'unload'],   load: 'Bob_Reload_Lever_Load',      rack: 'Bob_Reload_Lever_Rack', rackAim: 'Bob_Reload_Lever_AimRack' },
};

function ammoLibrary() {
  const media = path.join(GW_ROOT, '42.13/media');
  const dir = path.join(media, 'scripts/AmmunitionLibrary');
  if (!fs.existsSync(dir)) return [];
  let names = {};
  try { names = JSON.parse(fs.readFileSync(path.join(media, 'lua/shared/Translate/EN/ItemName.json'), 'utf8')); } catch {  }
  const out = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.txt')).sort()) {
    const src = fs.readFileSync(path.join(dir, file), 'utf8');
    const mod = /module\s+(\w+)/.exec(src)?.[1] ?? 'SWMG';
    for (const m of src.matchAll(/item\s+(\w+)\s*\{([^}]*)\}/g)) {
      const id = /AmmoType\s*=\s*([\w:]+)/.exec(m[2])?.[1];
      if (!id) continue;
      const item = `${mod}.${m[1]}`;
      const wsm = /WorldStaticModel\s*=\s*([\w.]+)/.exec(m[2])?.[1] ?? 'RifleAmmo';
      const label = (names[item] ?? m[1].replace(/_/g, ' ')).replace(/\s+(Round|Shell|Bullet)$/, '');
      out.push({ id: id.toLowerCase(), label, item, worldModel: wsm.includes('.') ? wsm : `Base.${wsm}` });
    }
  }
  if (!out.length) fail('AmmunitionLibrary parsed empty');
  return out;
}

const GW_EVENTS = {
  gwSetProp:     { slot: 'offhand', valueKind: 'itemFullType', clears: true,  doc: 'Put an item in the off hand (Bip01_Prop2). Empty value clears it.' },
  gwSetHandProp: { slot: 'righthand', valueKind: 'itemFullType', clears: true, doc: 'Put an item in the right hand. Independent of the off hand.' },
  gwPartToHand:  { slot: 'offhand', valueKind: 'partFullType', clears: false, doc: 'Detach a part from the gun and put it in the off hand, in one step.' },
  gwPartToGun:   { slot: 'offhand', valueKind: 'partFullType', clears: false, doc: 'Clear the off hand and re-attach that part to the gun, in one step.' },
  gwSetPart:     { slot: 'gun', valueKind: 'partTypeAssignment', clears: true, doc: 'Swap the part at a gun attachment location. Value is "PartType=fullType"; an empty fullType detaches.' },
};

const NODE_INVARIANTS = {
  conditionPriority: 10,
  speedScale: 'ReloadSpeed',
  looped: false,
  earlyTransitionOut: true,
  deferredBoneAxis: 'Y',
  completionEventTime: 'End',
  forbidXExtends: true,
  magazineUnloadReverse: true,
};

const schema = {
  $comment: 'GENERATED by scripts/gen-gunworks-schema.mjs. Do not hand-edit; re-run it instead.',
  generatedFrom: { modId: 'SWMG', buildFolder: '42.13', root: GW_ROOT },
  stats: statRegistry(),
  archetypes: {
    all: Object.keys(ARCHETYPE_BASES),
    nonMag: nonMagArchetypes(),
    bases: ARCHETYPE_BASES,
  },
  stages: { spec: STAGE_SPEC, emitOrder: STAGE_ORDER },
  animVars: animVars(),
  events: GW_EVENTS,
  nodeInvariants: NODE_INVARIANTS,
  ammoLibrary: ammoLibrary(),
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(schema, null, 2) + '\n');
console.log(`wrote ${OUT}`);
console.log(`  stats       ${Object.keys(schema.stats).length}`);
console.log(`  ammo        ${schema.ammoLibrary.length} in the shared library`);
console.log(`  archetypes  ${schema.archetypes.all.length} (${schema.archetypes.nonMag.length} non-mag)`);
console.log(`  events      ${Object.keys(schema.events).length}`);
console.log(`  anim vars   ${schema.animVars.reloadVariable}, ${schema.animVars.gripVariable}`);
