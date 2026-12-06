import type {
  SandboxOptionDef, SoundScriptDef, TranslationModel, WeaponPackProject,
} from '../model/project';
import { luaComment, luaValue } from '../lua/lua-value';
import { lootTable } from '../world/loot';

const INDENT = '    ';

export function emitDistribution(p: WeaponPackProject): string | null {
  const table = lootTable(p.world.distribution);
  if (!table.size) return null;

  const loot: Record<string, Record<string, number>> = {};
  for (const [container, items] of table) loot[container] = Object.fromEntries(items);

  return [
    'require("Items/ProceduralDistributions")',
    '',
    `local loot = ${luaValue(loot)}`,
    '',
    luaComment('A container another mod removed is skipped: an error inside the merge drops every later mod\'s loot.'),
    '---@param containerName string',
    '---@param entries table<string, number>',
    'local function addToContainer(containerName, entries)',
    `${INDENT}local container = ProceduralDistributions.list[containerName]`,
    `${INDENT}if not container or not container.items then`,
    `${INDENT}${INDENT}return`,
    `${INDENT}end`,
    `${INDENT}for fullType, weight in pairs(entries) do`,
    `${INDENT}${INDENT}table.insert(container.items, fullType)`,
    `${INDENT}${INDENT}table.insert(container.items, weight)`,
    `${INDENT}end`,
    'end',
    '',
    'local function injectLoot()',
    `${INDENT}for containerName, entries in pairs(loot) do`,
    `${INDENT}${INDENT}addToContainer(containerName, entries)`,
    `${INDENT}end`,
    'end',
    '',
    'Events.OnPreDistributionMerge.Add(injectLoot)',
    '',
  ].join('\n');
}

export function emitTranslations(i18n: TranslationModel): Array<{ lang: string; file: string; body: string }> {
  const out: Array<{ lang: string; file: string; body: string }> = [];
  for (const lang of [...i18n.languages].sort()) {
    for (const [file, keys] of Object.entries(i18n.entries).sort((a, b) => a[0].localeCompare(b[0]))) {
      const forLang: Record<string, string> = {};
      for (const key of Object.keys(keys).sort()) {
        const v = keys[key]?.[lang];
        if (v) forLang[key] = v;
      }
      if (!Object.keys(forLang).length) continue;
      out.push({ lang, file: `${file}.json`, body: `${JSON.stringify(forLang, null, 4)}\n` });
    }
  }
  return out;
}

export const emitLanguageFile = (lang: string): string =>
  `VERSION = 1,\ntext = ${LANGUAGE_NAMES[lang] ?? lang},\n`;

const LANGUAGE_NAMES: Record<string, string> = {
  EN: 'English', FR: 'Français', DE: 'Deutsch', ES: 'Español', IT: 'Italiano',
  PL: 'Polski', PTBR: 'Português (Brasil)', RU: 'Русский', CH: '中文', JP: '日本語', KO: '한국어',
};

export function itemNameEntries(p: WeaponPackProject): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const item of Object.values(p.scripts.items)) {
    out[`${item.module}.${item.name}`] = { EN: item.displayName };
  }
  return out;
}

export function emitSandboxOptions(modId: string, options: SandboxOptionDef[]): string | null {
  if (!options.length) return null;

  const L: string[] = ['VERSION = 1,', ''];
  for (const o of [...options].sort((a, b) => a.name.localeCompare(b.name))) {
    L.push(`option ${modId}.${o.name}`);
    L.push('{');
    L.push(`${INDENT}type = ${o.type},`);
    if (o.min !== undefined) L.push(`${INDENT}min = ${o.min},`);
    if (o.max !== undefined) L.push(`${INDENT}max = ${o.max},`);
    if (o.valueList?.length) L.push(`${INDENT}valueList = ${o.valueList.join('/')},`);
    L.push(`${INDENT}default = ${o.defaultValue},`);
    L.push(`${INDENT}page = ${modId},`);
    L.push(`${INDENT}translation = ${modId}_${o.name},`);
    L.push(`${INDENT}tooltip = ${modId}_${o.name}_tooltip,`);
    L.push('}');
    L.push('');
  }
  return L.join('\n');
}

export function emitSoundScript(
  module: string,
  sounds: SoundScriptDef[],
  filePath: (assetId: string) => string | null,
): string | null {
  if (!sounds.length) return null;

  const L: string[] = [`module ${module}`, '{'];
  for (const s of [...sounds].sort((a, b) => a.id.localeCompare(b.id))) {
    const clips = s.clips.map((c) => ({ ...c, path: filePath(c.assetId) })).filter((c) => c.path);
    if (!clips.length) continue;

    L.push(`${INDENT}sound ${s.id}`);
    L.push(`${INDENT}{`);
    L.push(`${INDENT}${INDENT}category = ${s.category},`);
    for (const c of clips) {
      L.push(`${INDENT}${INDENT}clip`);
      L.push(`${INDENT}${INDENT}{`);
      L.push(`${INDENT}${INDENT}${INDENT}file = ${c.path},`);
      if (c.volume !== undefined) L.push(`${INDENT}${INDENT}${INDENT}volume = ${c.volume},`);
      if (c.distanceMax !== undefined) L.push(`${INDENT}${INDENT}${INDENT}distanceMax = ${c.distanceMax},`);
      L.push(`${INDENT}${INDENT}}`);
    }
    L.push(`${INDENT}}`);
    L.push('');
  }
  if (L.length === 2) return null;
  L.push('}');
  return L.join('\n') + '\n';
}
