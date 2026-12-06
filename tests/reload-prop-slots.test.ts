import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseXml, type XmlElement } from '@core/anim/xml';
import { placesAt, propItems, propLanes, propsAt } from '@core/anim/markers';
import { propRender } from '@core/anim/prop-render';
import { buildExternalIndex, type ScanSource } from '@core/import/external-index';
import { adoptMod, surveyMod } from '@core/import/adopt';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import type { WeaponPackProject } from '@core/model/project';
import type { ClipEvent } from '@core/model/project';

const MODS = process.env.PZ_MODS_SRC || 'C:/dev/mods';
const MUSKET = path.join(MODS, 'Gunsmithing/Contents/mods/Gunsmithing/42/media/AnimSets/player/actions/Musket1770_Load.xml');
const M4 = path.join(MODS, 'N-A-Guns/42.13/media/AnimSets/player/actions/M4ANIM_Load.xml');
const have = fs.existsSync(MUSKET) && fs.existsSync(M4);

const text = (el: XmlElement, tag: string): string | null =>
  el.children.find((c) => c.tag === tag)?.text ?? null;

function nodeEvents(file: string): ClipEvent[] {
  const root = parseXml(fs.readFileSync(file, 'utf8'));
  return root.children
    .filter((c) => c.tag === 'm_Events')
    .map((ev) => {
      const t = text(ev, 'm_Time');
      return {
        event: text(ev, 'm_EventName') ?? '',
        timePc: text(ev, 'm_TimePc') != null ? Number.parseFloat(text(ev, 'm_TimePc')!) : undefined,
        time: t === 'Start' || t === 'End' ? t : undefined,
        value: text(ev, 'm_ParameterValue') ?? '',
      } as ClipEvent;
    })
    .filter((e) => e.event);
}

const inPlace = (events: ClipEvent[], t: number, place: string): string[] =>
  [...placesAt(propLanes(events), t)].filter(([, p]) => p === place).map(([item]) => item).sort();

describe.skipIf(!have)("the musket's reload, as the framework runs it", () => {
  const events = () => nodeEvents(MUSKET);

  it('reads the five prop markers the pack ships', () => {
    const props = events().filter((e) => e.event.startsWith('gw'));
    expect(props.map((e) => `${e.event} ${e.timePc} ${e.value}`)).toEqual([
      'gwSetHandProp 0.065 Gunsmithing.PaperCartridge',
      'gwSetHandProp 0.182 Gunsmithing.MusketBall',
      'gwSetHandProp 0.222 ',
      'gwPartToHand 0.256 Gunsmithing.Musket1770_RamRod',
      'gwPartToGun 0.717 Gunsmithing.Musket1770_RamRod',
    ]);
  });

  it('the ball REPLACES the cartridge, because a hand holds one thing', () => {
    expect(inPlace(events(), 0.19, 'righthand')).toEqual(['Gunsmithing.MusketBall']);
  });

  it('the cartridge is gone from the moment the ball arrives', () => {
    expect(inPlace(events(), 0.1, 'righthand')).toEqual(['Gunsmithing.PaperCartridge']);
    expect(inPlace(events(), 0.5, 'righthand')).toEqual([]);
    expect(inPlace(events(), 1, 'righthand')).toEqual([]);
  });

  it('the ramrod rides the OFF hand, and nothing rides it with the ramrod', () => {
    expect(inPlace(events(), 0.3, 'offhand')).toEqual(['Gunsmithing.Musket1770_RamRod']);
    expect(inPlace(events(), 0.3, 'righthand')).toEqual([]);
  });

  it('the ramrod goes back on the gun and the off hand empties', () => {
    expect(inPlace(events(), 0.8, 'gun')).toEqual(['Gunsmithing.Musket1770_RamRod']);
    expect(inPlace(events(), 0.8, 'offhand')).toEqual([]);
  });

  it('never puts two things in one hand, at any frame', () => {
    const e = events();
    for (let i = 0; i <= 100; i++) {
      const t = i / 100;
      expect(inPlace(e, t, 'offhand').length, `two props in the off hand at ${t}`).toBeLessThanOrEqual(1);
      expect(inPlace(e, t, 'righthand').length, `two props in the right hand at ${t}`).toBeLessThanOrEqual(1);
    }
  });
});

