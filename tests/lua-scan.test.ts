import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { GUNWORKS_RECEIVERS, parseLuaValue, scanCalls, splitTopLevel } from '@core/lua/lua-scan';

describe('lua value reading', () => {
  it('reads scalars', () => {
    expect(parseLuaValue('"hello"')).toBe('hello');
    expect(parseLuaValue("'single'")).toBe('single');
    expect(parseLuaValue('42')).toBe(42);
    expect(parseLuaValue('-1.5')).toBe(-1.5);
    expect(parseLuaValue('0x10')).toBe(16);
    expect(parseLuaValue('true')).toBe(true);
    expect(parseLuaValue('nil')).toBeNull();
  });

  it('reads array tables and key tables', () => {
    expect(parseLuaValue('{ "a", "b" }')).toEqual(['a', 'b']);
    expect(parseLuaValue('{ rpm = 800, burstCount = 3 }')).toEqual({ rpm: 800, burstCount: 3 });
    expect(parseLuaValue('{ ["Mod.Gun"] = { x = 1 } }')).toEqual({ 'Mod.Gun': { x: 1 } });
  });

  it('tolerates trailing commas, semicolons and comments', () => {
    expect(parseLuaValue('{ a = 1, b = 2, }')).toEqual({ a: 1, b: 2 });
    expect(parseLuaValue('{ a = 1; b = 2 }')).toEqual({ a: 1, b: 2 });
    expect(parseLuaValue('{ -- note\n a = 1 --[[ inline ]] , b = 2 }')).toEqual({ a: 1, b: 2 });
  });

  it('joins literal string concatenation', () => {
    expect(parseLuaValue('"a" .. "b"')).toBe('ab');
  });

  it('surfaces an enum reference verbatim instead of guessing its value', () => {
    expect(parseLuaValue('AmmoType.BULLETS_556')).toEqual({ __ref: 'AmmoType.BULLETS_556' });
  });

  it('refuses a call expression rather than inventing a value', () => {
    expect(parseLuaValue('someFn(1)')).toBeNull();
  });

  it('reads a realistic bullet entry', () => {
    const v = parseLuaValue('{ type = "Base.556Bullets", enum = AmmoType.BULLETS_556, profile = "556_mil" }');
    expect(v).toEqual({
      type: 'Base.556Bullets',
      enum: { __ref: 'AmmoType.BULLETS_556' },
      profile: '556_mil',
    });
  });

  it('splits top-level commas without breaking on nesting or strings', () => {
    expect(splitTopLevel('"a,b", { x = 1, y = 2 }, 3').map((s) => s.trim()))
      .toEqual(['"a,b"', '{ x = 1, y = 2 }', '3']);
  });
});

