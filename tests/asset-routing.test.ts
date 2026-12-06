import { describe, expect, it } from 'vitest';
import { planDrop, slotOf } from '../core/model/asset-routing';

const nameAt = (names: string[], i: number | null) => (i == null ? null : names[i]);

describe('slotOf', () => {
  it('knows the model formats the app accepts', () => {
    for (const n of ['gun.x', 'gun.fbx', 'gun.glb', 'gun.gltf', 'GUN.GLB']) expect(slotOf(n)).toBe('mesh');
  });
  it('knows the texture formats', () => {
    for (const n of ['gun.png', 'gun.jpg', 'gun.jpeg', 'GUN.PNG']) expect(slotOf(n)).toBe('texture');
  });
  it('rejects everything else rather than guessing', () => {
    for (const n of ['gun.txt', 'gun.blend', 'readme', 'gun.']) expect(slotOf(n)).toBeNull();
  });
});

describe('planDrop', () => {
  it('routes the obvious pair', () => {
    const names = ['ak74.glb', 'ak74.png'];
    const p = planDrop(names);
    expect(nameAt(names, p.mesh)).toBe('ak74.glb');
    expect(nameAt(names, p.texture)).toBe('ak74.png');
    expect(p.extra).toEqual([]);
    expect(p.ignored).toEqual([]);
  });

  it('does not care what order they were dropped in', () => {
    const names = ['ak74.png', 'ak74.glb'];
    const p = planDrop(names);
    expect(nameAt(names, p.mesh)).toBe('ak74.glb');
    expect(nameAt(names, p.texture)).toBe('ak74.png');
  });

  it('prefers the texture whose name matches the model', () => {
    const names = ['ak74.glb', 'palette.png', 'ak74.png'];
    const p = planDrop(names);
    expect(nameAt(names, p.texture)).toBe('ak74.png');
    expect(p.extra.map((i) => names[i])).toEqual(['palette.png']);
  });

  it('ranks a normal map LAST, but still takes it when it is all there is', () => {
    expect(nameAt(['gun_normal.png'], planDrop(['gun_normal.png']).texture)).toBe('gun_normal.png');
    const names = ['gun_normal.png', 'gun.png'];
    expect(nameAt(names, planDrop(names).texture)).toBe('gun.png');
  });

  it('recognises the usual secondary-map suffixes', () => {
    for (const sec of ['n_spec.png', 'n_roughness.png', 'n_ao.png', 'n-metallic.png', 'n_emissive.png']) {
      const names = [sec, 'n.png'];
      expect(nameAt(names, planDrop(names).texture)).toBe('n.png');
    }
  });

  it('prefers the model matching a gun that already has one', () => {
    const names = ['spare.glb', 'ak74.glb'];
    expect(nameAt(names, planDrop(names, 'ak74.x').mesh)).toBe('ak74.glb');
    expect(nameAt(names, planDrop(names).mesh)).toBe('spare.glb');
  });

  it('separates files it cannot use from ones it simply did not pick', () => {
    const names = ['ak74.glb', 'ak74.png', 'spare.glb', 'notes.txt'];
    const p = planDrop(names);
    expect(p.extra.map((i) => names[i])).toEqual(['spare.glb']);
    expect(p.ignored.map((i) => names[i])).toEqual(['notes.txt']);
  });

  it('handles a drop with only one useful kind in it', () => {
    const onlyTex = planDrop(['skin.png']);
    expect(onlyTex.mesh).toBeNull();
    expect(nameAt(['skin.png'], onlyTex.texture)).toBe('skin.png');

    const onlyMesh = planDrop(['gun.fbx']);
    expect(nameAt(['gun.fbx'], onlyMesh.mesh)).toBe('gun.fbx');
    expect(onlyMesh.texture).toBeNull();
  });

  it('handles an empty drop and a drop of nothing usable', () => {
    expect(planDrop([])).toEqual({ mesh: null, texture: null, extra: [], ignored: [] });
    const p = planDrop(['a.txt', 'b.blend']);
    expect(p.mesh).toBeNull();
    expect(p.texture).toBeNull();
    expect(p.ignored).toEqual([0, 1]);
  });

  it('matches on the base name when a drop carries folder paths', () => {
    const names = ['ak74/mesh/ak74.glb', 'ak74/textures/ak74.png', 'ak74/textures/other.png'];
    const p = planDrop(names);
    expect(nameAt(names, p.mesh)).toBe('ak74/mesh/ak74.glb');
    expect(nameAt(names, p.texture)).toBe('ak74/textures/ak74.png');
  });
});
