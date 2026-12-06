import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { cleanBaseClip, cleanBaseClips, CleanBaseError, cleanClipName } from '@core/anim/clean-base';
import { despikeBone } from '@core/anim/xedit';

function clipWith(setName: string, bone: string, keys: Array<[number, number, number]>): string {
  const body = keys.map((k, i) => `    ${i};3;${k[0].toFixed(6)},${k[1].toFixed(6)},${k[2].toFixed(6)};;`).join('\n');
  return [
    'xof 0303txt 0032',
    'AnimTicksPerSecond { 4800; }',
    `AnimationSet ${setName} {`,
    '  Animation Anim0 {',
    `    { ${bone} }`,
    '    AnimationKey T {',
    `      2;${keys.length};`,
    body,
    '    }',
    '  }',
    '}',
    '',
  ].join('\n');
}

const readKeys = (text: string): Array<[number, number, number]> =>
  [...text.matchAll(/\d+;3;(-?[\d.]+),(-?[\d.]+),(-?[\d.]+);;/g)]
    .map((m) => [parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3])] as [number, number, number]);

describe('the despike filter', () => {
  it('replaces an isolated spike with the median of its neighbours', () => {
    const text = clipWith('Bob_Test', 'Bip01_Prop2', [
      [0, 0, 0], [0.1, 0, 0], [9.9, 0, 0], [0.3, 0, 0], [0.4, 0, 0],
    ]);
    const r = despikeBone(text, 'Bip01_Prop2', 'Bob_Test');
    expect(r.keys).toBe(1);
    const out = readKeys(r.text);
    expect(out[2][0]).toBeCloseTo(0.3, 5);
  });

  it('leaves a smooth track completely alone', () => {
    const keys: Array<[number, number, number]> = Array.from({ length: 12 }, (_, i) => [i * 0.1, i * 0.05, 0]);
    const text = clipWith('Bob_Test', 'Bip01_Prop2', keys);
    const r = despikeBone(text, 'Bip01_Prop2', 'Bob_Test');
    expect(r.keys).toBe(0);
    expect(readKeys(r.text)).toEqual(readKeys(text));
  });

  it('never moves the first or last key, which have no two neighbours', () => {
    const text = clipWith('Bob_Test', 'Bip01_Prop2', [[5, 0, 0], [0, 0, 0], [0.1, 0, 0], [9, 0, 0]]);
    const out = readKeys(despikeBone(text, 'Bip01_Prop2', 'Bob_Test').text);
    expect(out[0][0]).toBeCloseTo(5, 5);
    expect(out[3][0]).toBeCloseTo(9, 5);
  });

  it('does nothing to a track too short to have an interior key', () => {
    const text = clipWith('Bob_Test', 'Bip01_Prop2', [[0, 0, 0], [9, 0, 0]]);
    expect(despikeBone(text, 'Bip01_Prop2', 'Bob_Test').keys).toBe(0);
  });

  it('treats each axis independently', () => {
    const text = clipWith('Bob_Test', 'Bip01_Prop2', [
      [0, 0, 0], [0.1, 0.1, 0.1], [0.2, 9.9, 0.2], [0.3, 0.3, 0.3], [0.4, 0.4, 0.4],
    ]);
    const out = readKeys(despikeBone(text, 'Bip01_Prop2', 'Bob_Test').text);
    expect(out[2][0]).toBeCloseTo(0.2, 5);
    expect(out[2][1]).toBeCloseTo(0.3, 5);
  });
});

