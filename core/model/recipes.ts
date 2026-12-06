import type { ReloadArchetype, ScriptValue, WeaponSoundKey } from './project';
import type { StatName } from '../gunworks/stat-registry';

export interface GunTypeRecipe {
  id: string;
  label: string;
  blurb: string;
  archetype: ReloadArchetype;
  weaponReloadType: string;
  twoHanded: boolean;
  magazineCapacity: number | null;
  fireModes: string[];
  rof: { rpm: number; burstCount?: number; enableSpread: boolean; sustainedSpread?: number; maxSpread?: number };
  mountPoints: string[];
  stats: Partial<Record<StatName, ScriptValue>>;
  reference: string;
  round: string;
}

const COMMON: Partial<Record<StatName, ScriptValue>> = {
  ConditionMax: 10,
  ConditionLowerChanceOneIn: 60,
  JamGunChance: 2,
  ProjectileCount: 1,
  MaxHitCount: 1,
  PiercingBullets: false,
  CriticalChance: 20,
  CritDmgMultiplier: 3,
  KnockdownMod: 2,
  SplatNumber: 3,
  SoundRadius: 150,
  SoundVolume: 100,
  HitChance: 50,
  PushBackMod: 0.3,
};

export const GUN_TYPE_RECIPES: GunTypeRecipe[] = [
  {
    id: 'pistol',
    label: 'Pistol',
    blurb: 'One handed, magazine fed, quick to bring up.',
    archetype: 'magazinehandgun',
    weaponReloadType: 'handgun',
    twoHanded: false,
    magazineCapacity: 15,
    fireModes: ['Single'],
    rof: { rpm: 450, enableSpread: false },
    mountPoints: ['magazine', 'muzzle', 'world'],
    stats: {
      ...COMMON,
      MinDamage: 0.6, MaxDamage: 1.2,
      MinRange: 0.61, MaxRange: 12, MinSightRange: 0, MaxSightRange: 7,
      AimingTime: 20, RecoilDelay: 15, MinAngle: 0.93,
      MaxAmmo: 15, ReloadTime: 15, SwingTime: 0.5,
    },
    reference: 'Base.Pistol',
    round: 'base:bullets_9mm',
  },
  {
    id: 'revolver',
    label: 'Revolver',
    blurb: 'One handed, loaded round by round or with a speedloader.',
    archetype: 'revolver',
    weaponReloadType: 'revolver',
    twoHanded: false,
    magazineCapacity: null,
    fireModes: ['Single'],
    rof: { rpm: 300, enableSpread: false },
    mountPoints: ['muzzle', 'world'],
    stats: {
      ...COMMON,
      MinDamage: 0.8, MaxDamage: 1.5,
      MinRange: 0.61, MaxRange: 15, MinSightRange: 0, MaxSightRange: 8,
      AimingTime: 25, RecoilDelay: 22, MinAngle: 0.94,
      MaxAmmo: 6, ReloadTime: 25, SwingTime: 0.6,
      ConditionLowerChanceOneIn: 80, JamGunChance: 0.5,
    },
    reference: 'Base.Revolver',
    round: 'base:bullets_357',
  },
  {
    id: 'smg',
    label: 'Submachine gun',
    blurb: 'Two handed, high rate of fire, spreads under sustained fire.',
    archetype: 'magazine',
    weaponReloadType: 'boltaction',
    twoHanded: true,
    magazineCapacity: 30,
    fireModes: ['Auto', 'Single'],
    rof: { rpm: 900, enableSpread: true, sustainedSpread: 0.12, maxSpread: 2.5 },
    mountPoints: ['magazine', 'muzzle', 'rail_up', 'foregrip', 'world'],
    stats: {
      ...COMMON,
      MinDamage: 0.6, MaxDamage: 1.1,
      MinRange: 0.61, MaxRange: 18, MinSightRange: 0, MaxSightRange: 10,
      AimingTime: 25, RecoilDelay: 8, MinAngle: 0.92,
      MaxAmmo: 30, ReloadTime: 20, SwingTime: 0.4,
    },
    reference: 'Base.VarmintRifle',
    round: 'base:bullets_9mm',
  },
  {
    id: 'assault-rifle',
    label: 'Assault rifle',
    blurb: 'Two handed, magazine fed, select fire.',
    archetype: 'magazine',
    weaponReloadType: 'boltaction',
    twoHanded: true,
    magazineCapacity: 30,
    fireModes: ['Auto', 'Single'],
    rof: { rpm: 750, burstCount: 3, enableSpread: true, sustainedSpread: 0.1, maxSpread: 2 },
    mountPoints: ['magazine', 'muzzle', 'rail_up', 'foregrip', 'world'],
    stats: {
      ...COMMON,
      MinDamage: 1.0, MaxDamage: 1.8,
      MinRange: 0.61, MaxRange: 25, MinSightRange: 0, MaxSightRange: 16,
      AimingTime: 40, RecoilDelay: 15, MinAngle: 0.965,
      MaxAmmo: 30, ReloadTime: 25, SwingTime: 0.4,
      CritDmgMultiplier: 4,
    },
    reference: 'Base.AssaultRifle',
    round: 'base:bullets_556',
  },
  {
    id: 'battle-rifle',
    label: 'Battle rifle',
    blurb: 'Two handed, magazine fed, heavier round and more kick.',
    archetype: 'magazine',
    weaponReloadType: 'boltaction',
    twoHanded: true,
    magazineCapacity: 20,
    fireModes: ['Single', 'Auto'],
    rof: { rpm: 600, enableSpread: true, sustainedSpread: 0.16, maxSpread: 3 },
    mountPoints: ['magazine', 'muzzle', 'rail_up', 'foregrip', 'world'],
    stats: {
      ...COMMON,
      MinDamage: 1.4, MaxDamage: 2.4,
      MinRange: 0.61, MaxRange: 35, MinSightRange: 0, MaxSightRange: 20,
      AimingTime: 50, RecoilDelay: 30, MinAngle: 0.97,
      MaxAmmo: 20, ReloadTime: 28, SwingTime: 0.55,
      CritDmgMultiplier: 4,
    },
    reference: 'Base.AssaultRifle2',
    round: 'base:bullets_308',
  },
  {
    id: 'bolt-action',
    label: 'Bolt action rifle',
    blurb: 'Two handed, loaded round by round, worked between every shot.',
    archetype: 'boltactionnomag',
    weaponReloadType: 'boltactionnomag',
    twoHanded: true,
    magazineCapacity: null,
    fireModes: ['Single'],
    rof: { rpm: 60, enableSpread: false },
    mountPoints: ['muzzle', 'rail_up', 'world'],
    stats: {
      ...COMMON,
      MinDamage: 1.8, MaxDamage: 3.0,
      MinRange: 0.61, MaxRange: 45, MinSightRange: 0, MaxSightRange: 30,
      AimingTime: 60, RecoilDelay: 40, MinAngle: 0.98,
      MaxAmmo: 5, ReloadTime: 30, SwingTime: 1.0,
      CritDmgMultiplier: 5, RackAfterShot: true,
      ConditionLowerChanceOneIn: 100,
    },
    reference: 'Base.HuntingRifle',
    round: 'base:bullets_308',
  },
  {
    id: 'lever-action',
    label: 'Lever action rifle',
    blurb: 'Two handed, tube fed, levered between shots.',
    archetype: 'lever',
    weaponReloadType: 'leveraction',
    twoHanded: true,
    magazineCapacity: null,
    fireModes: ['Single'],
    rof: { rpm: 90, enableSpread: false },
    mountPoints: ['muzzle', 'world'],
    stats: {
      ...COMMON,
      MinDamage: 1.5, MaxDamage: 2.6,
      MinRange: 0.61, MaxRange: 30, MinSightRange: 0, MaxSightRange: 22,
      AimingTime: 45, RecoilDelay: 30, MinAngle: 0.975,
      MaxAmmo: 8, ReloadTime: 28, SwingTime: 0.8,
      CritDmgMultiplier: 4, RackAfterShot: true,
    },
    reference: 'Base.VarmintRifle',
    round: 'base:bullets_3030',
  },
  {
    id: 'pump-shotgun',
    label: 'Pump shotgun',
    blurb: 'Two handed, shells loaded one at a time, pumped between shots.',
    archetype: 'shotgun',
    weaponReloadType: 'shotgun',
    twoHanded: true,
    magazineCapacity: null,
    fireModes: ['Single'],
    rof: { rpm: 80, enableSpread: false },
    mountPoints: ['muzzle', 'world'],
    stats: {
      ...COMMON,
      MinDamage: 1.5, MaxDamage: 2.6,
      MinRange: 0.61, MaxRange: 10, MinSightRange: 0, MaxSightRange: 7,
      AimingTime: 20, RecoilDelay: 40, MinAngle: 0.85,
      MaxAmmo: 6, ReloadTime: 25, SwingTime: 0.9,
      ProjectileCount: 5, MaxHitCount: 5, RackAfterShot: true,
      KnockdownMod: 3, SplatNumber: 5, SoundRadius: 200,
      HitChance: 65, PushBackMod: 0.8,
    },
    reference: 'Base.Shotgun',
    round: 'base:shotgun_shells',
  },
  {
    id: 'break-action',
    label: 'Break action shotgun',
    blurb: 'Two handed, breaks open to load both barrels at once.',
    archetype: 'doublebarrel',
    weaponReloadType: 'doublebarrelshotgun',
    twoHanded: true,
    magazineCapacity: null,
    fireModes: ['Single'],
    rof: { rpm: 120, enableSpread: false },
    mountPoints: ['muzzle', 'world'],
    stats: {
      ...COMMON,
      MinDamage: 1.6, MaxDamage: 2.8,
      MinRange: 0.61, MaxRange: 9, MinSightRange: 0, MaxSightRange: 6,
      AimingTime: 18, RecoilDelay: 45, MinAngle: 0.83,
      MaxAmmo: 2, ReloadTime: 22, SwingTime: 1.0,
      ProjectileCount: 5, MaxHitCount: 5,
      KnockdownMod: 3, SplatNumber: 5, SoundRadius: 200,
      HitChance: 65, PushBackMod: 0.8,
    },
    reference: 'Base.DoubleBarrelShotgun',
    round: 'base:shotgun_shells',
  },
  {
    id: 'machine-gun',
    label: 'Machine gun',
    blurb: 'Two handed, belt or drum fed, heavy and loud.',
    archetype: 'magazine',
    weaponReloadType: 'boltaction',
    twoHanded: true,
    magazineCapacity: 100,
    fireModes: ['Auto'],
    rof: { rpm: 650, enableSpread: true, sustainedSpread: 0.2, maxSpread: 4 },
    mountPoints: ['magazine', 'muzzle', 'rail_up', 'bipod', 'world'],
    stats: {
      ...COMMON,
      MinDamage: 1.2, MaxDamage: 2.0,
      MinRange: 0.61, MaxRange: 30, MinSightRange: 0, MaxSightRange: 18,
      AimingTime: 70, RecoilDelay: 12, MinAngle: 0.95,
      MaxAmmo: 100, ReloadTime: 45, SwingTime: 0.5,
      SoundRadius: 220,
    },
    reference: 'Base.AssaultRifle',
    round: 'base:bullets_556',
  },
];