describe('call-site scanning', () => {
  it('reads a direct registration with literal arguments', () => {
    const src = `
      local RateOfFire = require("WeaponSystems/Utils/RateOfFire")
      Events.OnGameBoot.Add(function()
          RateOfFire.RegisterWeapon("MyMod.AR15", { rpm = 800, burstCount = 3, enableSpread = true })
      end)
    `;
    const calls = scanCalls(src, GUNWORKS_RECEIVERS);
    expect(calls).toHaveLength(1);
    expect(calls[0].fn).toBe('RegisterWeapon');
    expect(calls[0].confidence).toBe('literal');
    expect(calls[0].args![0]).toBe('MyMod.AR15');
    expect((calls[0].args![1] as Record<string, unknown>).rpm).toBe(800);
  });

  it('follows a one-level local table alias, which is what every generated pack emits', () => {
    const src = `
      local PROFILE = { animId = "MyModAR15", style = "sprite", magItem = "MyMod.Mag" }
      Gunworks.RegisterWeapon("MyMod.AR15", PROFILE)
    `;
    const calls = scanCalls(src, GUNWORKS_RECEIVERS);
    expect(calls[0].confidence).toBe('alias');
    expect((calls[0].args![1] as Record<string, unknown>).animId).toBe('MyModAR15');
  });

  it('follows a scalar alias, not just a table one', () => {
    const src = `
      local RIFLED_FAMILY = "gunsmithing_rifled"
      local CAP = { "Gunsmithing.CapsPackage" }
      Ammo.RegisterItemWithFamily(RIFLED_FAMILY, { "Gunsmithing.KentuckyRifle" })
      ReloadAnim.RegisterConsumes("Gunsmithing.Musket1855", CAP)
    `;
    const calls = scanCalls(src, GUNWORKS_RECEIVERS);
    expect(calls[0].confidence).toBe('alias');
    expect(calls[0].args![0]).toBe('gunsmithing_rifled');
    expect(calls[1].args![1]).toEqual(['Gunsmithing.CapsPackage']);
  });

  it('marks a dynamically built call unparsed instead of importing it wrong', () => {
    const src = `
      for _, gun in ipairs(guns) do
          Gunworks.RegisterWeapon(gun.fullType, buildProfile(gun))
      end
    `;
    const calls = scanCalls(src, GUNWORKS_RECEIVERS);
    expect(calls).toHaveLength(1);
    expect(calls[0].confidence).toBe('unparsed');
    expect(calls[0].args).toBeNull();
  });

  it('ignores a function declaration, which looks identical to a call', () => {
    const src = `
      function Ammo.RegisterAmmoFamily(family, bullets)
          Ammo.AmmoFamilies[family] = bullets
      end
      Ammo.RegisterAmmoFamily("5.56x45mm", { { type = "Base.556Bullets" } })
    `;
    const calls = scanCalls(src, GUNWORKS_RECEIVERS);
    expect(calls).toHaveLength(1);
    expect(calls[0].confidence).toBe('literal');
    expect(calls[0].args![0]).toBe('5.56x45mm');
  });

  it('ignores receivers that are not Gunworks systems', () => {
    expect(scanCalls('Events.OnGameBoot.Add(f)  print("x")', GUNWORKS_RECEIVERS)).toHaveLength(0);
  });

  it('finds several calls and reports their lines', () => {
    const src = [
      'Ammo.RegisterRestoreStats({ "MaxDamage" })',
      'Ammo.RegisterItemWithFamily("5.56x45mm", { "MyMod.AR15" })',
      'RateOfFire.RegisterWeapon("MyMod.AR15", { rpm = 800 })',
    ].join('\n');
    const calls = scanCalls(src, GUNWORKS_RECEIVERS);
    expect(calls.map((c) => c.fn)).toEqual(['RegisterRestoreStats', 'RegisterItemWithFamily', 'RegisterWeapon']);
    expect(calls[2].line).toBe(3);
  });

  it('is not fooled by a call inside a comment or a string', () => {
    const src = `
      -- Ammo.RegisterAmmoFamily("commented", {})
      local s = "Ammo.RegisterAmmoFamily(\\"in a string\\", {})"
      Ammo.RegisterAmmoFamily("real", {})
    `;
    const calls = scanCalls(src, GUNWORKS_RECEIVERS);
    const real = calls.filter((c) => c.confidence !== 'unparsed' && c.args?.[0] === 'real');
    expect(real).toHaveLength(1);
  });

  it('captures a range that can be shown as a source excerpt', () => {
    const src = 'Magazine.RegisterMagazineProfile("p", { "Mod.Mag" })';
    const [c] = scanCalls(src, GUNWORKS_RECEIVERS);
    expect(src.slice(c.range[0], c.range[1])).toBe(src);
  });
});

const REAL_LUA = [
  'C:/dev/mods/GunsOfMarz',
  'C:/dev/mods/Gunsmithing',
  'C:/dev/mods/N-A-Guns',
].filter((d) => fs.existsSync(d));

describe.runIf(REAL_LUA.length > 0)('real registration Lua', () => {
  it('reads Gunworks calls out of shipped packs', () => {
    const files: string[] = [];
    for (const root of REAL_LUA) {
      (function walk(dir: string) {
        let entries: fs.Dirent[];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
          const p = path.join(dir, e.name);
          if (e.isDirectory()) walk(p);
          else if (e.name.endsWith('.lua') && p.includes('shared')) files.push(p);
        }
      })(root);
    }

    let total = 0;
    const byConfidence = { literal: 0, alias: 0, unparsed: 0 };
    const systems = new Set<string>();
    for (const f of files) {
      for (const c of scanCalls(fs.readFileSync(f, 'utf8'), GUNWORKS_RECEIVERS)) {
        total++;
        byConfidence[c.confidence]++;
        systems.add(`${c.receiver}.${c.fn}`);
      }
    }

    console.log(`  ${files.length} lua files, ${total} calls`,
      `(${byConfidence.literal} literal, ${byConfidence.alias} alias, ${byConfidence.unparsed} unparsed)`);
    console.log(`  systems seen: ${[...systems].sort().slice(0, 12).join(', ')}`);

    expect(files.length).toBeGreaterThan(0);
    expect(total).toBeGreaterThan(5);
    expect(byConfidence.literal + byConfidence.alias).toBeGreaterThan(total * 0.5);
  });
});