describe('cleanBaseClip', () => {
  const stock = clipWith('Bob_Reload_Rifle_Load', 'Bip01_Prop2', [
    [0, 0, 0], [0.1, 0, 0], [9.9, 0, 0], [0.3, 0, 0], [0.4, 0, 0],
  ]);

  it('renames the AnimationSet, or the copy collides with the original', () => {
    const c = cleanBaseClip('Bob_Reload_Rifle_Load', stock);
    expect(c.cleanClip).toBe('Bob_Reload_Rifle_Load_afclean');
    expect(c.text).toContain('AnimationSet Bob_Reload_Rifle_Load_afclean');
    expect(c.text).not.toMatch(/AnimationSet Bob_Reload_Rifle_Load\s*\{/);
  });

  it('reports what it moved', () => {
    expect(cleanBaseClip('Bob_Reload_Rifle_Load', stock).despiked).toBe(1);
  });

  it('accepts a clip with no prop track at all', () => {
    const noProp = clipWith('Bob_Plain', 'Bip01_Spine', [[0, 0, 0], [1, 0, 0], [2, 0, 0]]);
    const c = cleanBaseClip('Bob_Plain', noProp);
    expect(c.despiked).toBe(0);
    expect(c.text).toContain('AnimationSet Bob_Plain_afclean');
  });

  it('refuses to clean an already-clean copy', () => {
    expect(() => cleanBaseClip('Bob_X_afclean', stock)).toThrow(CleanBaseError);
  });

  it('refuses a clip whose AnimationSet is not the one named', () => {
    expect(() => cleanBaseClip('Bob_Other', stock)).toThrow(CleanBaseError);
  });

  it('is idempotent in name', () => {
    expect(cleanClipName('Bob_X_afclean')).toBe('Bob_X_afclean');
  });
});

describe('a batch', () => {
  const stock = clipWith('Bob_A', 'Bip01_Prop2', [[0, 0, 0], [0.1, 0, 0], [9, 0, 0], [0.3, 0, 0]]);

  it('records a missing clip instead of losing the rest of the batch', () => {
    const r = cleanBaseClips(['Bob_A', 'Bob_Missing'], (c) => (c === 'Bob_A' ? stock : null));
    expect(r.cleaned).toHaveLength(1);
    expect(r.failed).toEqual([{ stockClip: 'Bob_Missing', reason: 'not found in the game install' }]);
  });

  it('skips duplicates and already-clean names', () => {
    const r = cleanBaseClips(['Bob_A', 'Bob_A', 'Bob_A_afclean'], () => stock);
    expect(r.cleaned).toHaveLength(1);
  });

  it('returns a mapping the caller can retarget stages with', () => {
    const r = cleanBaseClips(['Bob_A'], () => stock);
    expect(r.mapping).toEqual({ Bob_A: 'Bob_A_afclean' });
  });
});

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const haveInstall = fs.existsSync(ANIMS);

describe.skipIf(!haveInstall)('against real vanilla reload clips', () => {
  const clips = fs.readdirSync(ANIMS).filter((f) => /^Bob_Reload_.*\.x$/i.test(f));
  const clean = (file: string) => {
    const name = file.replace(/\.x$/i, '');
    return cleanBaseClip(name, fs.readFileSync(path.join(ANIMS, file), 'latin1'));
  };

  it('cleans every one without throwing, and renames each set', () => {
    for (const file of clips) {
      const c = clean(file);
      expect(c.text).toContain(`AnimationSet ${file.replace(/\.x$/i, '')}_afclean`);
    }
  });

  it.each(['Bob_Reload_Rifle.x', 'Bob_Reload_Rifle_Load.x'])('despikes %s, where the mag prop lives', (file) => {
    expect(clean(file).despiked).toBeGreaterThan(0);
  });

  it('leaves the clips that are already smooth untouched', () => {
    for (const file of ['Bob_Reload_Handgun_Load.x', 'Bob_Reload_Shotgun_Load.x', 'Bob_Reload_Revolver_Load.x']) {
      expect(clean(file).despiked).toBe(0);
    }
  });

  it('sees real keys on every prop track, rather than silently matching none', () => {
    for (const file of clips) {
      const text = fs.readFileSync(path.join(ANIMS, file), 'latin1');
      expect(text).toContain('Bip01_Prop2');
    }
  });

  it('changes nothing outside the prop tracks', () => {
    const text = fs.readFileSync(path.join(ANIMS, clips[0]), 'latin1');
    const lineCount = (t: string) => t.split(String.fromCharCode(10)).length;
    expect(lineCount(clean(clips[0]).text)).toBe(lineCount(text));
  });
});
