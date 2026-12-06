import { cleanBaseClip } from '@core/anim/clean-base';
import { animationKey, clipSeconds, loadGlb, realAnimations } from '@core/anim/glb-edit';
import { converter } from '../render/converter';
import { glbToX } from '@core/anim/glb-to-x';
import { defaultBaseClip, type ReloadStage } from '@core/gunworks/stat-registry';
import { magazinePart, propChoices } from '@core/anim/prop-choices';
import { ticksPerSecond, clipFrameTicks, blendTailToPose, renameSet, reverseSetTicks } from '@core/anim/xedit';
import { bakeClip } from '@core/anim/bake';
import { playableText, reverseEvents } from '@core/anim/reverse-clip';
import { baseClipReader } from './export';
import type { Patch } from '@core/model/patch';
import { isMagArchetype, type ReloadProfile, type WeaponPackProject } from '@core/model/project';
import { bytesMap, ensureAllAssets, rememberImported } from './asset-store';
import { sha256Hex } from '@core/io/hash';

export class BuildClipError extends Error {}

export interface StockClipReader {
  (animSetName: string): Promise<string | null>;
}

export interface BuiltClip { patch: Patch; clipId: string; animName: string; despiked: number }

export async function buildStageClip(
  project: WeaponPackProject,
  fullType: string,
  stage: ReloadStage,
  readStock: StockClipReader,
  opts: { baseClip?: string } = {},
): Promise<BuiltClip> {
  const entry = project.gunworks.weapons[fullType];
  const profile = entry?.reload?.[0];
  if (!profile) throw new BuildClipError('This gun has no reload to build on.');

  if (stage === 'rackAim' && !opts.baseClip && !defaultBaseClip(profile.archetype, stage)) return buildAimedRack(project, fullType, readStock);
  const stock = opts.baseClip ?? defaultBaseClip(profile.archetype, stage);
  if (!stock) {
    throw new BuildClipError(`There's no standard animation for this step. Pick a base animation.`);
  }

  const text = await readStock(stock);
  if (!text) {
    throw new BuildClipError(
      `Couldn't read "${stock}" from your game install. Connect the game folder on the project page.`,
    );
  }

  const cleaned = cleanBaseClip(stock, text);

  const gunName = fullType.split('.').pop() ?? fullType;
  const animId = profile.animId || `${project.meta.modId}${gunName}`;
  const animName = `Bob_${animId}_${stage}`;

  const seconds = lengthSeconds(text, stock);
  const clipId = `clip-${animId}-${stage}`.toLowerCase();

  const cleanBytes = new TextEncoder().encode(cleaned.text);
  const sha = await sha256Hex(cleanBytes);
  rememberImported(sha, cleanBytes);

  const ops: Patch['ops'] = [
    {
      op: 'set',
      path: ['assets', 'records', `clean-${sha.slice(0, 12)}`],
      value: {
        id: `clean-${sha.slice(0, 12)}`, kind: 'clip', name: cleaned.cleanClip,
        fileName: `${cleaned.cleanClip}.x`, sha256: sha, bytes: cleanBytes.length,
        origin: 'generated',
      },
    },
    {
      op: 'set',
      path: ['anims', 'clips', clipId],
      value: {
        id: clipId,
        animName,
        lengthSeconds: seconds,
        source: {
          kind: 'baseDelta', baseClip: cleaned.cleanClip, baseFrom: 'cleanBase',
          deltas: {}, order: 'XYZ', mode: 'post',
        },
        events: [],
      },
    },
    {
      op: 'set',
      path: ['gunworks', 'weapons', fullType, 'reload'],
      value: entry.reload.map((r, i) => (i !== 0 ? r : {
        ...r,
        animId,
        ...magazineDefaults(project, fullType, r),
        stages: { ...r.stages, [stage]: { clipId, blendTime: 0.2, clipLength: seconds } },
      })),
    },
  ];

  return {
    patch: { label: `Build the ${stage} step`, ops },
    clipId,
    animName,
    despiked: cleaned.despiked,
  };
}

