import fs from 'node:fs';
import path from 'node:path';
import * as fengari from 'fengari';

const { lua, lauxlib, lualib, to_luastring, to_jsstring } = fengari;
const [packMedia, frameworkMedia] = process.argv.slice(2);
if (!packMedia || !frameworkMedia) { console.error('usage: run-pack-lua.mjs <pack media> <framework media>'); process.exit(2); }

const roots = [path.join(frameworkMedia, 'lua/shared'), path.join(frameworkMedia, 'lua/client'), path.join(frameworkMedia, 'lua/server')];
const L = lauxlib.luaL_newstate();
lualib.luaL_openlibs(L);

lua.lua_pushjsfunction(L, (S) => {
  const name = to_jsstring(lauxlib.luaL_checkstring(S, 1));
  for (const r of roots) {
    const p = path.join(r, `${name}.lua`);
    if (fs.existsSync(p)) { lua.lua_pushstring(S, to_luastring(fs.readFileSync(p, 'utf8'))); return 1; }
  }
  lua.lua_pushnil(S);
  return 1;
});
lua.lua_setglobal(L, to_luastring('__framework_source'));

const PRELUDE = String.raw`
local P = {}
setmetatable(P, {
  __index = function() return P end, __newindex = function() end, __call = function() return P end,
  __concat = function() return "" end, __len = function() return 0 end, __tostring = function() return "" end,
  __add = function() return 0 end, __sub = function() return 0 end, __mul = function() return 0 end,
  __div = function() return 0 end, __unm = function() return 0 end,
  __lt = function() return false end, __le = function() return false end,
})
__P = P
__boot, __merge, __prints, __loaded, __missing = {}, {}, {}, {}, {}
print = function(...) local t = {} for i = 1, select("#", ...) do t[#t + 1] = tostring((select(i, ...))) end __prints[#__prints + 1] = table.concat(t, " ") end
local function hook(list) return { Add = function(fn) list[#list + 1] = fn end, Remove = function() end } end
Events = setmetatable({ OnGameBoot = hook(__boot), OnPreDistributionMerge = hook(__merge) }, { __index = function() return { Add = function() end, Remove = function() end } end })
isServer = function() return false end
isClient = function() return false end
instanceof = function() return false end
getText = function(k) return k end
ProceduralDistributions = { list = setmetatable({}, { __index = function(t, k) local c = { items = {} } rawset(t, k, c) return c end }) }
require = function(name)
  if __loaded[name] ~= nil then return __loaded[name] end
  local src = __framework_source(name)
  if not src then __missing[name] = true __loaded[name] = P return P end
  __loaded[name] = true
  local chunk, err = load(src, "@" .. name)
  if not chunk then error("framework file does not compile: " .. name .. ": " .. tostring(err)) end
  local out = chunk()
  if out == nil then out = true end
  __loaded[name] = out
  return out
end
setmetatable(_G, { __index = function() return P end })
`;

function run(src, name) {
  if (lauxlib.luaL_loadbuffer(L, to_luastring(src), null, to_luastring(`@${name}`)) !== lua.LUA_OK
    || lua.lua_pcall(L, 0, lua.LUA_MULTRET, 0) !== lua.LUA_OK) {
    const msg = to_jsstring(lua.lua_tostring(L, -1));
    lua.lua_pop(L, 1);
    return msg;
  }
  return null;
}

const failures = [];
const fail = (what, err) => { if (err) failures.push(`${what}: ${err}`); };
fail('prelude', run(PRELUDE, 'prelude'));

const files = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.lua')) files.push(p); } };
walk(path.join(packMedia, 'lua'));
for (const f of files.sort()) fail(path.basename(f), run(fs.readFileSync(f, 'utf8'), path.basename(f)));

const REPORT = String.raw`
local out = {}
local function line(s) out[#out + 1] = s end
local ReloadAnim = require("WeaponSystems/Utils/ReloadAnim")
local rejected = {}
if type(ReloadAnim) == "table" and ReloadAnim ~= __P then
  local old = ReloadAnim.logInvalidOptions
  ReloadAnim.logInvalidOptions = function(options, why) rejected[#rejected + 1] = tostring(options and (options.fullType or options.animId) or "?") .. ": " .. tostring(why) end
end
for i = 1, #__boot do local ok, err = pcall(__boot[i]) if not ok then line("BOOT ERROR " .. tostring(err)) end end
for i = 1, #__merge do local ok, err = pcall(__merge[i]) if not ok then line("MERGE ERROR " .. tostring(err)) end end
for i = 1, #rejected do line("REJECTED " .. rejected[i]) end
local function count(t) local n = 0 if type(t) == "table" and t ~= __P then for _ in pairs(t) do n = n + 1 end end return n end
local function keys(t) local k = {} if type(t) == "table" and t ~= __P then for key in pairs(t) do k[#k + 1] = tostring(key) end end table.sort(k) return table.concat(k, ", ") end
local FoldingStock = require("WeaponSystems/Utils/FoldingStock")
local Magazine = require("WeaponSystems/Utils/Magazine")
local RateOfFire = require("WeaponSystems/Utils/RateOfFire")
local Ammo = require("WeaponSystems/Utils/Ammo")
line("folding stocks: " .. keys(FoldingStock.WeaponsWithFoldableStock))
for gun, e in pairs(FoldingStock.WeaponsWithFoldableStock) do
  local a = e.attachments
  line("  " .. gun .. " -> " .. (a and (tostring(a.partType) .. " " .. tostring(a.deployed) .. " / " .. tostring(a.folded)) or "NO attachments") .. ", starts " .. tostring(e.initialState) .. ", " .. count(e.modifiers) .. " modifier(s) keyed " .. keys(e.modifiers))
end
for name, t in pairs(Magazine) do
  if type(t) == "table" and count(t) > 0 and (name:find("Profile") or name:find("Weapon")) then line("Magazine." .. name .. ": " .. keys(t)) end
end
for name, t in pairs(RateOfFire) do
  if type(t) == "table" and count(t) > 0 and name:find("Weapon") then line("RateOfFire." .. name .. ": " .. keys(t)) end
end
line("ammo item families: " .. keys(Ammo.ItemAmmoFamily))
for name, t in pairs(ReloadAnim) do
  if type(t) == "table" and count(t) > 0 and (name:lower():find("handler") or name:lower():find("regist")) then line("ReloadAnim." .. name .. ": " .. keys(t)) end
end
local placed = 0
for _, c in pairs(ProceduralDistributions.list) do placed = placed + #c.items / 2 end
line("loot entries placed: " .. placed .. " in " .. count(ProceduralDistributions.list) .. " containers")
line("boot handlers: " .. #__boot .. ", merge handlers: " .. #__merge)
line("framework files not found (treated as game code): " .. keys(__missing))
for i = 1, #__prints do line("print: " .. __prints[i]) end
return table.concat(out, "\n")
`;

if (lauxlib.luaL_loadbuffer(L, to_luastring(REPORT), null, to_luastring('@report')) !== lua.LUA_OK
  || lua.lua_pcall(L, 0, 1, 0) !== lua.LUA_OK) {
  failures.push(`report: ${to_jsstring(lua.lua_tostring(L, -1))}`);
} else {
  console.log(to_jsstring(lua.lua_tostring(L, -1)));
}
console.log(`\nfiles run: ${files.length}`);
console.log(failures.length ? `FAILURES:\n - ${failures.join('\n - ')}` : 'no file failed to load or run');
process.exit(failures.length ? 1 : 0);
