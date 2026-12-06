import { gunStages, STAGE_LABEL } from '../model/reload-style';
import { bakeClip } from '../anim/bake';
import { hasEdits } from '../emit/plan';
import { emitModelBlock } from '../emit/script-emit';
import { renameSet } from '../anim/xedit';
import { propChoices, qualifyPart } from '../anim/prop-choices';
import { cleanBaseClip } from '../anim/clean-base';
import { gripCatalogue, gripRoleOf, GRIP_ROLE_LABEL, type GripClass } from '../anim/grip-catalog';
import type { AssetRecord, ClipDef, ClipEvent, ModelScriptDef, WeaponItemDef, WeaponPackProject } from '../model/project';
import { gripProfileOf, isMagArchetype, isWeapon } from '../model/project';
import {
  clipRel, GUNWORKS_APP, jobInputsHash, LINK_VERSION, type LinkClip, type LinkEvent, type LinkFile, type LinkItem, type LinkJob, type LinkMarker,
} from './contract';

export const LINK_MODULE = 'GunworksLink';

export const jobIdOf = (projectId: string, fullType: string, task: 'reload' | 'grip', variant?: string | null) =>
  `${projectId}:${fullType}:${task}${task === 'grip' && variant ? `:${variant}` : ''}`;
export const linkJobId = (p: WeaponPackProject, fullType: string, task: 'reload' | 'grip', variant?: string | null) =>
  jobIdOf(p.id, fullType, task, variant);

export interface JobSources {
  baseText(name: string): string | null;
  assetBytes(rec: AssetRecord): Uint8Array | null;
  originalText?(name: string, notAssetId: string): string | null;
}

export interface SentBase { key: string; name: string; text: string; derived: boolean }

const toLinkEvents = (events: ClipEvent[]): LinkEvent[] =>
  events.map((e) => ({ event: e.event, timePc: e.timePc ?? (e.time === 'End' ? 1 : 0), ...(e.value !== undefined ? { value: e.value } : {}) }));