export const recipeById = (id: string): GunTypeRecipe | undefined =>
  GUN_TYPE_RECIPES.find((r) => r.id === id);

interface VanillaFeel {
  sound: string; hold: 'Handgun' | 'Rifle'; flash: string; rack: boolean;
  stop: number; gain: number; door: number; hit: number; push: number; idle?: string;
  rifled: boolean; minAngleMod?: number; critMod: number;
}

const FEEL: Record<string, VanillaFeel> = {
  'Base.Pistol': { sound: 'M9', hold: 'Handgun', flash: 'muzzle_flash_handgun', rack: true, stop: 5, gain: 1.5, door: 5, hit: 50, push: 0.3, rifled: true, minAngleMod: 0.05, critMod: 6 },
  'Base.Revolver': { sound: 'M625', hold: 'Handgun', flash: 'muzzle_flash_revolver', rack: false, stop: 9, gain: 1.5, door: 5, hit: 50, push: 0.3, rifled: true, minAngleMod: 0.05, critMod: 6 },
  'Base.VarmintRifle': { sound: 'MSR700', hold: 'Rifle', flash: 'muzzle_flash_varmint_rifle', rack: true, stop: 15, gain: 2, door: 5, hit: 50, push: 0.3, idle: 'Idle_Weapon2', rifled: true, minAngleMod: 0.01, critMod: 6 },
  'Base.AssaultRifle': { sound: 'M16', hold: 'Rifle', flash: 'muzzle_flash_assault_rifle', rack: true, stop: 2, gain: 2, door: 5, hit: 50, push: 0.3, idle: 'Idle_Weapon2', rifled: true, minAngleMod: 0.01, critMod: 6 },
  'Base.AssaultRifle2': { sound: 'M14', hold: 'Rifle', flash: 'muzzle_flash_assault_rifle02', rack: true, stop: 2, gain: 2, door: 5, hit: 50, push: 0.3, idle: 'Idle_Weapon2', rifled: true, minAngleMod: 0.01, critMod: 6 },
  'Base.HuntingRifle': { sound: 'MSR788', hold: 'Rifle', flash: 'muzzle_flash_hunting_rifle', rack: true, stop: 20, gain: 2, door: 5, hit: 50, push: 0.3, idle: 'Idle_Weapon2', rifled: true, minAngleMod: 0.01, critMod: 6 },
  'Base.Shotgun': { sound: 'JS2000Shotgun', hold: 'Rifle', flash: 'muzzle_flash_shotgun', rack: true, stop: 20, gain: 2, door: 30, hit: 65, push: 0.8, rifled: false, critMod: 10 },
  'Base.DoubleBarrelShotgun': { sound: 'DoubleBarrelShotgun', hold: 'Rifle', flash: 'muzzle_flash_shotgun_double_barrel', rack: false, stop: 40, gain: 2, door: 30, hit: 65, push: 0.8, rifled: false, critMod: 6 },
};

