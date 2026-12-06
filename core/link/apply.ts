import type { Op, Patch } from '../model/patch';
import type { AssetRecord, ClipDef, ClipEvent, ItemDef, LinkRecord, ModelScriptDef, WeaponPackProject } from '../model/project';
import { isWeapon } from '../model/project';
import { actionModelOps, openModelSlot } from '../model/open-model';
import { borrowModelPatch, type ModelEntry } from '../browse/model-catalogue';
import { findModel } from '../anim/prop-render';
import { atEdge } from '../anim/node-emit';
import { PLACE_ATTACHMENT } from '../anim/markers';
import type { LinkEvent, LinkModelPick, LinkResult, LinkResultClip, LinkSetup } from './contract';
import type { SentBase } from './job';

export interface ReturnedClip {
  clip: LinkResultClip; record: AssetRecord; base: SentBase; baseRecord: AssetRecord | null;
  create?: { clipId: string; animName: string; gripClip: string; setId: string };
}

export interface AppliedResult { patch: Patch; applied: string[]; skipped: Array<{ key: string; why: string }> }

const fromLinkEvents = (events: LinkEvent[], open: string | null): ClipEvent[] =>
  events.map((e) => {
    const value = open && e.event === 'changeWeaponSprite' && e.value && e.value !== 'original' ? open : e.value;
    return atEdge({ event: e.event, timePc: Math.min(1, Math.max(0, e.timePc)), ...(value !== undefined ? { value } : {}) });
  });

const pickEntry = (pick: LinkModelPick): ModelEntry => {
  const [mesh, subMesh] = pick.mesh.split('|').map((s) => s.trim());
  return {
    key: '', fullType: '', module: '', name: pick.name, mesh, ...(subMesh ? { subMesh } : {}), ...(pick.texture ? { texture: pick.texture } : {}),
    scale: pick.scale ?? 1, isStatic: true, attachments: {}, folder: '', use: 'other' as ModelEntry['use'], source: 'Survivor Studio', isMod: false, usedBy: [],
  };
};

function setupOps(p: WeaponPackProject, fullType: string, setup: LinkSetup | undefined): { ops: Op[]; open: string | null; skipped: Array<{ key: string; why: string }> } {
  const ops: Op[] = [];
  const skipped: Array<{ key: string; why: string }> = [];
  const gun = p.scripts.items[fullType];
  if (!setup || !gun || !isWeapon(gun)) return { ops, open: null, skipped };
  let open: string | null = null;
  if (setup.open === null) ops.push(...actionModelOps(p, fullType, null));
  else if (setup.open) {
    const pick = setup.open;
    if (pick.packModel && p.scripts.models[pick.packModel]) {
      ops.push(...actionModelOps(p, fullType, pick.packModel));
      open = `${gun.module}.${pick.packModel}`;
    } else {
      const slot = openModelSlot(p, fullType);
      if (!slot) skipped.push({ key: 'open', why: 'the gun has no model to open' });
      else {
        ops.push(...slot.ops, ...borrowModelPatch(slot.modelId, pickEntry(pick)).ops, ...actionModelOps(p, fullType, slot.modelId));
        open = `${gun.module}.${slot.modelId}`;
      }
    }
  }
  const madeModel = new Map<string, string>();
  for (const prop of setup.props ?? []) {
    const dot = prop.fullType.indexOf('.'), module = prop.fullType.slice(0, dot), name = prop.fullType.slice(dot + 1);
    if (module !== gun.module || !/^[A-Za-z0-9_]+$/.test(name)) { skipped.push({ key: prop.fullType, why: `${prop.label} has to sit in ${gun.module}` }); continue; }
    const have = p.scripts.items[prop.fullType];
    if (have && have.kind !== 'reloadProp') { skipped.push({ key: prop.fullType, why: `${prop.fullType} is already a ${have.kind} in this project` }); continue; }
    let modelId = prop.model.packModel && p.scripts.models[prop.model.packModel] ? prop.model.packModel : null;
    if (!modelId) {
      modelId = name;
      if (!p.scripts.models[modelId]) {
        const made: ModelScriptDef = { id: modelId, meshAssetId: '', scale: 1, isStatic: true, attachments: {} };
        ops.push({ op: 'set', path: ['scripts', 'models', modelId], value: made });
      }
      ops.push(...borrowModelPatch(modelId, pickEntry(prop.model)).ops);
    }
    madeModel.set(prop.fullType, modelId);
    if (have) ops.push({ op: 'set', path: ['scripts', 'items', prop.fullType, 'staticModel'], value: modelId });
    else {
      const def: ItemDef = { id: prop.fullType, module, name, kind: 'reloadProp', displayName: prop.label, icon: null, weight: 0.01, tags: [], staticModel: modelId, raw: { Hidden: [true] } };
      ops.push({ op: 'set', path: ['scripts', 'items', prop.fullType], value: def });
      if (!p.i18n.entries.ItemName?.[prop.fullType]?.EN) ops.push({ op: 'set', path: ['i18n', 'entries', 'ItemName', prop.fullType], value: { ...(p.i18n.entries.ItemName?.[prop.fullType] ?? {}), EN: prop.label } });
    }
  }
  for (const [ft, palm] of Object.entries(setup.palm ?? {})) {
    const item = p.scripts.items[ft];
    const id = madeModel.get(ft) ?? findModel(p, item?.staticModel ?? item?.worldStaticModel)?.id;
    if (!id) { skipped.push({ key: ft, why: `${ft} has no model in this project` }); continue; }
    ops.push({ op: 'set', path: ['scripts', 'models', id, 'attachments', PLACE_ATTACHMENT.righthand], value: { offset: [...palm.offset], rotate: [...palm.rotate] } });
  }
  return { ops, open, skipped };
}