describe.skipIf(!have)("the M4's magazine, which is the ordinary case", () => {
  const events = () => nodeEvents(M4);

  it('is hidden, then in the off hand, then on the gun', () => {
    const MAG = 'NA.STANAG_MAG_ATTACHMENT';
    expect(inPlace(events(), 0.1, 'offhand')).toEqual([]);
    expect(inPlace(events(), 0.4, 'offhand')).toEqual([MAG]);
    expect(inPlace(events(), 0.6, 'gun')).toEqual([MAG]);
    expect(inPlace(events(), 0.6, 'offhand')).toEqual([]);
  });
});

function fsSource(root: string, opts: Partial<ScanSource> = {}): ScanSource {
  return {
    id: opts.id ?? root, isMod: true, modId: opts.modId, modName: opts.modName,
    async listDir(relDir) {
      try {
        return fs.readdirSync(path.join(root, relDir), { withFileTypes: true })
          .map((e) => ({ name: e.name, kind: e.isDirectory() ? 'dir' as const : 'file' as const }));
      } catch { return []; }
    },
    async readText(relPath) { return fs.readFileSync(path.join(root, relPath), 'utf8'); },
  };
}

const PACK = path.join(MODS, 'Gunsmithing/Contents/mods/Gunsmithing');
const packRoots = ['42', 'common'].map((d) => path.join(PACK, d)).filter((d) => fs.existsSync(path.join(d, 'media')));

describe.runIf(have && packRoots.length)('the props the preview has to draw, on the real pack', () => {
  async function adopted() {
    const idx = await buildExternalIndex(
      packRoots.map((r, i) => fsSource(r, { id: `gs:${i}`, modId: 'Gunsmithing', modName: 'Gunsmithing' })),
      { keepProps: true, skipAnimSets: true },
    );
    const survey = surveyMod(idx, { modId: 'Gunsmithing', name: 'Gunsmithing' });
    return adoptMod({ index: idx, survey, picks: survey.guns.map((g) => g.fullType), layout: {} }).project;
  }

  it('draws the ramrod from the model the game would use', async () => {
    const project = await adopted();
    const r = propRender(project, 'Gunsmithing.Musket1770', 'Gunsmithing.Musket1770_RamRod');
    expect(r, 'the preview cannot draw a part the pack ships').toBeTruthy();
    expect(r!.modelId).toBe('Musket1770_RamRod');
    expect(r!.via).toBe('staticModel');
    expect(project.assets.records[r!.model.meshAssetId]).toBeTruthy();
  }, 120_000);

  it('puts the ramrod back on the gun at the mount the gun declares, not at its origin', async () => {
    const project = await adopted();
    const mount = propRender(project, 'Gunsmithing.Musket1770', 'Gunsmithing.Musket1770_RamRod')!.gun;
    expect(mount, 'the ramrod has no mount on the musket').toBeTruthy();
    expect(mount!.parent, 'the gun model has no RamRod attachment').toBeTruthy();
    expect(mount!.parent!.offset.some((n) => n !== 0), 'the mount is at the gun origin').toBe(true);
  }, 120_000);

  it('says nothing rather than guessing for a prop the pack does not contain', async () => {
    const project = await adopted();
    expect(propRender(project, 'Gunsmithing.Musket1770', 'Gunsmithing.PaperCartridge')).toBeNull();
    expect(propRender(project, 'Gunsmithing.Musket1770', 'OtherMod.Whatever')).toBeNull();
  }, 120_000);
});

function packWith(item: Partial<{ staticModel: string; worldStaticModel: string; tags: string[] }>, modelId = 'MagModel') {
  let p: WeaponPackProject = emptyProject({ modId: 'TestGuns', name: 'Test Guns', author: 'me' });
  const g = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'AK 74' });
  p = applyPatch(p, addGunPatch(g, p)).next;
  p = applyPatch(p, setPath('t', ['scripts', 'models', modelId], {
    id: modelId, meshAssetId: 'mesh1', scale: 1, isStatic: true,
    attachments: {
      Bip01_Prop2: { offset: [0.01, 0, 0], rotate: [0, 90, 0] },
      GunworksReloadHand: { offset: [0, 0.02, 0], rotate: [0, 0, 45] },
    },
  })).next;
  p = applyPatch(p, setPath('t', ['scripts', 'items', 'TestGuns.Prop'], {
    id: 'TestGuns.Prop', module: 'TestGuns', name: 'Prop', kind: 'magazine',
    displayName: 'Prop', icon: null, weight: 0.1, tags: item.tags ?? [], raw: {},
    staticModel: item.staticModel, worldStaticModel: item.worldStaticModel,
  })).next;
  return { project: p, gun: g.fullType };
}