export async function buildFromReload(project: WeaponPackProject, fullType: string, stage: ReloadStage, reverse: boolean, readStock: StockClipReader): Promise<BuiltClip> {
  const profile = project.gunworks.weapons[fullType]?.reload?.[0];
  if (!profile) throw new BuildClipError('This gun has no reload to build on.');
  const load = profile.stages.load?.clipId ? project.anims.clips[profile.stages.load.clipId] : undefined;
  const gunName = fullType.split('.').pop() ?? fullType;
  const animId = profile.animId || `${project.meta.modId}${gunName}`;
  const animName = `Bob_${animId}_${stage}`, baseName = `${animName}_fromreload`, clipId = `clip-${animId}-${stage}`.toLowerCase();
  let play: { text: string; set: string } | null;
  let from: string;
  if (load) {
    await ensureAllAssets(project);
    const read = baseClipReader(project, bytesMap());
    play = playableText(load, (n) => read?.(n) ?? null);
    if (!play) throw new BuildClipError(load.source.kind === 'baseDelta' ? "Couldn't read the Reload's animation. Connect the game folder on the project page." : "The Reload is your own file, so there's no game animation to start from.");
    from = load.id;
  } else {
    const stock = defaultBaseClip(profile.archetype, 'load');
    const text = stock ? await readStock(stock) : null;
    if (!stock || !text) throw new BuildClipError("Couldn't read the game's reload. Connect the game folder on the project page.");
    const cleaned = cleanBaseClip(stock, text);
    play = { text: cleaned.text, set: cleaned.cleanClip };
    from = stock;
  }
  let text = reverse ? reverseSetTicks(play.text, play.set).text : play.text;
  text = renameSet(text, play.set, baseName).text;
  const bytes = new TextEncoder().encode(text);
  const sha = await sha256Hex(bytes);
  rememberImported(sha, bytes);
  const seconds = lengthSeconds(text, baseName), recId = `rel-${sha.slice(0, 12)}`;
  const events = load ? (reverse ? reverseEvents(load.events) : load.events.map((e) => ({ ...e }))) : [];
  const ops: Patch['ops'] = [
    { op: 'set', path: ['assets', 'records', recId], value: { id: recId, kind: 'clip', name: baseName, fileName: `${baseName}.x`, sha256: sha, bytes: bytes.length, origin: 'generated' } },
    {
      op: 'set', path: ['anims', 'clips', clipId],
      value: {
        id: clipId, animName, lengthSeconds: seconds, ...(reverse ? { reverseOf: from } : {}),
        source: { kind: 'baseDelta', baseClip: baseName, baseFrom: 'cleanBase', deltas: {}, order: 'XYZ', mode: 'post' },
        events,
      },
    },
    {
      op: 'set', path: ['gunworks', 'weapons', fullType, 'reload'],
      value: project.gunworks.weapons[fullType].reload.map((r, i) => (i !== 0 ? r : {
        ...r, animId, ...magazineDefaults(project, fullType, r), stages: { ...r.stages, [stage]: { clipId, blendTime: 0.2, clipLength: seconds } },
      })),
    },
  ];
  return { patch: { label: reverse ? `${stage}: the reload played backwards` : `${stage}: start from the reload`, ops }, clipId, animName, despiked: 0 };
}

export const AIM_POSE_CLIP = 'Bob_IdleAimRifle';
export const AIM_EASE_SECONDS = 0.5;