const sameEvents = (a: ClipEvent[], b: ClipEvent[]) => JSON.stringify(a) === JSON.stringify(b);

export function applyLinkResult(p: WeaponPackProject, fullType: string, jobId: string, result: LinkResult, returned: ReturnedClip[], at: number): AppliedResult {
  const setup = setupOps(p, fullType, result.setup);
  const ops: Op[] = [...setup.ops];
  const applied: string[] = [];
  const skipped: Array<{ key: string; why: string }> = [...setup.skipped];
  const profile = p.gunworks.weapons[fullType]?.reload?.[0];
  const madeIn = new Map<string, string[]>();

  for (const r of returned) {
    let clip: ClipDef | undefined = p.anims.clips[r.clip.key] ?? (r.create ? p.anims.clips[r.create.clipId] : undefined);
    if (!clip && r.create) {
      if (!r.clip.edited && !r.clip.events.length && !r.clip.done) continue;
      if (!p.anims.gripSets[r.create.setId]) { skipped.push({ key: r.clip.key, why: 'the grip it belongs to is gone' }); continue; }
      clip = { id: r.create.clipId, animName: r.create.animName, lengthSeconds: r.clip.lengthSeconds, gripClip: r.create.gripClip, source: { kind: 'baseDelta', baseClip: r.create.animName, baseFrom: 'mod', deltas: {}, order: 'XYZ', mode: 'post' }, events: [] };
      madeIn.set(r.create.setId, [...(madeIn.get(r.create.setId) ?? []), clip.id]);
    }
    if (!clip) { skipped.push({ key: r.clip.key, why: 'that step no longer exists in this project' }); continue; }
    const events = fromLinkEvents(r.clip.events, setup.open);
    if (!r.clip.edited && !clip.link && sameEvents(events, clip.events) && !!clip.done === r.clip.done) continue;
    if (r.clip.animName !== clip.animName) { skipped.push({ key: r.clip.key, why: `it came back named ${r.clip.animName}, not ${clip.animName}` }); continue; }
    if (!r.clip.edited && clip.link) {
      if (sameEvents(events, clip.events) && !!clip.done === r.clip.done) continue;
      ops.push({ op: 'set', path: ['anims', 'clips', clip.id], value: { ...clip, events, done: r.clip.done || undefined } });
      applied.push(clip.id);
      continue;
    }

    if (clip.link && clip.link.assetId !== r.record.id && p.assets.records[clip.link.assetId]) {
      ops.push({ op: 'delete', path: ['assets', 'records', clip.link.assetId] });
    }
    ops.push({ op: 'set', path: ['assets', 'records', r.record.id], value: r.record });
    if (r.baseRecord && !p.assets.records[r.baseRecord.id]) ops.push({ op: 'set', path: ['assets', 'records', r.baseRecord.id], value: r.baseRecord });

    const next: ClipDef = {
      ...clip,
      lengthSeconds: r.clip.lengthSeconds,
      source: { kind: 'baseDelta', baseClip: clip.animName, baseFrom: 'mod', deltas: {}, order: 'XYZ', mode: 'post' },
      events,
      done: r.clip.done || undefined,
      link: { app: 'survivor', base: r.base.name, assetId: r.record.id, at },
    };
    ops.push({ op: 'set', path: ['anims', 'clips', clip.id], value: next });

    if (profile) {
      for (const [stage, def] of Object.entries(profile.stages)) {
        if (def?.clipId === clip.id && def.clipLength !== r.clip.lengthSeconds) {
          ops.push({ op: 'set', path: ['gunworks', 'weapons', fullType, 'reload', 0, 'stages', stage, 'clipLength'], value: r.clip.lengthSeconds });
        }
      }
    }
    applied.push(clip.id);
  }

  for (const [setId, ids] of madeIn) {
    ops.push({ op: 'set', path: ['anims', 'gripSets', setId, 'clipIds'], value: [...p.anims.gripSets[setId].clipIds, ...ids] });
  }

  const record: LinkRecord = { app: 'survivor', revision: result.revision, at, state: result.state };
  ops.push({ op: 'set', path: ['links', jobId], value: record });
  const label = applied.length ? 'Bring back the animation from Survivor Studio' : setup.ops.length ? 'Bring back the gun setup from Survivor Studio' : 'Keep Survivor Studio\'s session';
  return { patch: { label, ops }, applied, skipped };

}
