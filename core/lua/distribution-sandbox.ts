import { LUA_SERIALIZER, runLua } from './lua-sandbox';

export interface LootPlacement { container: string; item: string; weight: number }

export interface DistributionCapture {
  placements: LootPlacement[];
  defined: string[];
  pure: boolean;
  sourceFile: string;
}

export interface LootContainer {
  name: string;
  rolls: number;
  items: Array<[string, number]>;
}

const CAPTURE_BUDGET = 5_000_000;
const LIST_BUDGET = 200_000_000;

const CAPTURE = String.raw`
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
local auto, original = {}, {}
local list = setmetatable({}, { __index = function(t, k)
  if type(k) ~= "string" then return nil end
  local c = { items = {}, junk = { items = {} } }
  rawset(t, k, c)
  auto[k] = true
  original[k] = { items = c.items, junk = c.junk, junkItems = c.junk.items }
  return c
end })
ProceduralDistributions = { list = list }
local queue = {}
local MERGE = { OnPreDistributionMerge = true, OnDistributionMerge = true, OnPostDistributionMerge = true }
Events = setmetatable({}, { __index = function(_, name)
  if not MERGE[name] then touched = true end
  return { Add = function(fn) if type(fn) == "function" then queue[#queue + 1] = fn end end, Remove = function() end }
end })
require = function(name)
  if tostring(name):match("^Items/") then return nil end
  touched = true
  return P
end
os = { time = os.time, clock = os.clock, date = os.date }
setmetatable(_G, {
  __index = function() touched = true; return P end,
  __newindex = function(t, k, v) touched = true; rawset(t, k, v) end,
})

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

local placements, defined = {}, {}
for name, c in pairs(list) do
  if auto[name] then
    local o = original[name]
    if c.items ~= o.items or c.junk ~= o.junk or o.junkItems ~= c.junk.items or #o.junkItems > 0 then touched = true end
    local items = o.items
    local i = 1
    while i <= #items do
      local item, w = items[i], items[i + 1]
      if type(item) == "string" and type(w) == "number" then
        placements[#placements + 1] = { container = name, item = item, weight = w }
      else
        touched = true
      end
      i = i + 2
    end
  else
    defined[#defined + 1] = name
    touched = true
  end
end
return ser({ placements = placements, defined = defined, pure = not touched and not failed }, 0, {})
`;

const LIST = String.raw`
local P = {}
local stub
stub = setmetatable({}, { __index = function() return stub end })
setmetatable(_G, { __index = function() return stub end })
${LUA_SERIALIZER}
local chunk = load(__SRC, "=" .. __NAME)
if not chunk or not pcall(chunk) then return ser({ ok = false }, 0, {}) end
local list = type(ProceduralDistributions) == "table" and ProceduralDistributions.list
if type(list) ~= "table" then return ser({ ok = false }, 0, {}) end
local out = {}
for name, c in pairs(list) do
  if type(name) == "string" and type(c) == "table" then
    local flat = {}
    local items = type(c.items) == "table" and c.items or {}
    local i = 1
    while i <= #items do
      if type(items[i]) == "string" and type(items[i + 1]) == "number" then
        flat[#flat + 1] = items[i]
        flat[#flat + 1] = items[i + 1]
      end
      i = i + 2
    end
    out[#out + 1] = { name = name, rolls = type(c.rolls) == "number" and c.rolls or 0, items = flat }
  end
end
return ser({ ok = true, containers = out }, 0, {})
`;

export const lootFullType = (item: string): string => (item.includes('.') ? item : `Base.${item}`);

export function captureDistributionLua(src: string, sourceFile: string): DistributionCapture {
  const raw = runLua(CAPTURE, src, sourceFile, CAPTURE_BUDGET);
  if (!raw) return { placements: [], defined: [], pure: false, sourceFile };
  const placements = (Array.isArray(raw.placements) ? raw.placements : [])
    .filter((p): p is LootPlacement => !!p && typeof p === 'object'
      && typeof (p as LootPlacement).container === 'string' && typeof (p as LootPlacement).item === 'string'
      && typeof (p as LootPlacement).weight === 'number')
    .map((p) => ({ container: p.container, item: lootFullType(p.item), weight: p.weight }))
    .sort((a, b) => a.container.localeCompare(b.container) || a.item.localeCompare(b.item));
  const defined = (Array.isArray(raw.defined) ? raw.defined : []).filter((d): d is string => typeof d === 'string').sort();
  return { placements, defined, pure: raw.pure === true, sourceFile };
}

export function readLootContainers(src: string, sourceFile: string): LootContainer[] | null {
  const raw = runLua(LIST, src, sourceFile, LIST_BUDGET);
  if (!raw || raw.ok !== true || !Array.isArray(raw.containers)) return null;
  const out: LootContainer[] = [];
  for (const c of raw.containers as Array<Record<string, unknown>>) {
    if (!c || typeof c.name !== 'string') continue;
    const flat = Array.isArray(c.items) ? c.items : [];
    const items: Array<[string, number]> = [];
    for (let i = 0; i + 1 < flat.length; i += 2) {
      if (typeof flat[i] === 'string' && typeof flat[i + 1] === 'number') items.push([lootFullType(flat[i] as string), flat[i + 1] as number]);
    }
    out.push({ name: c.name, rolls: typeof c.rolls === 'number' ? c.rolls : 0, items });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
