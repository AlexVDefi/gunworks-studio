import type { RecipeDef, RecipeInput, WeaponPackProject } from '../model/project';

export const CRAFT_PLACES = [
  'InHandCraft', 'AnySurfaceCraft', 'Forge', 'PrimitiveForge', 'AdvancedForge',
  'Furnace', 'PrimitiveFurnace', 'AdvancedFurnace', 'StandingDrillPress', 'Glassmaking',
] as const;

export const INPUT_FLAGS = [
  'MayDegradeLight', 'MayDegrade', 'MayDegradeVeryLight', 'IsNotDull', 'SharpnessCheck',
  'Prop1', 'Prop2', 'InheritCondition', 'AllowDestroyedItem', 'NoBrokenItems',
  'AllowFavorite', 'InheritFavorite', 'IsEmpty', 'ItemCount', 'IsHeadPart', 'DontReplace',
] as const;

const esc = (s: string) => s.trim();

export function inputLine(input: RecipeInput): string | null {
  const count = Math.max(1, Math.round(input.count || 1));
  const tags = (input.tags ?? []).map(esc).filter(Boolean);
  const items = (input.items ?? []).map(esc).filter(Boolean);

  const matcher = tags.length ? `tags[${tags.join(';')}]`
    : items.length ? `[${items.join(';')}]`
      : null;
  if (!matcher) return null;

  const parts = [`item ${count}`, matcher];
  if (input.keep) parts.push('mode:keep');
  const flags = (input.flags ?? []).map(esc).filter(Boolean);
  if (flags.length) parts.push(`flags[${flags.join(';')}]`);
  return `${parts.join(' ')},`;
}

const perkPair = (p: { perk: string; level?: number; amount?: number }): string =>
  `${esc(p.perk)}:${Math.round(p.level ?? p.amount ?? 0)}`;

export function emitRecipe(r: RecipeDef): string | null {
  const outputs = r.outputs.filter((o) => esc(o.item));
  if (!outputs.length) return null;
  const inputs = r.inputs.map(inputLine).filter((l): l is string => Boolean(l));
  if (!inputs.length) return null;

  const L: string[] = [];
  L.push(`    craftRecipe ${esc(r.name)}`);
  L.push('    {');
  if (r.time != null) L.push(`        time = ${Math.round(r.time)},`);
  if (r.timedAction) L.push(`        timedAction = ${esc(r.timedAction)},`);
  if (r.tags.length) L.push(`        Tags = ${r.tags.map(esc).filter(Boolean).join(';')},`);
  if (r.category) L.push(`        category = ${esc(r.category)},`);
  if (r.skill) L.push(`        SkillRequired = ${perkPair(r.skill)},`);
  if (r.xpAward) L.push(`        xpAward = ${perkPair(r.xpAward)},`);
  if (r.needToBeLearn != null) L.push(`        NeedToBeLearn = ${r.needToBeLearn},`);
  for (const a of r.autoLearn ?? []) {
    if (esc(a.perk)) L.push(`        AutoLearnAll = ${perkPair(a)},`);
  }
  for (const [key, values] of Object.entries(r.raw ?? {})) {
    for (const v of values) L.push(`        ${key} = ${v},`);
  }

  L.push('        inputs');
  L.push('        {');
  for (const line of inputs) L.push(`            ${line}`);
  L.push('        }');
  L.push('        outputs');
  L.push('        {');
  for (const o of outputs) L.push(`            item ${Math.max(1, Math.round(o.count || 1))} ${esc(o.item)},`);
  L.push('        }');
  L.push('    }');
  return L.join('\n');
}

export function emitRecipeScript(
  module: string,
  recipes: RecipeDef[],
  carried: Array<{ module: string; name: string; text: string }> = [],
): string | null {
  const blocks = [...recipes]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(emitRecipe)
    .filter((b): b is string => Boolean(b));
  const own = new Set(recipes.map((r) => r.name));
  const kept = carried.filter((c) => !(c.module === module && own.has(c.name)));
  if (!blocks.length && !kept.length) return null;

  const modules = [...new Set([module, ...kept.map((c) => c.module)])].sort();
  const out: string[] = [];
  for (const m of modules) {
    const body = [...(m === module ? blocks : []), ...kept.filter((c) => c.module === m).map((c) => c.text)];
    if (body.length) out.push(`module ${m}`, '{', body.join('\n\n'), '}', '');
  }
  return out.join('\n');
}

export const projectRecipes = (p: WeaponPackProject): RecipeDef[] => Object.values(p.scripts.recipes);