async function buildAimedRack(project: WeaponPackProject, fullType: string, readStock: StockClipReader): Promise<BuiltClip> {
  const entry = project.gunworks.weapons[fullType];
  const profile = entry.reload[0];
  const rack = profile.stages.rack?.clipId ? project.anims.clips[profile.stages.rack.clipId] : undefined;
  if (!rack) throw new BuildClipError('Build the Rack step first.');
  if (rack.source.kind !== 'baseDelta') throw new BuildClipError("The Rack step is your own file, so this one can't start from it. Import a file for this step too.");
  await ensureAllAssets(project);
  const rackBase = baseClipReader(project, bytesMap())?.(rack.source.baseClip);
  if (!rackBase) throw new BuildClipError(`The Rack step's base animation ("${rack.source.baseClip}") is missing. Rebuild the Rack step.`);
  const aim = await readStock(AIM_POSE_CLIP);
  if (!aim) throw new BuildClipError(`Couldn't read "${AIM_POSE_CLIP}" from your game install. Connect the game folder on the project page.`);

  const gunName = fullType.split('.').pop() ?? fullType;
  const animId = profile.animId || `${project.meta.modId}${gunName}`;
  const animName = `Bob_${animId}_rackAim`, baseName = `${animName}_aimbase`, clipId = `clip-${animId}-rackaim`.toLowerCase();
  const eased = blendTailToPose(bakeClip(rack, rackBase).text, aim, AIM_EASE_SECONDS).text;
  const setName = /AnimationSet\s+(\S+)\s*\{/.exec(eased)?.[1] ?? rack.animName;
  const bytes = new TextEncoder().encode(renameSet(eased, setName, baseName).text);
  const sha = await sha256Hex(bytes);
  rememberImported(sha, bytes);

  const ops: Patch['ops'] = [
    {
      op: 'set',
      path: ['assets', 'records', `aimbase-${sha.slice(0, 12)}`],
      value: { id: `aimbase-${sha.slice(0, 12)}`, kind: 'clip', name: baseName, fileName: `${baseName}.x`, sha256: sha, bytes: bytes.length, origin: 'generated' },
    },
    {
      op: 'set',
      path: ['anims', 'clips', clipId],
      value: {
        id: clipId, animName, lengthSeconds: rack.lengthSeconds,
        source: { kind: 'baseDelta', baseClip: baseName, baseFrom: 'cleanBase', deltas: {}, order: 'XYZ', mode: 'post' },
        events: rack.events.map((e) => ({ ...e })),
      },
    },
    {
      op: 'set',
      path: ['gunworks', 'weapons', fullType, 'reload'],
      value: entry.reload.map((r, i) => (i !== 0 ? r : {
        ...r, animId, stages: { ...r.stages, rackAim: { clipId, blendTime: 0.2, clipLength: rack.lengthSeconds } },
      })),
    },
  ];
  return { patch: { label: 'Build the aimed Rack step', ops }, clipId, animName, despiked: 0 };
}

const CLIP_EXTS = ['glb', 'fbx'] as const;

export interface ImportedStageClip {
  patch: Patch;
  clipId: string;
  animName: string;
  seconds: number;
  propFix: boolean;
}

export async function importStageClip(
  project: WeaponPackProject,
  fullType: string,
  stage: ReloadStage,
  file: File,
): Promise<ImportedStageClip> {
  const entry = project.gunworks.weapons[fullType];
  const profile = entry?.reload?.[0];
  if (!profile) throw new BuildClipError('This gun has no reload to build on.');

  const ext = file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase();
  if (ext === 'gltf') {
    throw new BuildClipError("A .gltf can't be used on its own. In Blender, export as glTF Binary (.glb).");
  }
  if (!(CLIP_EXTS as readonly string[]).includes(ext)) {
    throw new BuildClipError(`Use a .glb or .fbx, not ".${ext}".`);
  }
  const format = ext as 'glb' | 'fbx';

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!bytes.length) throw new BuildClipError(`"${file.name}" is empty.`);

  const { animName: sourceAnimName } = await measureAuthoredClip(bytes, format, file.name);

  const gunName = fullType.split('.').pop() ?? fullType;
  const animId = profile.animId || `${project.meta.modId}${gunName}`;
  const animName = `Bob_${animId}_${stage}`;
  const clipId = `clip-${animId}-${stage}`.toLowerCase();

  const glb = format === 'glb' ? bytes : await converter.convertToGlb(bytes, 'fbx');
  let seconds: number;
  try { seconds = glbToX(glb, animName).seconds; } catch (e) {
    throw new BuildClipError(`Couldn't fit "${file.name}" onto the game's skeleton (${e instanceof Error ? e.message : String(e)}).`);
  }
  const sha = await sha256Hex(glb);
  rememberImported(sha, glb);
  const assetId = sha.slice(0, 16);
  const propFix = format === 'glb';

  const ops: Patch['ops'] = [
    {
      op: 'set',
      path: ['assets', 'records', assetId],
      value: {
        id: assetId, kind: 'clip', name: file.name.replace(/\.[^.]+$/, ''),
        fileName: file.name.replace(/[.][^.]+$/, '.glb'), sha256: sha, bytes: glb.length, origin: 'imported',
      },
    },
    {
      op: 'set',
      path: ['anims', 'clips', clipId],
      value: {
        id: clipId,
        animName,
        lengthSeconds: seconds,
        source: {
          kind: 'baseDelta', baseClip: animName, baseFrom: 'authored', deltas: {}, order: 'XYZ', mode: 'post',
          authored: { assetId, format: 'glb', propFix, sourceAnimName: sourceAnimName ?? undefined },
        },
        events: [],
      },
    },
    {
      op: 'set',
      path: ['gunworks', 'weapons', fullType, 'reload'],
      value: entry.reload.map((r, i) => (i !== 0 ? r : {
        ...r,
        animId,
        ...magazineDefaults(project, fullType, r),
        stages: { ...r.stages, [stage]: { clipId, blendTime: 0.2, clipLength: seconds } },
      })),
    },
  ];

  return { patch: { label: `Use your own ${stage} animation`, ops }, clipId, animName, seconds, propFix };
}

