import type {
  AttachmentTransform, ItemDef, ModelScriptDef, PackMeta, ScriptValue, Vec3, WeaponItemDef,
  WeaponPackProject,
} from '../model/project';
import { isWeapon } from '../model/project';

const INDENT = '    ';

const fmtNum = (n: number): string => {
  if (Number.isInteger(n)) return String(n);
  return n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '.0');
};

const fmtValue = (v: ScriptValue): string => {
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return fmtNum(v);
  return v;
};

const fmtVec3 = (v: Vec3): string => v.map(fmtNum).join(' ');

export function emitModInfo(meta: PackMeta, poster?: string, icon?: string): string {
  const lines: string[] = [
    `name=${meta.name}`,
    `id=${meta.modId}`,
  ];
  if (meta.description) lines.push(`description=${meta.description.replace(/\r?\n/g, ' ')}`);
  if (meta.author) lines.push(`author=${meta.author}`);
  if (poster) lines.push(`poster=${poster}`);
  if (icon) lines.push(`icon=${icon}`);
  lines.push(`modversion=${meta.packVersion}`);
  if (meta.versionMin) lines.push(`versionMin=${meta.versionMin}`);
  if (meta.require.length) lines.push(`require=${meta.require.join(',')}`);
  if (meta.loadModAfter.length) lines.push(`loadModAfter=${meta.loadModAfter.join(',')}`);
  if (meta.loadModBefore.length) lines.push(`loadModBefore=${meta.loadModBefore.join(',')}`);
  if (meta.incompatible.length) lines.push(`incompatible=${meta.incompatible.join(',')}`);
  for (const [k, v] of meta.extraInfo ?? []) lines.push(`${k}=${v}`);
  return lines.join('\n') + '\n';
}

export const WEAPON_ORDER = [
  'DisplayName', 'DisplayCategory', 'ItemType', 'SubCategory', 'Icon', 'Weight',
  'MinDamage', 'MaxDamage', 'CriticalChance', 'CritDmgMultiplier', 'MaxHitCount', 'ProjectileCount',
  'HitChance', 'MinAngle', 'MinRange', 'MaxRange', 'MinSightRange', 'MaxSightRange',
  'AimingTime', 'RecoilDelay', 'SwingTime', 'ReloadTime',
  'ConditionMax', 'ConditionLowerChanceOneIn', 'JamGunChance',
  'KnockdownMod', 'PushBackMod', 'SplatNumber', 'SoundRadius', 'SoundVolume',
  'PiercingBullets', 'RackAfterShot',
];

const SCRIPT_KEY: Record<string, string> = { RackAfterShot: 'RackAfterShoot' };

export function emitItemBlock(item: ItemDef): string[] {
  const lines: string[] = [`${INDENT}item ${item.name}`, `${INDENT}{`];
  const p = (k: string, v: ScriptValue | undefined) => {
    if (v === undefined || v === null || v === '') return;
    lines.push(`${INDENT}${INDENT}${k} = ${fmtValue(v)},`);
  };

  if (!item.omitDisplayName) p('DisplayName', item.displayName);
  p('DisplayCategory', declared(item, 'DisplayCategory') ?? displayCategory(item));
  p('ItemType', declared(item, 'ItemType') ?? itemTypeOf(item));
  if (item.icon) p('Icon', item.icon);
  p('Weight', item.weight);
  if (item.tags.length) p('Tags', item.tags.join(';'));

  if (isWeapon(item)) {
    const w = item as WeaponItemDef;
    p('Ranged', true);
    p('IsAimedFirearm', true);
    p('TwoHandWeapon', twoHanded(w));
    if (twoHanded(w)) p('RequiresEquippedBothHands', true);
    p('WeaponSprite', w.modelId.includes('.') ? w.modelId : `${w.module}.${w.modelId}`);
    p('AmmoType', w.ammoType);
    p('MagazineType', w.magazineType);
    p('MaxAmmo', w.maxAmmo);
    p('ClipSize', w.clipSize);
    p('WeaponReloadType', w.weaponReloadType);
    p('FireMode', w.fireMode);
    if (w.fireModePossibilities?.length) p('FireModePossibilities', w.fireModePossibilities.join('/'));
    for (const key of WEAPON_ORDER) {
      const v = w.stats[key as keyof typeof w.stats];
      const written = SCRIPT_KEY[key] ?? key;
      if (v !== undefined && !lines.some((l) => l.includes(` ${written} = `))) p(written, v);
    }
    for (const [k, v] of Object.entries(w.sounds)) p(`${cap(k)}Sound`, v);
    for (const slot of w.attachments) {
      for (const part of [...slot.parts].sort((a, b) => a.itemFullType.localeCompare(b.itemFullType))) {
        const modelRef = part.modelId.includes('.') ? part.modelId : `${w.module}.${part.modelId}`;
        lines.push(`${INDENT}${INDENT}ModelWeaponPart = ${part.itemFullType} ${modelRef} ${slot.attachmentNameSelf} ${slot.attachmentNameParent},`);
      }
    }
  } else {
    p('StaticModel', item.staticModel);
    p('WorldStaticModel', item.worldStaticModel);
    p('PartType', item.partType);
    if (item.mountOn?.length) p('MountOn', item.mountOn.join(';'));
    if (item.kind === 'magazine' && item.partType) {
      if (!item.raw.CanAttach) p('CanAttach', MAGAZINE_GUARD);
      if (!item.raw.CanDetach) p('CanDetach', MAGAZINE_GUARD);
    }
  }

  for (const [k, vs] of Object.entries(item.raw)) {
    if (DERIVED_OVERRIDES.has(k)) continue;
    if (k === 'TwoHandWeapon' && isWeapon(item)) continue;
    for (const v of vs) p(k, v);
  }
  lines.push(`${INDENT}}`);
  return lines;
}

