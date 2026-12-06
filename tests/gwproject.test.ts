import { describe, expect, it } from 'vitest';
import { packGwProject, unpackGwProject } from '@core/model/gwproject';
import { emptyProject } from '@core/model/defaults';
import { makeZip } from '@core/io/zip';
import { serializeProject } from '@core/model/persist';

const enc = new TextEncoder();

describe('the .gwproject file', () => {
  const project = emptyProject({ modId: 'ColdWarRifles', name: 'Cold War Rifles' });

  it('round-trips the pack, its assets and the mod it writes to', () => {
    const tex = new Uint8Array([1, 2, 3, 4]), mesh = new Uint8Array([9, 8, 7]);
    const bytes = packGwProject(project, [
      { sha256: 'aaa', ext: 'png', bytes: tex },
      { sha256: 'bbb', ext: 'fbx', bytes: mesh },
      { sha256: 'aaa', ext: 'png', bytes: tex },
    ], { label: 'C:/Users/me/Zomboid/mods/ColdWarRifles', path: 'C:/Users/me/Zomboid/mods/ColdWarRifles' }, 1234);

    const opened = unpackGwProject(bytes);
    expect(opened.project.id).toBe(project.id);
    expect(opened.project.meta.modId).toBe('ColdWarRifles');
    expect(opened.target).toEqual({ label: 'C:/Users/me/Zomboid/mods/ColdWarRifles', path: 'C:/Users/me/Zomboid/mods/ColdWarRifles' });
    expect(opened.savedAt).toBe(1234);
    expect([...opened.assets.keys()].sort()).toEqual(['aaa', 'bbb']);
    expect([...opened.assets.get('bbb')!]).toEqual([9, 8, 7]);
  });

  it('opens without a target when none was chosen', () => {
    expect(unpackGwProject(packGwProject(project, [])).target).toBeNull();
  });

  it('still opens an older .gwpack, which has no manifest', () => {
    const legacy = makeZip([
      { name: 'project.json', bytes: enc.encode(serializeProject(project)) },
      { name: 'sources/ccc.png', bytes: new Uint8Array([5]) },
    ]);
    const opened = unpackGwProject(legacy);
    expect(opened.project.meta.name).toBe('Cold War Rifles');
    expect(opened.target).toBeNull();
    expect(opened.assets.has('ccc')).toBe(true);
  });

  it('refuses a file that is not a project', () => {
    expect(() => unpackGwProject(enc.encode('not a zip'))).toThrow(/isn't a Gunworks project/);
    expect(() => unpackGwProject(makeZip([{ name: 'readme.txt', bytes: enc.encode('hi') }]))).toThrow(/no project inside/);
  });
});