export async function measureAuthoredClip(
  bytes: Uint8Array, format: 'glb' | 'fbx', name: string,
): Promise<{ seconds: number; animName: string | null }> {
  let gltf;
  try {
    gltf = loadGlb(format === 'glb' ? bytes : await converter.convertToGlb(bytes, 'fbx')).gltf;
  } catch (e) {
    throw new BuildClipError(`Couldn't read "${name}" as an animation (${e instanceof Error ? e.message : String(e)}).`);
  }
  if (!realAnimations(gltf).length) {
    throw new BuildClipError(`"${name}" has no animation in it. In Blender, push down the action or tick "Animation" when exporting.`);
  }
  const seconds = clipSeconds(gltf);
  if (seconds <= 0) {
    throw new BuildClipError(`"${name}" has an animation with no length.`);
  }
  return { seconds: Math.round(seconds * 10000) / 10000, animName: animationKey(gltf) };
}

function magazineDefaults(project: WeaponPackProject, fullType: string, profile: ReloadProfile) {
  if (!isMagArchetype(profile.archetype)) return {};
  const gun = project.scripts.items[fullType];
  const modelId = gun && 'modelId' in gun ? (gun as { modelId?: string }).modelId : undefined;
  const magazine = propChoices(project, fullType).find((c) => c.role === 'magazine')?.item;
  const magItem = profile.magItem || magazine;

  if (profile.style === 'attachments') return { magItem };
  const part = profile.style === 'none' ? magazinePart(project, fullType) : null;
  if (part) {
    return {
      style: 'attachments' as const,
      magItem,
      attachments: { ...profile.attachments, magPart: 'mag', parts: { ...profile.attachments?.parts, mag: part } },
    };
  }

  if (!profile.sprite?.unloaded) return { magItem };
  return {
    style: 'sprite' as const,
    magItem,
    sprite: {
      ...profile.sprite,
      loaded: profile.sprite?.loaded || (modelId && gun ? `${gun.module}.${modelId}` : undefined),
      unloaded: profile.sprite?.unloaded,
    },
  };
}

export function lengthSeconds(text: string, animSet: string): number {
  const tps = ticksPerSecond(text) || 4800;
  const frames = clipFrameTicks(text, animSet);
  if (frames.length < 2) {
    throw new BuildClipError(`"${animSet}" has no keyframes.`);
  }
  const span = frames[frames.length - 1] - frames[0];
  return Math.max(0.05, Math.round((span / tps) * 1000) / 1000);
}
