import { describe, expect, it } from 'vitest';
import {
  ProjectLoadError, emptyManifest, parseManifest, parseProject, serializeManifest,
  serializeProject,
} from '@core/model/persist';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch } from '@core/model/patch';
import { makeZip, readZip } from '@core/io/zip';
import { SCHEMA_VERSION } from '@core/model/project';

function packWithGun() {
  const p = emptyProject({ modId: 'TestGuns', name: 'Test Guns', author: 'me' });
  const g = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'AK 74' });
  return applyPatch(p, addGunPatch(g, p)).next;
}

describe('project serialization', () => {
  it('round-trips a project with a gun in it', () => {
    const p = packWithGun();
    const back = parseProject(serializeProject(p));
    expect(back.meta.modId).toBe('TestGuns');
    expect(Object.keys(back.scripts.items)).toEqual(Object.keys(p.scripts.items));
    expect(back.gunworks.weapons['TestGuns.AK74'].reload[0].archetype).toBe('magazine');
    expect(back.recipeDefaults['TestGuns.AK74'].recipeId).toBe('assault-rifle');
  });

  it('never writes the rebuilt external index', () => {
    const p = packWithGun();
    p.external = { ...p.external, ammoTypes: [{ id: 'should.not.persist', item: 'X.Y' }] };
    expect(serializeProject(p)).not.toContain('should.not.persist');
    expect(parseProject(serializeProject(p)).external.ammoTypes).toEqual([]);
  });

  it('sorts keys so the same state always serializes byte-identically', () => {
    const a = emptyProject({ modId: 'M', name: 'M' });
    const b = emptyProject({ modId: 'M', name: 'M' });
    b.id = a.id;
    a.gunworks.speedLoaders = { alpha: ['x'], beta: ['y'] };
    b.gunworks.speedLoaders = { beta: ['y'], alpha: ['x'] };
    expect(serializeProject(a)).toBe(serializeProject(b));
  });

  it('rejects a file from a newer app version with a useful message', () => {
    const p = emptyProject({ modId: 'M', name: 'M' });
    const future = JSON.parse(serializeProject(p));
    future.schemaVersion = SCHEMA_VERSION + 5;
    expect(() => parseProject(JSON.stringify(future))).toThrow(ProjectLoadError);
    expect(() => parseProject(JSON.stringify(future))).toThrow(/newer version/i);
  });

  it('rejects non-projects and malformed json by name', () => {
    expect(() => parseProject('{ not json')).toThrow(/isn't valid JSON/i);
    expect(() => parseProject('{}')).toThrow(/isn't a PZ Gunworks Studio project/i);
    expect(() => parseProject('null')).toThrow(ProjectLoadError);
  });

  it('hydrates a sparse file so the rest of the app can assume a whole shape', () => {
    const back = parseProject(JSON.stringify({ schemaVersion: 1, id: 'p', meta: { modId: 'X' } }));
    expect(back.gunworks.weapons).toEqual({});
    expect(back.gunworks.bayonets.mountable).toEqual({});
    expect(back.gunworks.underbarrels).toEqual([]);
    expect(back.scripts.registries.ammoTypes).toEqual([]);
    expect(back.anims.clips).toEqual({});
    expect(back.i18n.languages).toEqual(['EN']);
  });
});

describe('ownership manifest', () => {
  it('round-trips', () => {
    const m = emptyManifest('p1');
    m.files['42.13/mod.info'] = { sha256: 'abc', generator: 'meta/modinfo', marked: false };
    const back = parseManifest(serializeManifest(m), 'p1');
    expect(back.files['42.13/mod.info'].generator).toBe('meta/modinfo');
  });

  it('treats a corrupt manifest as empty rather than throwing', () => {
    const back = parseManifest('{{{ corrupt', 'p1');
    expect(back.files).toEqual({});
    expect(back.projectId).toBe('p1');
  });
});

describe('zip round-trip', () => {
  it('reads back what it wrote', () => {
    const enc = new TextEncoder();
    const files = [
      { name: 'project.json', bytes: enc.encode('{"a":1}') },
      { name: 'sources/deadbeef.x', bytes: enc.encode('xof 0303txt 0032\r\nline\r\n') },
    ];
    const entries = readZip(makeZip(files));
    expect(entries.map((e) => e.name)).toEqual(['project.json', 'sources/deadbeef.x']);
    expect(new TextDecoder().decode(entries[1].bytes)).toContain('\r\n');
  });

  it('preserves bytes exactly, including CRLF', () => {
    const bytes = new Uint8Array([0x78, 0x6f, 0x66, 0x0d, 0x0a, 0x00, 0xff, 0x0d, 0x0a]);
    const [entry] = readZip(makeZip([{ name: 'a.x', bytes }]));
    expect([...entry.bytes]).toEqual([...bytes]);
  });

  it('handles an empty archive', () => {
    expect(readZip(makeZip([]))).toEqual([]);
  });

  it('rejects a compressed archive by name instead of returning garbage', () => {
    const zip = makeZip([{ name: 'a.txt', bytes: new TextEncoder().encode('hello') }]);
    const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    let eocd = -1;
    for (let i = zip.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    const cd = dv.getUint32(eocd + 16, true);
    dv.setUint16(cd + 10, 8, true);
    expect(() => readZip(zip)).toThrow(/compressed/i);
  });
});
