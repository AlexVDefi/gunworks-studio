import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildExternalIndex, type ScanSource } from '@core/import/external-index';
import { adoptMod, assetRefs, surveyMod, type ResolvedAssets } from '@core/import/adopt';
import { validate } from '@core/validate/rules';
import { planFiles } from '@core/emit/plan';
import { isWeapon, type AssetRecord } from '@core/model/project';

function fsSource(root: string, id: string, modId: string): ScanSource & { readBytes(rel: string): Promise<Uint8Array> } {
  return {
    id, isMod: true, modId, modName: modId,
    async listDir(relDir) {
      try {
        return fs.readdirSync(path.join(root, relDir), { withFileTypes: true })
          .map((e) => ({ name: e.name, kind: e.isDirectory() ? 'dir' as const : 'file' as const }));
      } catch { return []; }
    },
    async readText(rel) { return fs.readFileSync(path.join(root, rel), 'utf8'); },
    async readBytes(rel) { return new Uint8Array(fs.readFileSync(path.join(root, rel))); },
  };
}

function roots(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const versions = fs.readdirSync(dir).filter((e) => /^\d+(\.\d+)*$/.test(e)).sort().reverse();
  return [...versions, 'common'].map((s) => path.join(dir, s)).filter((d) => fs.existsSync(path.join(d, 'media')));
}

async function adopt(dir: string, modId: string, picks: string[]) {
  const sources = roots(dir).map((r, i) => fsSource(r, `${modId}:${i}`, modId));
  const idx = await buildExternalIndex(sources, { keepProps: true, runRegistrations: true });
  const survey = surveyMod(idx, { modId, name: modId });
  const clips: NonNullable<ResolvedAssets['clips']> = {};
  for (const c of assetRefs(idx, picks).clips) {
    const record: AssetRecord = { id: `clip-${c.animName}`, kind: 'clip', name: c.animName, fileName: `${c.animName}.${c.format}`, sha256: c.animName, bytes: 1, origin: 'imported' };
    clips[c.animName.toLowerCase()] = { record, seconds: 2, sourceAnimName: c.animName };
  }
  return adoptMod({ index: idx, survey, picks, layout: {}, assets: { meshes: {}, textures: {}, icons: {}, clips } });
}

const GUNSMITHING = 'C:/dev/ZomboidDecompiler/mods/Gunsmithing';
const NAGUNS = 'c:/dev/mods/N-A-Guns';

describe.runIf(roots(GUNSMITHING).length)('importing a mod that registers its own reloads', () => {
  it('brings the reload in whole: profile, part state, clip and markers', async () => {
    const { project, notes } = await adopt(GUNSMITHING, 'Gunsmithing', ['Gunsmithing.KentuckyRifle', 'Gunsmithing.DoubleBarrelFlintlockShotgun']);
    expect(notes.join(' ')).toMatch(/KentuckyRifle: the mod times its load step at [\d.]+s but the animation runs 2s/);
    const rifle = project.gunworks.weapons['Gunsmithing.KentuckyRifle'].reload[0];
    expect(rifle).toMatchObject({ animId: 'Musket1770', archetype: 'boltactionnomag' });
    expect(rifle.partState?.ensure).toEqual(['Gunsmithing.Musket1770_RamRod']);
    expect(rifle.partState?.ammoParts?.[0]).toMatchObject({ partType: 'GunsmithingFlint' });
    expect(rifle.stages.load?.clipLength).toBe(2);

    const clip = project.anims.clips[rifle.stages.load!.clipId];
    expect(clip.animName).toBe('Bob_MusketReload');
    expect(clip.source).toMatchObject({
      kind: 'baseDelta', baseClip: 'Bob_MusketReload', baseFrom: 'authored', authored: { format: 'glb', propFix: false },
    });
    expect(clip.events.filter((e) => e.event === 'gwPartToHand').map((e) => e.value)).toEqual(['Gunsmithing.Musket1770_RamRod']);

    const shotgun = project.gunworks.weapons['Gunsmithing.DoubleBarrelFlintlockShotgun'].reload[0];
    expect(shotgun).toMatchObject({ animId: 'FlintlockShotgun', archetype: 'doublebarrel', autoRack: false });

    expect(project.scripts.items['Gunsmithing.PaperCartridge']).toBeDefined();
    expect(project.scripts.items['Gunsmithing.MusketBall']).toBeDefined();
    expect(project.scripts.items['Gunsmithing.Musket1770_RamRod']).toBeDefined();
    expect(validate(project).filter((f) => f.rule === 'ANIM003').map((f) => f.detail)).toEqual([]);
    expect(validate(project).filter((f) => f.severity === 'blocker').map((f) => f.detail)).toEqual([]);
    const node = planFiles(project).files.find((f) => f.path.endsWith('/Musket1770_Load.xml'));
    const xml = new TextDecoder().decode(node!.bytes);
    expect(xml).toContain('<m_AnimName>Bob_MusketReload</m_AnimName>');
    expect(xml).toContain('Musket1770');
    expect(xml).toContain('gwPartToHand');
  }, 120_000);
});

describe.runIf(roots(NAGUNS).length)('importing a mod whose reload clips were never wired up', () => {
  it('turns them into an editable reload on the gun they are named after', async () => {
    const { project, notes } = await adopt(NAGUNS, 'N-A-Guns', ['NA.G36C']);
    const g36 = project.gunworks.weapons['NA.G36C'].reload[0];
    expect(Object.keys(g36.stages).sort()).toEqual(['load', 'loadShort', 'rack', 'unload']);
    const load = project.anims.clips[g36.stages.load!.clipId];
    expect(load.animName).toBe('Bob_NAG36C_Load');
    expect(load.source).toMatchObject({ kind: 'baseDelta', baseClip: 'Bob_NAG36C_Load', baseFrom: 'mod' });
    expect(g36.style).toBe('attachments');
    expect(notes.join(' ')).toMatch(/never set up its reload animations/);
    expect(isWeapon(project.scripts.items['NA.G36C'])).toBe(true);
  }, 120_000);
});
