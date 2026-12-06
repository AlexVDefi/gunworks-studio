import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GUN_TYPE_RECIPES } from '../core/model/recipes';

describe('gun type icons', () => {
  it('has a game icon for every gun type in the Add a gun picker', () => {
    const dir = path.join(__dirname, '../src/assets/gun-types');
    const missing = GUN_TYPE_RECIPES.map((r) => r.id).filter((id) => !fs.existsSync(path.join(dir, `${id}.png`)));
    expect(missing).toEqual([]);
  });
});
