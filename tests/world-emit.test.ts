import { describe, expect, it } from 'vitest';
import {
  emitDistribution, emitLanguageFile, emitSandboxOptions, emitSoundScript, itemNameEntries,
} from '@core/emit/world-emit';
import { planFiles } from '@core/emit/plan';
import { scanCalls, GUNWORKS_RECEIVERS } from '@core/lua/lua-scan';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import type { WeaponPackProject } from '@core/model/project';

const dec = new TextDecoder();

function pack() {
  let p = emptyProject({ modId: 'TestGuns', name: 'Test Guns', author: 'me' });
  const g = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'AK 74' });
  p = applyPatch(p, addGunPatch(g, p)).next;
  return { project: p, fullType: g.fullType };
}
const set = (p: WeaponPackProject, path: string[], v: unknown) => applyPatch(p, setPath('t', path, v)).next;
const fileOf = (p: WeaponPackProject, match: string) => {
  const f = planFiles(p).files.find((x) => x.path.includes(match));
  return f ? dec.decode(f.bytes) : null;
};

describe('distribution', () => {
  const withLoot = () => {
    const { project, fullType } = pack();
    return set(project, ['world', 'distribution'], [
      { op: 'insert', baseItem: 'Base.AssaultRifle', chance: 2, tables: ['ArmyStorageGuns', 'GunStoreCounter'], newItem: fullType },
    ]);
  };

  it('appends into the flat items array, not as a map', () => {
    const lua = fileOf(withLoot(), 'Distribution.lua')!;
    expect(lua).toContain('table.insert(container.items, fullType)');
    expect(lua).toContain('table.insert(container.items, weight)');
  });

  it('guards a container another mod removed', () => {
    const lua = fileOf(withLoot(), 'Distribution.lua')!;
    expect(lua).toContain('if not container or not container.items then');
  });

  it('runs on the server, because loot is the server decision', () => {
    const path = planFiles(withLoot()).files.find((f) => f.path.includes('Distribution.lua'))!.path;
    expect(path).toContain('/lua/server/');
  });

  it('hooks OnPreDistributionMerge and requires the table it appends to', () => {
    const lua = fileOf(withLoot(), 'Distribution.lua')!;
    expect(lua).toContain('require("Items/ProceduralDistributions")');
    expect(lua).toContain('Events.OnPreDistributionMerge.Add(injectLoot)');
  });

  it('reads back with the same scanner used on shipped packs', () => {
    const lua = fileOf(withLoot(), 'Distribution.lua')!;
    expect(() => scanCalls(lua, GUNWORKS_RECEIVERS)).not.toThrow();
  });

  it('emits nothing at all when the pack places nothing', () => {
    expect(emitDistribution(pack().project)).toBeNull();
  });

  it('does not turn a removal into an insertion', () => {
    const { project } = pack();
    const p = set(project, ['world', 'distribution'], [
      { op: 'removeEverywhere', tables: ['ArmyStorageGuns'], item: 'Base.AssaultRifle' },
    ]);
    expect(emitDistribution(p)).toBeNull();
  });
});

describe('translations', () => {
  const withNames = () => {
    const { project, fullType } = pack();
    return set(project, ['i18n', 'entries'], {
      ItemName: { [fullType]: { EN: 'AK 74' }, 'TestGuns.AK74Magazine': { EN: 'AK 74 Magazine' } },
    });
  };

  it('keys ItemName by the full type', () => {
    const json = fileOf(withNames(), 'Translate/EN/ItemName.json')!;
    expect(JSON.parse(json)).toEqual({
      'TestGuns.AK74': 'AK 74',
      'TestGuns.AK74Magazine': 'AK 74 Magazine',
    });
  });

  it('writes a language.txt beside it, or the folder is not a language', () => {
    expect(fileOf(withNames(), 'Translate/EN/language.txt')).toBe('VERSION = 1,\ntext = English,\n');
  });

  it('writes one file per language and skips languages with no strings', () => {
    let p = withNames();
    p = set(p, ['i18n', 'languages'], ['EN', 'FR']);
    const paths = planFiles(p).files.map((f) => f.path);
    expect(paths.some((x) => x.includes('Translate/EN/ItemName.json'))).toBe(true);
    expect(paths.some((x) => x.includes('Translate/FR/'))).toBe(false);
  });

  it('seeds from the display names the user already typed', () => {
    const { project, fullType } = pack();
    expect(itemNameEntries(project)[fullType]).toEqual({ EN: 'AK 74' });
  });

  it('names the language in its own language', () => {
    expect(emitLanguageFile('FR')).toContain('text = Français,');
  });
});

describe('sandbox options', () => {
  const opts = [
    { name: 'SpawnRate', type: 'double' as const, defaultValue: 1.0, min: 0.1, max: 5.0 },
    { name: 'EasyMode', type: 'boolean' as const, defaultValue: false },
  ];

  it('opens with VERSION and namespaces each option under the mod', () => {
    const out = emitSandboxOptions('TestGuns', opts)!;
    expect(out.startsWith('VERSION = 1,')).toBe(true);
    expect(out).toContain('option TestGuns.SpawnRate');
  });

  it('carries the bounds a numeric option needs', () => {
    const out = emitSandboxOptions('TestGuns', opts)!;
    expect(out).toContain('min = 0.1,');
    expect(out).toContain('max = 5,');
  });

  it('always names a translation and tooltip key', () => {
    const out = emitSandboxOptions('TestGuns', opts)!;
    expect(out).toContain('translation = TestGuns_SpawnRate,');
    expect(out).toContain('tooltip = TestGuns_SpawnRate_tooltip,');
  });

  it('emits nothing when the pack has no options', () => {
    expect(emitSandboxOptions('TestGuns', [])).toBeNull();
  });
});

describe('sound scripts', () => {
  const sounds = [{
    id: 'AK74Fire', category: 'Weapon',
    clips: [{ assetId: 'a1', volume: 0.8 }, { assetId: 'missing' }],
  }];

  it('names a media-relative file WITH its extension', () => {
    const out = emitSoundScript('TestGuns', sounds, (id) => (id === 'a1' ? 'media/sound/AK74Fire.ogg' : null))!;
    expect(out).toContain('file = media/sound/AK74Fire.ogg,');
    expect(out).toContain('volume = 0.8,');
  });

  it('drops a clip whose file is missing rather than writing a dangling path', () => {
    const out = emitSoundScript('TestGuns', sounds, (id) => (id === 'a1' ? 'media/sound/AK74Fire.ogg' : null))!;
    expect(out.match(/clip/g)).toHaveLength(1);
  });

  it('emits nothing when no clip resolves', () => {
    expect(emitSoundScript('TestGuns', sounds, () => null)).toBeNull();
  });
});

describe('the whole world pass', () => {
  it('is byte-identical across two exports of the same project', () => {
    const { project, fullType } = pack();
    let p = set(project, ['world', 'distribution'], [
      { op: 'insertMany', baseItem: 'x', chance: 1, tables: ['B', 'A'], items: [fullType, 'TestGuns.AK74Magazine'] },
    ]);
    p = set(p, ['i18n', 'entries'], { ItemName: itemNameEntries(p) });

    const once = planFiles(p).files.map((f) => `${f.path}:${dec.decode(f.bytes)}`).join('|');
    const twice = planFiles(structuredClone(p)).files.map((f) => `${f.path}:${dec.decode(f.bytes)}`).join('|');
    expect(once).toBe(twice);
  });
});