describe('which model a prop is drawn with', () => {
  it('uses StaticModel, which is what the game attaches', () => {
    const { project, gun } = packWith({ staticModel: 'MagModel' });
    const r = propRender(project, gun, 'TestGuns.Prop')!;
    expect(r.modelId).toBe('MagModel');
    expect(r.via).toBe('staticModel');
  });

  it('falls back to the ground model, because one model is better than none', () => {
    const { project, gun } = packWith({ worldStaticModel: 'MagModel' });
    expect(propRender(project, gun, 'TestGuns.Prop')!.via).toBe('worldStaticModel');
  });

  it('prefers the ground model when the item is tagged to use it', () => {
    const { project, gun } = packWith({
      staticModel: 'Missing', worldStaticModel: 'MagModel', tags: ['base:UseWorldStaticModel'],
    });
    expect(propRender(project, gun, 'TestGuns.Prop')!.via).toBe('worldStaticModel');
  });

  it('resolves a model named with its module as well as without', () => {
    const { project, gun } = packWith({ staticModel: 'TestGuns.MagModel' });
    expect(propRender(project, gun, 'TestGuns.Prop')!.modelId).toBe('MagModel');
  });

  it('has nothing to draw when the pack gives the prop no model at all', () => {
    const { project, gun } = packWith({});
    expect(propRender(project, gun, 'TestGuns.Prop')).toBeNull();
  });

  it('carries the prop model own attachment for each hand', () => {
    const { project, gun } = packWith({ staticModel: 'MagModel' });
    const r = propRender(project, gun, 'TestGuns.Prop')!;
    expect(r.hand.offhand!.rotate).toEqual([0, 90, 0]);
    expect(r.hand.righthand!.offset).toEqual([0, 0.02, 0]);
  });
});

describe.skipIf(!have)('what the viewport is told to show', () => {
  it('names one prop per occupied slot, and the item rather than the mount', () => {
    const at = (t: number) => propsAt(nodeEvents(MUSKET), t).map((s) => `${s.place}:${s.item}`).sort();
    expect(at(0.1)).toEqual(['gun:Gunsmithing.Musket1770_RamRod', 'righthand:Gunsmithing.PaperCartridge']);
    expect(at(0.19)).toEqual(['gun:Gunsmithing.Musket1770_RamRod', 'righthand:Gunsmithing.MusketBall']);
    expect(at(0.3)).toEqual(['offhand:Gunsmithing.Musket1770_RamRod']);
    expect(at(0.8)).toEqual(['gun:Gunsmithing.Musket1770_RamRod']);
  });

  it('a gwSetPart mount names the item swapped in, which changes during the reload', () => {
    const events: ClipEvent[] = [
      { event: 'gwSetPart', timePc: 0.287, value: 'GunsmithingTrapDoor=Gunsmithing.1875Gun_TrapDoorOpen' },
      { event: 'gwSetPart', timePc: 0.794, value: 'GunsmithingTrapDoor=Gunsmithing.1875Gun_TrapDoorClosed' },
    ];
    expect(propItems(events)).toEqual([
      'Gunsmithing.1875Gun_TrapDoorClosed', 'Gunsmithing.1875Gun_TrapDoorOpen',
    ]);
    expect(propsAt(events, 0.5).map((s) => s.item)).toEqual(['Gunsmithing.1875Gun_TrapDoorOpen']);
    expect(propsAt(events, 0.9).map((s) => s.item)).toEqual(['Gunsmithing.1875Gun_TrapDoorClosed']);
    expect(propsAt(events, 0.1)).toEqual([]);
  });
});