function handlingOf(f: VanillaFeel): Record<string, ScriptValue[]> {
  const raw: Record<string, ScriptValue[]> = {
    UseEndurance: [false],
    ImpactSound: ['null'],
    KnockBackOnNoDeath: [true],
    SplatBloodOnNoDeath: [true],
    MultipleHitConditionAffected: [false],
    StopPower: [f.stop],
    SoundGain: [f.gain],
    DoorDamage: [f.door],
    AimingPerkCritModifier: [f.critMod],
    AimingPerkHitChanceModifier: [4],
  };
  if (f.idle) raw.IdleAnim = [f.idle];
  if (f.rifled) {
    raw.AimingPerkMinAngleModifier = [f.minAngleMod ?? 0.01];
    raw.AimingPerkRangeModifier = [0];
    raw.ToHitModifier = [1.5];
    raw.SplatSize = [3];
    raw.NPCSoundBoost = [1.5];
    raw.MinimumSwingtime = [0.5];
    raw.SwingAmountBeforeImpact = [0];
  }
  return raw;
}

export function missingHandling(gun: { raw: Record<string, ScriptValue[]>; stats: Record<string, ScriptValue | undefined>; weaponReloadType?: string }): {
  stats: Record<string, ScriptValue>; raw: Record<string, ScriptValue[]>; like: string;
} {
  const have = new Set([...Object.keys(gun.raw), ...Object.keys(gun.stats)].map((k) => k.toLowerCase()));
  const equip = String(gun.raw.EquipSound?.[0] ?? '');
  const byReload = GUN_TYPE_RECIPES.find((r) => r.weaponReloadType === gun.weaponReloadType)?.reference;
  const like = Object.keys(FEEL).find((k) => equip === `${FEEL[k].sound}Equip`) ?? byReload ?? 'Base.AssaultRifle';
  const f = FEEL[like] ?? FEEL['Base.AssaultRifle'];
  const raw = Object.fromEntries(Object.entries(handlingOf(f)).filter(([k]) => !have.has(k.toLowerCase())));
  const stats: Record<string, ScriptValue> = {};
  if (!have.has('hitchance')) stats.HitChance = f.hit;
  if (!have.has('pushbackmod')) stats.PushBackMod = f.push;
  return { stats, raw, like };
}

