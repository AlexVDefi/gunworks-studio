import { isWeapon, type WeaponPackProject } from '../model/project';
import { luaComment, luaValue } from '../lua/lua-value';

const INDENT = '    ';

export function foreignMounts(p: WeaponPackProject): Record<string, string[]> {
  const out: Record<string, Set<string>> = {};
  for (const gun of Object.values(p.scripts.items)) {
    if (!isWeapon(gun)) continue;
    for (const slot of gun.attachments) {
      for (const part of slot.parts) {
        const id = part.itemFullType.includes('.') ? part.itemFullType : `${gun.module}.${part.itemFullType}`;
        if (p.scripts.items[id]) continue;
        (out[id] ?? (out[id] = new Set())).add(gun.id);
      }
    }
  }
  return Object.fromEntries(Object.keys(out).sort().map((k) => [k, [...out[k]].sort()]));
}

export function emitForeignMounts(p: WeaponPackProject): string | null {
  const mounts = foreignMounts(p);
  if (!Object.keys(mounts).length) return null;
  return [
    `local mounts = ${luaValue(mounts)}`,
    '',
    luaComment('MountOn is replaced, not appended to, so the list the part already has is kept and extended.'),
    '---@param partType string',
    '---@param guns string[]',
    'local function allowOn(partType, guns)',
    `${INDENT}local script = ScriptManager.instance:getItem(partType)`,
    `${INDENT}if not script then`,
    `${INDENT}${INDENT}return`,
    `${INDENT}end`,
    `${INDENT}local part = instanceItem(partType)`,
    `${INDENT}if not part or not instanceof(part, "WeaponPart") then`,
    `${INDENT}${INDENT}return`,
    `${INDENT}end`,
    `${INDENT}local current = part:getMountOn()`,
    `${INDENT}if current:isEmpty() then`,
    `${INDENT}${INDENT}return`,
    `${INDENT}end`,
    `${INDENT}local names = {}`,
    `${INDENT}local seen = {}`,
    `${INDENT}for i = 0, current:size() - 1 do`,
    `${INDENT}${INDENT}local name = current:get(i)`,
    `${INDENT}${INDENT}names[#names + 1] = name`,
    `${INDENT}${INDENT}seen[name] = true`,
    `${INDENT}end`,
    `${INDENT}for i = 1, #guns do`,
    `${INDENT}${INDENT}if not seen[guns[i]] then`,
    `${INDENT}${INDENT}${INDENT}names[#names + 1] = guns[i]`,
    `${INDENT}${INDENT}end`,
    `${INDENT}end`,
    `${INDENT}script:DoParam("MountOn = " .. table.concat(names, ";"))`,
    'end',
    '',
    'local function extendMounts()',
    `${INDENT}for partType, guns in pairs(mounts) do`,
    `${INDENT}${INDENT}allowOn(partType, guns)`,
    `${INDENT}end`,
    'end',
    '',
    'Events.OnGameBoot.Add(extendMounts)',
    '',
  ].join('\n');
}
