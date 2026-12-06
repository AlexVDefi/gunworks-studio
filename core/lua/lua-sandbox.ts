import * as fengari from 'fengari';
import type { ImportedReloadReg } from '../model/project';

const { lua, lauxlib, lualib, to_luastring } = fengari;

const BUDGET = 5_000_000;

export const LUA_SERIALIZER = String.raw`
local function esc(s) return (s:gsub('[%c"\\]', function(c) return string.format("\\u%04x", c:byte()) end)) end
local function ser(v, depth, seen)
  local t = type(v)
  if t == "string" then return '"' .. esc(v) .. '"' end
  if t == "number" then
    if v ~= v or v == math.huge or v == -math.huge then return "null" end
    return string.format("%.17g", v)
  end
  if t == "boolean" then return tostring(v) end
  if t ~= "table" or v == P or depth > 12 or seen[v] then return "null" end
  seen[v] = true
  local n, count, parts = #v, 0, {}
  for _ in pairs(v) do count = count + 1 end
  if n > 0 and count == n then
    for i = 1, n do parts[i] = ser(v[i], depth + 1, seen) end
    seen[v] = nil
    return "[" .. table.concat(parts, ",") .. "]"
  end
  for k, x in pairs(v) do
    if type(k) == "string" or type(k) == "number" then parts[#parts + 1] = ser(tostring(k), 0, seen) .. ":" .. ser(x, depth + 1, seen) end
  end
  seen[v] = nil
  return "{" .. table.concat(parts, ",") .. "}"
end
`;

const PRELUDE = String.raw`
local touched = false
local P = {}
local function touch() touched = true; return P end
setmetatable(P, {
  __index = touch, __newindex = function() touched = true end, __call = touch,
  __concat = function() touched = true; return "" end, __len = function() touched = true; return 0 end,
  __tostring = function() return "" end,
  __add = function() touched = true; return 0 end, __sub = function() touched = true; return 0 end,
  __mul = function() touched = true; return 0 end, __div = function() touched = true; return 0 end,
  __unm = function() touched = true; return 0 end, __lt = function() touched = true; return false end,
  __le = function() touched = true; return false end,
})
local regs, consumes, families, itemFamilies, animated, queue = {}, {}, {}, {}, {}, {}
local function data(t) return type(t) == "table" and t ~= P end
local function capture(ft, p)
  if type(ft) == "string" and data(p) then regs[#regs + 1] = { fullType = ft, profile = p } end
end
local function captureAnimated(ft, entry)
  if type(ft) == "string" and data(entry) then animated[#animated + 1] = { fullType = ft, entry = entry } end
end
local function open(t) return setmetatable(t, { __index = touch }) end
local ReloadAnim = open({})
ReloadAnim.RegisterWeapon = function(ft, p) capture(ft, p) end
ReloadAnim.RegisterMultipleWeapons = function(t)
  if data(t) then for k, v in pairs(t) do capture(k, v) end end
end
ReloadAnim.RegisterConsumes = function(ft, items)
  if type(ft) == "string" and data(items) then consumes[#consumes + 1] = { fullType = ft, items = items } end
end
local Ammo = open({})
Ammo.RegisterAmmoFamily = function(family, bullets)
  if type(family) == "string" and data(bullets) then families[#families + 1] = { family = family, bullets = bullets } end
end
Ammo.RegisterItemWithFamily = function(family, items)
  if type(items) == "string" then items = { items } end
  if type(family) == "string" and data(items) then itemFamilies[#itemFamilies + 1] = { family = family, items = items } end
end
Ammo.RegisterMultipleAmmoFamilies = function(t)
  if data(t) then for k, v in pairs(t) do Ammo.RegisterAmmoFamily(k, v) end end
end
Ammo.RegisterMultipleItemsWithFamilies = function(t)
  if data(t) then for k, v in pairs(t) do Ammo.RegisterItemWithFamily(k, v) end end
end
local Animations = open({})
Animations.RegisterWeaponWithAnimatedParts = captureAnimated
Animations.RegisterMultipleWeaponsWithAnimatedParts = function(t)
  if data(t) then for k, v in pairs(t) do captureAnimated(k, v) end end
end
local Gunworks = open({})
Gunworks.RegisterWeapon = function(ft, spec)
  if not data(spec) then return end
  if data(spec.animatedParts) then captureAnimated(ft, spec.animatedParts) end
  if not data(spec.reload) then return end
  local r = spec.reload
  if r.animId ~= nil or r.archetype ~= nil or #r == 0 then capture(ft, r) else for _, x in ipairs(r) do capture(ft, x) end end
end
Gunworks.RegisterMultipleWeapons = function(t)
  if data(t) then for k, v in pairs(t) do Gunworks.RegisterWeapon(k, v) end end
end
local known = { ReloadAnim = ReloadAnim, Gunworks = Gunworks, Ammo = Ammo, Animations = Animations }
require = function(name)
  local hit = known[tostring(name):match("([%w_]+)$") or ""]
  if hit then return hit end
  touched = true
  return P
end
Events = setmetatable({}, { __index = function(_, name)
  if name ~= "OnGameBoot" then touched = true end
  return { Add = function(fn) if type(fn) == "function" then queue[#queue + 1] = fn end end, Remove = function() end }
end })
os = { time = os.time, clock = os.clock, date = os.date }
unpack = unpack or table.unpack
setmetatable(_G, { __index = function(_, k)
  if known[k] then return known[k] end
  touched = true
  return P
end, __newindex = function(t, k, v) touched = true; rawset(t, k, v) end })

${LUA_SERIALIZER}

local chunk = load(__SRC, "=" .. __NAME)
local failed = not chunk
if chunk then
  if not pcall(chunk) then failed = true end
  local i = 1
  while i <= #queue do
    if not pcall(queue[i]) then failed = true end
    i = i + 1
  end
end
return ser({
  reloads = regs, consumes = consumes, families = families, itemFamilies = itemFamilies, animated = animated,
  pure = not touched and not failed,
}, 0, {})
`;

