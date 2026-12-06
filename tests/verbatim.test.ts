import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { verbatimBlocks } from '@core/scripts/verbatim';

const RECIPES = 'C:/dev/ZomboidDecompiler/mods/Gunsmithing/common/media/scripts/GunSmithing_Recipes.txt';

describe('keeping unmodelled script blocks verbatim', () => {
  it('takes every block but items and models, exactly as written', () => {
    const src = [
      'module Mod',
      '{',
      '    /* a { brace in a comment */',
      '    item Gun { DisplayName = Gun, }',
      '    craftRecipe Make_Gun',
      '    {',
      '        inputs',
      '        {',
      '            item 1 tags[base:hammer;base:clubhammer] mode:keep flags[MayDegradeLight],',
      '        }',
      '    }',
      '    model Gun { mesh = a, }',
      '    fixing Fix Gun { Require : Mod.Gun, }',
      '}',
    ].join('\r\n');
    const blocks = verbatimBlocks(src);
    expect(blocks.map((b) => `${b.type}:${b.name}`)).toEqual(['craftRecipe:Make_Gun', 'fixing:Fix Gun']);
    expect(blocks[0].text).toBe([
      '    craftRecipe Make_Gun',
      '    {',
      '        inputs',
      '        {',
      '            item 1 tags[base:hammer;base:clubhammer] mode:keep flags[MayDegradeLight],',
      '        }',
      '    }',
    ].join('\n'));
    expect(blocks[0].module).toBe('Mod');
  });

  it.skipIf(!fs.existsSync(RECIPES))('reads all 45 Gunsmithing recipes', () => {
    const blocks = verbatimBlocks(fs.readFileSync(RECIPES, 'utf8'));
    expect(blocks).toHaveLength(45);
    expect(blocks.every((b) => b.type === 'craftRecipe' && b.text.trimStart().startsWith('craftRecipe'))).toBe(true);
    expect(new Set(blocks.map((b) => b.name)).size).toBe(45);
  });
});