const setNameOf = (text: string): string | null => /AnimationSet\s+(\S+)\s*\{/.exec(text)?.[1] ?? null;

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const ownBase = (clip: ClipDef, text: string, from: string): SentBase => {
  const name = `${clip.animName}_gwbase`;
  return { key: clip.id, name, text: renameSet(text, setNameOf(text) ?? from, name).text, derived: true };
};

export const unloadNote = (clip: ClipDef): string => clip.reverseOf
  ? 'The game unloads by playing the reload backwards. This one started that way, and plays as you see it here.'
  : 'The game plays this backwards to unload.';

export function clipBase(clip: ClipDef, src: JobSources): SentBase | null {
  if (clip.link) {
    if (sameName(clip.link.base, clip.animName)) {
      const text = src.originalText?.(clip.link.base, clip.link.assetId) ?? src.baseText(clip.link.base);
      return text ? ownBase(clip, text, clip.link.base) : null;
    }
    const text = src.baseText(clip.link.base);
    return text ? { key: clip.id, name: clip.link.base, text, derived: false } : null;
  }
  if (clip.source.kind !== 'baseDelta') return null;
  const text = src.baseText(clip.source.baseClip);
  if (!text) return null;
  if (!hasEdits(clip.source)) return sameName(clip.source.baseClip, clip.animName) ? ownBase(clip, text, clip.source.baseClip) : { key: clip.id, name: clip.source.baseClip, text, derived: false };

  const baked = bakeClip(clip, text).text;
  return { key: clip.id, name: `${clip.animName}_gwbase`, text: renameSet(baked, clip.animName, `${clip.animName}_gwbase`).text, derived: true };
}

const ext = (fileName: string) => (/\.([a-z0-9]+)$/i.exec(fileName)?.[1] ?? 'x').toLowerCase();

function linkModel(p: WeaponPackProject, modelId: string, src: JobSources, files: LinkFile[], blocks: string[], handProp?: 'Bip01_Prop1' | 'Bip01_Prop2'): string | null {
  const m0 = p.scripts.models[modelId] ?? p.scripts.models[modelId.split('.').pop() ?? modelId];
  const m = m0 && handProp && !m0.attachments[handProp]
    ? { ...m0, attachments: { ...m0.attachments, [handProp]: { offset: [0, 0, 0] as [number, number, number], rotate: [0, 0, 0] as [number, number, number] } } }
    : m0;
  if (!m) return null;
  const mesh = p.assets.records[m.meshAssetId];
  if (!mesh) return null;
  const tex = m.textureAssetId ? p.assets.records[m.textureAssetId] : undefined;
  const ref = (rec: AssetRecord, folder: 'models_X' | 'textures'): string | null => {
    if (rec.origin === 'external' && rec.externalPath) return rec.externalPath.replace(/\.[a-z0-9]+$/i, '');
    const bytes = src.assetBytes(rec);
    if (!bytes) return null;
    const name = `${rec.sha256.slice(0, 16)}`;
    files.push({ path: `media/${folder}/${LINK_MODULE}/${name}.${ext(rec.fileName)}`, bytes });
    return `${LINK_MODULE}/${name}`;
  };
  const meshRef = ref(mesh, 'models_X');
  if (!meshRef) return null;
  const texRef = tex ? ref(tex, 'textures') : null;
  const id = `GW_${m.id}`;
  blocks.push(emitModelBlock({ ...m, id } as ModelScriptDef, meshRef, texRef ?? undefined).join('\n'));
  return id;
}
const hashed = (job: Omit<LinkJob, 'inputsHash'>): LinkJob => ({ ...job, inputsHash: jobInputsHash(job) });

export interface JobDigest { gun: string; steps: Array<{ key: string; label: string; sig: string }> }

export function digestJob(job: LinkJob): JobDigest {
  return {
    gun: jobInputsHash({ ...job, clips: [] }),
    steps: job.clips.map((c) => ({ key: c.key, label: c.label, sig: jobInputsHash({ ...job, clips: [c], items: [] }) })),
  };
}

export function digestChanges(sent: JobDigest, now: JobDigest): string[] {
  const out: string[] = [];
  if (sent.gun !== now.gun) out.push('The gun, its model or what it loads changed');
  for (const s of now.steps) {
    const was = sent.steps.find((x) => x.key === s.key);
    if (!was) out.push(`${s.label}: new since you sent it`);
    else if (was.sig !== s.sig) out.push(`${s.label}: starts from a different animation now`);
  }
  for (const s of sent.steps) if (!now.steps.some((x) => x.key === s.key)) out.push(`${s.label}: removed since you sent it`);
  return out;
}

export function reloadCast(p: WeaponPackProject, gun: WeaponItemDef, profile: { stages?: Record<string, { clipId: string } | undefined> } | undefined, src: JobSources, files: LinkFile[], blocks: string[], items: LinkItem[], markers: LinkMarker[]): void {
  const heldOf = new Map<string, string>();
  const used = new Set(Object.values(profile?.stages ?? {}).flatMap((s) => (s ? p.anims.clips[s.clipId]?.events ?? [] : [])).map((e) => e.value).filter((v): v is string => !!v));
  for (const c of propChoices(p, gun.id).filter((x) => x.own || used.has(x.item))) {
    const def = p.scripts.items[c.item];
    const modelId = def?.staticModel ?? def?.worldStaticModel ?? partOnGun(p, gun, c.item)?.modelId;
    const held = modelId ? heldOf.get(modelId) ?? linkModel(p, modelId, src, files, blocks, 'Bip01_Prop2') : null;
    if (modelId && held) heldOf.set(modelId, held);
    const role: LinkItem['role'] = c.role === 'other' ? 'prop' : c.role;
    if (held) items.push({ fullType: c.item, label: c.label, role, held });
    if (role === 'magazine' || role === 'part') {
      markers.push({ label: 'Off the gun, into the left hand', group: c.label, event: 'gwPartToHand', value: c.item });
      markers.push({ label: 'Back on the gun', group: c.label, event: 'gwPartToGun', value: c.item });
    }
    markers.push({ label: 'In the left hand', group: c.label, event: 'gwSetProp', value: c.item });
    markers.push({ label: 'In the right hand', group: c.label, event: 'gwSetHandProp', value: c.item });
  }
}

export interface ReloadJob { job: LinkJob; bases: SentBase[] }

export function buildReloadJob(p: WeaponPackProject, fullType: string, src: JobSources, opts: { revision: number; state: unknown | null }): ReloadJob {
  const gun = p.scripts.items[fullType];
  if (!gun || !isWeapon(gun)) throw new Error(`${fullType} isn't a gun in this project.`);
  const entry = p.gunworks.weapons[fullType];
  const profile = entry?.reload?.[0];
  if (!profile) throw new Error('This gun has no reload to animate.');

  const blocks: string[] = [];
  const files: LinkFile[] = [];
  const items: LinkItem[] = [];
  const gunHeld = linkModel(p, gun.modelId, src, files, blocks);
  if (!gunHeld) throw new Error('This gun has no model. Bring one in from the Model station.');
  items.push({ fullType, label: gun.displayName || gun.name, role: 'gun', held: gunHeld });
  const open = entry.animatedParts?.models?.open;
  if (open) {
    const openId = open.split('.').pop()!;
    const held = linkModel(p, openId, src, files, blocks, 'Bip01_Prop1');
    if (held) items.push({ fullType: open, label: `${gun.displayName || gun.name}, open`, role: 'open', held });
  }

  const markers: LinkMarker[] = [];
  if (open) {
    markers.push({ label: 'Open the action', group: 'Action', event: 'changeWeaponSprite', value: open });
    markers.push({ label: 'Close the action', group: 'Action', event: 'changeWeaponSprite', value: 'original' });
  }
  reloadCast(p, gun, profile, src, files, blocks, items, markers);
  markers.push({ label: 'Left hand empty', group: 'Hands', event: 'gwSetProp', value: '' });
  markers.push({ label: 'Right hand empty', group: 'Hands', event: 'gwSetHandProp', value: '' });

  const clips: LinkClip[] = [];
  const bases: SentBase[] = [];
  for (const stage of gunStages(p, fullType)) {
    const def = profile.stages[stage];
    const clip = def ? p.anims.clips[def.clipId] : undefined;
    if (!clip) continue;
    const base = clipBase(clip, src);
    if (!base) continue;
    const fromSet = setNameOf(base.text) ?? base.name;
    files.push({ path: clipRel(clip.animName), bytes: latin1(renameSet(base.text, fromSet, clip.animName).text) });
    bases.push(base);
    clips.push({
      key: clip.id, label: STAGE_LABEL[stage], group: 'Reload', animName: clip.animName, base: clipRel(clip.animName),
      events: toLinkEvents(clip.events), ...(clip.done ? { done: true } : {}),
      ...(stage === 'unload' && isMagArchetype(profile.archetype) ? { note: unloadNote(clip) } : {}),
    });
  }
  if (!clips.length) throw new Error('Build the reload steps first.');

  const mounts = items.filter((i) => i.role === 'magazine' || i.role === 'part').flatMap((i) => { const fit = partOnGun(p, gun, i.fullType); return fit ? [`${i.fullType} ${LINK_MODULE}.${i.held} ${fit.self} ${fit.parent}`] : []; });
  files.push({ path: `media/scripts/${LINK_MODULE}.txt`, bytes: latin1(linkScript(gun.name, gunHeld, gun.raw, blocks, mounts)) });

  return {
    job: hashed({
      type: 'job', v: LINK_VERSION, app: GUNWORKS_APP,
      id: linkJobId(p, fullType, 'reload'), revision: opts.revision,
      title: `${gun.displayName || gun.name} reload`,
      pack: { name: p.meta.name, modId: p.meta.modId },
      gun: { fullType, label: gun.displayName || gun.name, held: gunHeld, twoHanded: !!gun.raw.TwoHandWeapon?.[0] || !!gun.raw.RequiresEquippedBothHands?.[0] },
      task: 'reload', items, markers, clips, files, state: opts.state,
    }),
    bases,
  };
}

const gripSlug = (s: string): string => s.replace(/^Bob_/, '').replace(/[^A-Za-z0-9]/g, '');
export const gripClipNames = (animId: string, stock: string) => ({
  clipId: `clip-${animId}-${gripSlug(stock)}`.toLowerCase(),
  animName: `Bob_${animId}_${gripSlug(stock)}`,
});

export interface GripJob { job: LinkJob; bases: SentBase[]; setId: string }

export function buildGripJob(
  p: WeaponPackProject, fullType: string, src: JobSources & { stockText(name: string): string | null },
  opts: { revision: number; state: unknown | null; variant?: string | null },
): GripJob {
  const gun = p.scripts.items[fullType];
  if (!gun || !isWeapon(gun)) throw new Error(`${fullType} isn't a gun in this project.`);
  const profile = gripProfileOf(p.gunworks.weapons[fullType], opts.variant);
  const set = profile?.setId ? p.anims.gripSets[profile.setId] : undefined;
  if (!set || !set.gripClass) throw new Error('Pick how the gun is held first.');

  const blocks: string[] = [];
  const files: LinkFile[] = [];
  const gunHeld = linkModel(p, gun.modelId, src, files, blocks);
  if (!gunHeld) throw new Error('This gun has no model. Bring one in from the Model station.');
  const gunLabel = gun.displayName || gun.name;
  const items: LinkItem[] = [{ fullType, label: gunLabel, role: 'gun', held: gunHeld }];
  const partLines: string[] = [];
  const part = profile?.when?.present !== false ? profile?.when?.attach : undefined;
  const fit = part ? partOnGun(p, gun, part) : null;
  if (part && fit) {
    const held = linkModel(p, fit.modelId, src, files, blocks);
    if (held) {
      items.push({ fullType: part, label: fit.label, role: 'part', held });
      partLines.push(`${part} ${LINK_MODULE}.${held} ${fit.self} ${fit.parent}`);
    }
  }

  const have = new Map<string, ClipDef>();
  for (const id of set.clipIds) { const c = p.anims.clips[id]; if (c?.gripClip) have.set(c.gripClip, c); }

  const clips: LinkClip[] = [];
  const bases: SentBase[] = [];
  for (const stock of gripCatalogue(set.gripClass as GripClass, { all: !!set.allClips })) {
    const own = have.get(stock);
    const names = own ? { clipId: own.id, animName: own.animName } : gripClipNames(set.animId, stock);
    let base: SentBase | null = own ? clipBase(own, src) : null;
    if (!own) {
      const text = src.stockText(stock);
      if (!text) continue;
      const cleaned = cleanBaseClip(stock, text);
      base = { key: `grip:${stock}`, name: cleaned.cleanClip, text: cleaned.text, derived: true };
    }
    if (!base) continue;
    const fromSet = setNameOf(base.text) ?? base.name;
    files.push({ path: clipRel(names.animName), bytes: latin1(renameSet(base.text, fromSet, names.animName).text) });
    bases.push(base);
    clips.push({
      key: own ? own.id : `grip:${stock}`, label: stock.replace(/^Bob_/, ''), group: GRIP_ROLE_LABEL[gripRoleOf(stock)],
      animName: names.animName, base: clipRel(names.animName), replaces: stock,
      events: own ? toLinkEvents(own.events) : [], ...(own?.done ? { done: true } : {}),
    });
  }
  if (!clips.length) throw new Error("Couldn't read any of this grip's animations from your game folder. Check that it's connected.");

  files.push({ path: `media/scripts/${LINK_MODULE}.txt`, bytes: latin1(linkScript(gun.name, gunHeld, gun.raw, blocks, partLines)) });
  return {
    job: hashed({
      type: 'job', v: LINK_VERSION, app: GUNWORKS_APP,
      id: linkJobId(p, fullType, 'grip', profile?.when ? profile.id : null), revision: opts.revision,
      title: fit ? `${gunLabel} grip with the ${fit.label}` : `${gunLabel} grip`,
      pack: { name: p.meta.name, modId: p.meta.modId },
      gun: { fullType, label: gunLabel, held: gunHeld, twoHanded: !!gun.raw.TwoHandWeapon?.[0] || !!gun.raw.RequiresEquippedBothHands?.[0] },
      task: 'grip', items, markers: [],
      clips, files, state: opts.state,
    }),
    bases,
    setId: set.id,
  };
}

function linkScript(gunName: string, gunHeld: string, raw: Record<string, unknown[]>, blocks: string[], partLines: string[] = []): string {
  const swing = String(raw.SwingAnim?.[0] ?? 'Rifle');
  return [
    `module ${LINK_MODULE}`, '{', '    imports { Base }', '',
    ...blocks.flatMap((m) => [m, '']),
    `    item GW_${gunName}`, '    {',
    '        DisplayCategory = Weapon,', '        SubCategory = Firearm,', '        ItemType = base:weapon,',
    `        SwingAnim = ${swing},`, `        WeaponSprite = ${LINK_MODULE}.${gunHeld},`,
    ...partLines.map((l) => `        ModelWeaponPart = ${l},`),
    '    }', '}', '',
  ].join('\n');
}

export function partOnGun(p: WeaponPackProject, gun: WeaponItemDef, part: string): { modelId: string; self: string; parent: string; label: string } | null {
  for (const slot of gun.attachments) {
    for (const x of slot.parts) {
      if (qualifyPart(x.itemFullType, gun.module) !== part) continue;
      const bare = x.modelId.split('.').pop() ?? x.modelId;
      const modelId = p.scripts.models[x.modelId] ? x.modelId : p.scripts.models[bare] ? bare : null;
      if (!modelId) return null;
      const def = p.scripts.items[part];
      return { modelId, self: slot.attachmentNameSelf || 'none', parent: slot.attachmentNameParent, label: def?.displayName || def?.name || part.split('.').pop() || part };
    }
  }
  return null;
}

function latin1(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}