const DERIVED_OVERRIDES = new Set(['ItemType', 'DisplayCategory']);

const declared = (item: ItemDef, key: string): string | undefined => {
  const v = item.raw[key]?.[0];
  return typeof v === 'string' && v ? v : undefined;
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const twoHanded = (w: WeaponItemDef): boolean => (w.raw.TwoHandWeapon?.[0] as boolean | undefined) ?? w.weight >= 2.5;

function itemTypeOf(item: ItemDef): string {
  switch (item.kind) {
    case 'weapon': return 'base:weapon';
    case 'weaponPart': return 'base:weaponpart';
    case 'magazine': return item.partType ? 'base:weaponpart' : 'base:normal';
    default: return 'base:normal';
  }
}

const MAGAZINE_GUARD = 'Gunworks_AttachAndDetach.IsMagazine';

function displayCategory(item: ItemDef): string {
  switch (item.kind) {
    case 'weapon': return 'Weapon';
    case 'weaponPart': return 'WeaponPart';
    case 'magazine': return 'Ammo';
    case 'ammo': return 'Ammo';
    default: return 'Item';
  }
}

export function emitItemScript(module: string, items: ItemDef[]): string {
  const sorted = [...items].sort((a, b) => a.name.localeCompare(b.name));
  const lines = [`module ${module}`, '{'];
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0) lines.push('');
    lines.push(...emitItemBlock(sorted[i]));
  }
  lines.push('}');
  return lines.join('\n') + '\n';
}

function emitAttachment(name: string, t: AttachmentTransform): string[] {
  const lines = [`${INDENT}${INDENT}attachment ${name}`, `${INDENT}${INDENT}{`];
  lines.push(`${INDENT}${INDENT}${INDENT}offset = ${fmtVec3(t.offset)},`);
  lines.push(`${INDENT}${INDENT}${INDENT}rotate = ${fmtVec3(t.rotate)},`);
  if (t.scale !== undefined && t.scale !== 1) lines.push(`${INDENT}${INDENT}${INDENT}scale = ${fmtNum(t.scale)},`);
  lines.push(`${INDENT}${INDENT}}`);
  return lines;
}

export function emitModelBlock(m: ModelScriptDef, meshPath: string, texturePath?: string): string[] {
  const lines = [`${INDENT}model ${m.id}`, `${INDENT}{`];
  lines.push(`${INDENT}${INDENT}mesh = ${m.subMesh ? `${meshPath}|${m.subMesh}` : meshPath},`);
  if (texturePath) lines.push(`${INDENT}${INDENT}texture = ${texturePath},`);
  if (m.scale !== 1) lines.push(`${INDENT}${INDENT}scale = ${fmtNum(m.scale)},`);
  if (m.isStatic) lines.push(`${INDENT}${INDENT}static = true,`);
  for (const name of Object.keys(m.attachments).sort()) {
    lines.push(...emitAttachment(name, m.attachments[name]));
  }
  lines.push(`${INDENT}}`);
  return lines;
}

export interface ModelPaths { mesh: string; texture?: string }

export function emitModelScript(
  module: string,
  models: ModelScriptDef[],
  paths: (m: ModelScriptDef) => ModelPaths,
): string {
  const sorted = [...models].sort((a, b) => a.id.localeCompare(b.id));
  const lines = [`module ${module}`, '{'];
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0) lines.push('');
    const p = paths(sorted[i]);
    lines.push(...emitModelBlock(sorted[i], p.mesh, p.texture));
  }
  lines.push('}');
  return lines.join('\n') + '\n';
}

export function emitRegistries(p: WeaponPackProject): string | null {
  const { ammoTypes, itemTags } = p.scripts.registries;
  if (!ammoTypes.length && !itemTags.length) return null;

  const lines: string[] = [];
  if (ammoTypes.length) {
    lines.push('-- Ammo types this mod introduces. Registered here because this file runs before');
    lines.push('-- ScriptManager.Load(), so item scripts can reference them by id.');
    lines.push('--');
    lines.push('-- The item key is the full type. Without it the id resolves to no item at all.');
    for (const a of [...ammoTypes].sort((x, y) => x.id.localeCompare(y.id))) {
      lines.push(`AmmoType.register("${a.id}", "${a.item}")`);
    }
  }
  if (itemTags.length) {
    if (lines.length) lines.push('');
    for (const id of [...itemTags].sort()) lines.push(`ItemTag.register("${id}")`);
  }
  return lines.join('\n') + '\n';
}
