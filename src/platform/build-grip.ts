import { cleanBaseClip } from '@core/anim/clean-base';
import { gripCatalogue, type GripClass } from '@core/anim/grip-catalog';
import { ticksPerSecond, clipFrameTicks } from '@core/anim/xedit';
import type { Patch } from '@core/model/patch';
import { gripProfileOf, type WeaponPackProject } from '@core/model/project';
import { rememberImported } from './asset-store';
import { sha256Hex } from '@core/io/hash';
import type { StockClipReader } from './build-clip';

export class BuildGripError extends Error {}

export interface BuiltGrip {
  patch: Patch;
  gripId: string;
  skipped: Array<{ clip: string; why: string }>;
}

function lengthSeconds(text: string, animSet: string): number {
  const tps = ticksPerSecond(text) || 4800;
  const frames = clipFrameTicks(text, animSet);
  if (frames.length < 2) throw new BuildGripError(`"${animSet}" has no keyframes.`);
  const span = frames[frames.length - 1] - frames[0];
  return Math.max(0.05, Math.round((span / tps) * 1000) / 1000);
}

const slug = (s: string): string => s.replace(/^Bob_/, '').replace(/[^A-Za-z0-9]/g, '');

const animIdFor = (project: WeaponPackProject, fullType: string, part?: string): string =>
  `${project.meta.modId}${fullType.split('.').pop() ?? fullType}${part ? slug(part.split('.').pop() ?? part) : ''}Grip`;
const gripIdFor = (animId: string): string => `grip-${animId}`.toLowerCase();
const clipIdFor = (animId: string, stock: string): string => `clip-${animId}-${slug(stock)}`.toLowerCase();

async function gripClipOps(
  animId: string,
  stock: string,
  readStock: StockClipReader,
): Promise<{ ops: Patch['ops']; clipId: string }> {
  const text = await readStock(stock);
  if (!text) throw new BuildGripError(`"${stock}" isn't in your game folder.`);

  const cleaned = cleanBaseClip(stock, text);
  const seconds = lengthSeconds(text, stock);
  const clipId = clipIdFor(animId, stock);

  const bytes = new TextEncoder().encode(cleaned.text);
  const sha = await sha256Hex(bytes);
  rememberImported(sha, bytes);

  return {
    clipId,
    ops: [
      {
        op: 'set',
        path: ['assets', 'records', `clean-${sha.slice(0, 12)}`],
        value: {
          id: `clean-${sha.slice(0, 12)}`, kind: 'clip', name: cleaned.cleanClip,
          fileName: `${cleaned.cleanClip}.x`, sha256: sha, bytes: bytes.length,
          origin: 'generated',
        },
      },
      {
        op: 'set',
        path: ['anims', 'clips', clipId],
        value: {
          id: clipId,
          animName: `Bob_${animId}_${slug(stock)}`,
          lengthSeconds: seconds,
          gripClip: stock,
          source: {
            kind: 'baseDelta', baseClip: cleaned.cleanClip, baseFrom: 'cleanBase',
            deltas: {}, order: 'XYZ', mode: 'post',
          },
          events: [],
        },
      },
    ],
  };
}

export interface MaterialisedGripClips {
  patch: Patch | null;
  clipIds: Map<string, string>;
  skipped: Array<{ clip: string; why: string }>;
}

export async function materialiseGripClips(
  project: WeaponPackProject,
  fullType: string,
  stockClips: string[],
  readStock: StockClipReader,
  variant: string | null = null,
): Promise<MaterialisedGripClips> {
  const profile = gripProfileOf(project.gunworks.weapons[fullType], variant);
  const animId = profile?.animId || animIdFor(project, fullType);
  const gripId = profile?.setId || gripIdFor(animId);
  const set = project.anims.gripSets[gripId];
  if (!set) throw new BuildGripError('This gun has no grip to add animations to.');

  const have = new Map<string, string>();
  for (const id of set.clipIds) {
    const c = project.anims.clips[id];
    if (c?.gripClip) have.set(c.gripClip, id);
  }

  const ops: Patch['ops'] = [];
  const skipped: MaterialisedGripClips['skipped'] = [];
  const added: string[] = [];
  for (const stock of stockClips) {
    if (have.has(stock)) continue;
    try {
      const made = await gripClipOps(animId, stock, readStock);
      ops.push(...made.ops);
      have.set(stock, made.clipId);
      added.push(made.clipId);
    } catch (e) {
      skipped.push({ clip: stock, why: e instanceof Error ? e.message : String(e) });
    }
  }
  if (!added.length) return { clipIds: have, skipped, patch: null };

  ops.push({
    op: 'set',
    path: ['anims', 'gripSets', gripId, 'clipIds'],
    value: [...set.clipIds, ...added],
  });

  return {
    clipIds: have,
    skipped,
    patch: {
      label: added.length === 1 ? 'Add a held pose' : `Add ${added.length} held poses`,
      ops,
    },
  };
}

export async function buildGripSet(
  project: WeaponPackProject,
  fullType: string,
  cls: GripClass,
  readStock: StockClipReader,
  part?: string,
): Promise<BuiltGrip> {
  const clips = gripCatalogue(cls);
  if (!clips.length) throw new BuildGripError(`No grip animations for a ${cls}.`);

  const animId = animIdFor(project, fullType, part);
  const gripId = gripIdFor(animId);

  let first: { ops: Patch['ops']; clipId: string };
  try {
    first = await gripClipOps(animId, clips[0], readStock);
  } catch (e) {
    throw new BuildGripError(
      `Couldn't read the ${cls} held poses from your game folder (${e instanceof Error ? e.message : String(e)}). Check that it's connected on the project page.`,
    );
  }

  const ops: Patch['ops'] = [...first.ops];
  ops.push({
    op: 'set',
    path: ['anims', 'gripSets', gripId],
    value: {
      id: gripId,
      namePrefix: slug(animId),
      animId,
      variable: 'GunworksGripAnim',
      priority: 10,
      clipIds: [first.clipId],
      gripClass: cls,
      allClips: false,
    },
  });
  const existing = project.gunworks.weapons[fullType]?.grip ?? [];
  ops.push({
    op: 'set',
    path: ['gunworks', 'weapons', fullType, 'grip'],
    value: [...existing.filter((g) => g.setId !== gripId), { id: gripId, animId, setId: gripId, ...(part ? { when: { attach: part, present: true } } : {}) }],
  });

  return { patch: { label: `Build a ${cls} grip`, ops }, gripId, skipped: [] };
}