export interface LuaCapture {
  reloads: ImportedReloadReg[];
  consumes: Array<{ fullType: string; items: string[] }>;
  families: Array<{ family: string; bullets: CapturedBullet[] }>;
  itemFamilies: Array<{ family: string; items: string[] }>;
  animatedParts: Array<{ fullType: string; entry: Record<string, unknown> }>;
  pure: boolean;
  sourceFile: string;
}

const EMPTY_CAPTURE = (sourceFile: string): LuaCapture => ({
  reloads: [], consumes: [], families: [], itemFamilies: [], animatedParts: [], pure: false, sourceFile,
});

export interface CapturedBullet { type: string; profile?: string; enum?: string }

const PATH = String.raw`[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*`;
const TYPE_ENUM = new RegExp(String.raw`type\s*=\s*["']([^"']+)["']\s*,\s*enum\s*=\s*(${PATH})`, 'g');
const ENUM_TYPE = new RegExp(String.raw`enum\s*=\s*(${PATH})\s*,\s*type\s*=\s*["']([^"']+)["']`, 'g');

export function bulletEnums(src: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of src.matchAll(TYPE_ENUM)) out.set(m[1], m[2]);
  for (const m of src.matchAll(ENUM_TYPE)) out.set(m[2], m[1]);
  return out;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export function runLua(prelude: string, src: string, name: string, budget: number): Record<string, unknown> | null {
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);
  let spent = 0;
  lua.lua_sethook(L, () => {
    spent += 1000;
    if (spent > budget) lauxlib.luaL_error(L, to_luastring('script ran too long'));
  }, lua.LUA_MASKCOUNT, 1000);
  lua.lua_pushstring(L, to_luastring(src));
  lua.lua_setglobal(L, to_luastring('__SRC'));
  lua.lua_pushstring(L, to_luastring(name));
  lua.lua_setglobal(L, to_luastring('__NAME'));
  if (lauxlib.luaL_loadstring(L, to_luastring(prelude)) !== lua.LUA_OK) return null;
  if (lua.lua_pcall(L, 0, 1, 0) !== lua.LUA_OK) return null;
  try { return JSON.parse(lua.lua_tojsstring(L, -1) ?? '{}') as Record<string, unknown>; } catch { return null; }
}

export function captureRegistrationLua(src: string, sourceFile: string): LuaCapture {
  const raw = runLua(PRELUDE, src, sourceFile, BUDGET);
  if (!raw) return EMPTY_CAPTURE(sourceFile);
  const list = (k: string): Array<Record<string, unknown>> =>
    (Array.isArray(raw[k]) ? (raw[k] as unknown[]) : []).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object');
  const enums = src.includes('enum') ? bulletEnums(src) : new Map<string, string>();

  return {
    reloads: list('reloads')
      .filter((r) => typeof r.fullType === 'string' && r.profile && typeof r.profile === 'object')
      .map((r) => ({ fullType: r.fullType as string, profile: r.profile as Record<string, unknown>, sourceFile })),
    consumes: list('consumes')
      .filter((r) => typeof r.fullType === 'string')
      .map((r) => ({ fullType: r.fullType as string, items: strings(r.items) })),
    families: list('families').map((r) => ({
      family: String(r.family),
      bullets: (Array.isArray(r.bullets) ? r.bullets : [])
        .filter((b): b is Record<string, unknown> => !!b && typeof b === 'object' && typeof (b as { type?: unknown }).type === 'string')
        .map((b) => ({
          type: b.type as string,
          ...(typeof b.profile === 'string' ? { profile: b.profile } : {}),
          ...(enums.has(b.type as string) ? { enum: enums.get(b.type as string) } : {}),
        })),
    })),
    itemFamilies: list('itemFamilies').map((r) => ({ family: String(r.family), items: strings(r.items) })),
    animatedParts: list('animated')
      .filter((r) => typeof r.fullType === 'string' && r.entry && typeof r.entry === 'object')
      .map((r) => ({ fullType: r.fullType as string, entry: r.entry as Record<string, unknown> })),
    pure: raw.pure === true,
    sourceFile,
  };
}

export const isRetirable = (c: LuaCapture): boolean =>
  c.pure && (c.reloads.length + c.consumes.length + c.families.length + c.itemFamilies.length + c.animatedParts.length) > 0;

export function runRegistrationLua(src: string, sourceFile: string): ImportedReloadReg[] {
  return captureRegistrationLua(src, sourceFile).reloads;
}