export function vanillaFeel(r: GunTypeRecipe): { sounds: Partial<Record<WeaponSoundKey, string>>; raw: Record<string, ScriptValue[]> } {
  const f = FEEL[r.reference] ?? FEEL['Base.AssaultRifle'];
  const s = f.sound;
  const raw: Record<string, ScriptValue[]> = {
    ...handlingOf(f),
    SubCategory: ['Firearm'],
    SwingAnim: [f.hold],
    RunAnim: ['Run_Weapon2'],
    AttachmentType: [f.hold === 'Handgun' ? 'Holster' : 'Rifle'],
    MuzzleFlashModelKey: [f.flash],
    HitSound: ['BulletImpact'],
  };
  for (const k of ['Equip', 'UnEquip', 'BringToBear', 'AimRelease', 'Drop', 'EjectAmmo', 'EjectAmmoStart',
    'EjectAmmoStop', 'InsertAmmo', 'InsertAmmoStart', 'InsertAmmoStop']) {
    raw[`${k === 'UnEquip' ? 'Unequip' : k}Sound`] = [`${s}${k}`];
  }
  return {
    sounds: { swing: `${s}Shoot`, click: `${s}Jam`, break: `${s}Break`, shellFall: `${s}CartridgeFall`, ...(f.rack ? { rack: `${s}Rack` } : {}) },
    raw,
  };
}

export function recipeSnapshot(r: GunTypeRecipe): Record<string, unknown> {
  const out: Record<string, unknown> = {
    archetype: r.archetype,
    weaponReloadType: r.weaponReloadType,
    twoHanded: r.twoHanded,
    magazineCapacity: r.magazineCapacity,
    fireModes: [...r.fireModes],
    'rof.rpm': r.rof.rpm,
    'rof.enableSpread': r.rof.enableSpread,
    mountPoints: [...r.mountPoints],
  };
  if (r.rof.burstCount !== undefined) out['rof.burstCount'] = r.rof.burstCount;
  if (r.rof.sustainedSpread !== undefined) out['rof.sustainedSpread'] = r.rof.sustainedSpread;
  if (r.rof.maxSpread !== undefined) out['rof.maxSpread'] = r.rof.maxSpread;
  for (const [k, v] of Object.entries(r.stats)) out[`stats.${k}`] = v;
  return out;
}
