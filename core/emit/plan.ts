import type {
  AssetRecord, ClipDef, ClipEvent, ItemDef, ModelScriptDef, ReloadProfile, WeaponPackProject,
} from '../model/project';
import { defaultBaseClip, isAppOnlyStage, type ReloadStage } from '../gunworks/stat-registry';
import { makeLayout, type Layout } from './layout';
import { applyMarker, type EmittedFile, type MarkerStyle } from './ownership';
import { emitItemScript, emitModelScript, emitModInfo, emitRegistries } from './script-emit';
import { emitRecipeScript, projectRecipes } from './recipe-emit';
import { emitGunworksLua, isPlaceholderReload } from './gunworks-emit';
import { emitAnimNode, nodeFileName, stageNode } from '../anim/node-emit';
import { bakeClip, bakedFileName } from '../anim/bake';
import { xClipToGlb } from '../anim/glbwrite';
import { applyPropFix } from '../anim/prop-fix';
import { loadGlb, rebuildGlb, renameAnimation } from '../anim/glb-edit';
import { selectGripCandidates, wireGripSet, type GripCandidate } from '../anim/wireset';
import { toPrettyXml } from '../anim/xml';
import {
  emitDistribution, emitLanguageFile, emitSandboxOptions, emitSoundScript, emitTranslations,
} from './world-emit';
import { isMagArchetype } from '../model/project';
import { derivedItems } from '../model/items';
import { emitForeignMounts } from './mounts-emit';
import { emitPublish } from './publish-emit';

const enc = new TextEncoder();

function text(path: string, body: string, generator: string, markerStyle: MarkerStyle): EmittedFile {
  return { path, bytes: enc.encode(applyMarker(body, markerStyle, generator)), generator, markerStyle };
}
function binary(path: string, bytes: Uint8Array, generator: string): EmittedFile {
  return { path, bytes, generator, markerStyle: 'none' };
}

export interface AssetBytes {
  (assetId: string): Uint8Array | null;
}

export interface GripNodes {
  (): GripCandidate[];
}

export interface PlanOptions {
  assets?: AssetBytes;
  baseClips?: (animSetName: string) => string | null;
  gripNodes?: GripNodes;
}

export interface EmitResult {
  files: EmittedFile[];
  notes: string[];
}

export function planFiles(p: WeaponPackProject, opts: PlanOptions = {}): EmitResult {
  const layout = makeLayout(p.layout, p.meta.modId);
  const files: EmittedFile[] = [];
  const notes: string[] = [];

  files.push(...emitMeta(p, layout));
  files.push(...emitScripts(p, layout, notes));
  const reg = emitRegistries(p);
  if (reg) files.push(text(layout.registries(), reg, 'lua/registries', 'lua'));

  const gw = emitGunworksLua(p);
  notes.push(...gw.notes);
  for (const f of gw.files) files.push(text(layout.sharedLua(f.file), f.body, `lua/gunworks/${f.file}`, 'lua'));

  files.push(...emitAnimNodes(p, layout, notes));
  files.push(...emitClips(p, layout, notes, opts.baseClips, opts.assets));
  files.push(...emitGripSets(p, layout, notes, opts.gripNodes));
  files.push(...emitWorld(p, layout));
  files.push(...emitIcons(p, layout, notes, opts.assets));
  files.push(...emitAssets(p, layout, notes, opts.assets));
  files.push(...emitPublish(p, opts.assets));

  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, notes };
}

export function planAnimFiles(p: WeaponPackProject, opts: PlanOptions = {}): EmitResult {
  const names = p.animOnly?.names ?? {};
  const clips = Object.fromEntries(Object.entries(p.anims.clips).map(([id, c]) => [id, names[id] ? { ...c, animName: names[id] } : c]));
  const notes: string[] = [];
  const files = emitClips({ ...p, anims: { ...p.anims, clips } }, makeLayout(p.layout, p.meta.modId), notes, opts.baseClips, opts.assets)
    .map((f) => ({ ...f, path: f.path.split('/').pop() ?? f.path }));
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, notes };
}

export function animNameProblem(p: WeaponPackProject, clipId: string, name: string): string | null {
  if (!name.trim()) return 'Give it a name';
  if (!/^[A-Za-z0-9_.-]+$/.test(name)) return 'Letters, numbers, _ . and - only';
  const names = p.animOnly?.names ?? {};
  const taken = Object.values(p.anims.clips).some((c) => c.id !== clipId && (names[c.id] ?? c.animName).toLowerCase() === name.toLowerCase());
  return taken ? 'Another animation already has this name' : null;
}

function emitMeta(p: WeaponPackProject, layout: Layout): EmittedFile[] {
  const poster = p.meta.posterAssetId ? 'poster.png' : undefined;
  const icon = p.meta.iconAssetId ? 'icon.png' : undefined;
  return [
    { path: layout.modInfo(), bytes: enc.encode(emitModInfo(p.meta, poster, icon)), generator: 'meta/modinfo', markerStyle: 'none' },
  ];
}

export function unusedLooseModels(p: WeaponPackProject): Set<string> {
  const loose = Object.values(p.scripts.models).filter((m) => {
    const rec = p.assets.records[m.meshAssetId];
    return rec && rec.origin === 'imported' && !rec.externalPath;
  });
  if (!loose.length) return new Set();
  const named = JSON.stringify([p.scripts.items, p.gunworks, p.anims]);
  return new Set(loose.filter((m) => !named.includes(`"${m.id}"`) && !named.includes(`.${m.id}"`)).map((m) => m.id));
}

function emitScripts(p: WeaponPackProject, layout: Layout, notes: string[]): EmittedFile[] {
  const out: EmittedFile[] = [];
  const items = Object.values(derivedItems(p));
  const unused = unusedLooseModels(p);
  const models = Object.values(p.scripts.models).filter((m) => !unused.has(m.id));

  const byModule = new Map<string, ItemDef[]>();
  for (const it of items) {
    const list = byModule.get(it.module) ?? [];
    list.push(it);
    byModule.set(it.module, list);
  }

  for (const [module, list] of [...byModule].sort((a, b) => a[0].localeCompare(b[0]))) {
    for (const [file, kinds] of ITEM_FILES) {
      const subset = list.filter((i) => kinds.has(i.kind));
      if (!subset.length) continue;
      out.push(text(layout.script(`items/${file}`), emitItemScript(module, subset), 'scripts/items', 'script'));
    }
  }

  if (models.length) {
    const module = p.layout.defaultModule;
    const body = emitModelScript(module, models, (m) => modelPaths(p, m, notes));
    out.push(text(layout.script('models/models.txt'), body, 'scripts/models', 'script'));
  }
  return out;
}

const ITEM_FILES: Array<[string, Set<ItemDef['kind']>]> = [
  ['weapons.txt', new Set(['weapon'])],
  ['magazines.txt', new Set(['magazine', 'ammo'])],
  ['parts.txt', new Set(['weaponPart'])],
  ['props.txt', new Set(['reloadProp', 'fakeItem'])],
  ['spawners.txt', new Set(['spawner'])],
  ['items.txt', new Set(['generic'])],
];

function modelPaths(p: WeaponPackProject, m: ModelScriptDef, notes: string[]): { mesh: string; texture?: string } {
  const mesh = p.assets.records[m.meshAssetId];
  const tex = m.textureAssetId ? p.assets.records[m.textureAssetId] : undefined;
  if (!mesh) {
    notes.push(`Model "${m.id}" has no model file yet, so it won't show up in game.`);
    return { mesh: `weapons/${m.id}` };
  }
  if (mesh.origin === 'external' && !mesh.externalPath) {
    notes.push(`"${mesh.name}" comes from the game or a mod but has no file path, so it won't show up.`);
  }
  return { mesh: assetRef(mesh), texture: tex ? assetRef(tex) : undefined };
}

const stripExt = (f: string) => f.replace(/\.[^./]+$/, '');

const assetRef = (rec: AssetRecord): string =>
  (rec.externalPath ? stripExt(rec.externalPath) : `weapons/${stripExt(rec.fileName)}`);

function emitClips(
  p: WeaponPackProject,
  layout: Layout,
  notes: string[],
  readBase?: (name: string) => string | null,
  readAsset?: AssetBytes,
): EmittedFile[] {
  const used = new Set<string>();
  for (const entry of Object.values(p.gunworks.weapons)) {
    for (const profile of entry.reload) {
      for (const def of Object.values(profile.stages)) if (def?.clipId) used.add(def.clipId);
    }
  }
  for (const set of Object.values(p.anims.gripSets)) for (const id of set.clipIds) used.add(id);
  if (!used.size) return [];

  const out: EmittedFile[] = [];
  const seen = new Set<string>();
  for (const clipId of [...used].sort()) {
    const clip = p.anims.clips[clipId];
    if (!clip) continue;
    if (seen.has(clip.animName)) continue;
    seen.add(clip.animName);

    if (clip.source.kind === 'import') {
      out.push(...emitImportedClip(p, clip, clip.source, layout, notes, readAsset));
      continue;
    }
    if (clip.source.authored && !hasEdits(clip.source)) {
      const { assetId, propFix, sourceAnimName } = clip.source.authored;
      out.push(...emitImportedClip(p, clip, { kind: 'import', assetId, format: 'glb', propFix, sourceAnimName }, layout, notes, readAsset));
      continue;
    }

    const base = readBase?.(clip.source.baseClip);
    if (!base) {
      notes.push(`"${clip.animName}" wasn't built because its base "${clip.source.baseClip}" is missing from this project, so the reload T-poses in game. Rebuild the step in the Animation station.`);
      continue;
    }
    try {
      const baked = bakeClip(clip, base);
      notes.push(...baked.warnings);
      out.push(binary(layout.animClip(bakedFileName(clip)), xClipToGlb(baked.text, baked.animName), 'anim/clip'));
    } catch (e) {
      notes.push(`Couldn't build "${clip.animName}" (${e instanceof Error ? e.message : String(e)}). Rebuild the step in the Animation station.`);
    }
  }
  return out;
}

const nonZero = (v: number[]) => v.some((x) => Math.abs(x) > 1e-9);

export function hasEdits(source: Extract<ClipDef['source'], { kind: 'baseDelta' }>): boolean {
  if (Object.values(source.deltas).some((d) => nonZero(d.rot) || nonZero(d.pos))) return true;
  if (Object.values(source.keyframes ?? {}).some((keys) => keys.some((k) => nonZero(k.rot) || nonZero(k.pos)))) return true;
  if (source.lengthScale !== undefined && Math.abs(source.lengthScale - 1) > 1e-9) return true;
  return source.clipEnd !== undefined && source.clipEnd !== null;
}

function emitImportedClip(
  p: WeaponPackProject,
  clip: ClipDef,
  source: Extract<ClipDef['source'], { kind: 'import' }>,
  layout: Layout,
  notes: string[],
  readAsset?: AssetBytes,
): EmittedFile[] {
  const rec = p.assets.records[source.assetId];
  if (!rec) {
    notes.push(`"${clip.animName}" was left out because its file is missing, so the reload T-poses in game. Bring the file in again in the Animation station.`);
    return [];
  }
  if (!readAsset) return [];
  const bytes = readAsset(rec.id);
  if (!bytes) {
    notes.push(`"${clip.animName}" was left out because "${rec.fileName}" couldn't be read, so the reload T-poses in game. Bring the file in again.`);
    return [];
  }

  let out = bytes;
  if (source.propFix) {
    if (source.format !== 'glb') {
      notes.push(`"${clip.animName}" exported without the magazine socket fix, which only works on a .glb. If the magazine sits at the wrong angle, export it from Blender as .glb.`);
    } else {
      try {
        out = applyPropFix(bytes).bytes;
      } catch (e) {
        notes.push(`"${clip.animName}" exported without the magazine socket fix (${e instanceof Error ? e.message : String(e)}).`);
      }
    }
  }

  if (source.format === 'glb') {
    try {
      const file = loadGlb(out);
      const { was, changed } = renameAnimation(file, clip.animName);
      if (changed) out = rebuildGlb(file);
      if (changed && was) {
        notes.push(`The animation inside "${rec.fileName}" was renamed from "${was}" to "${clip.animName}" to match this reload step.`);
      }
    } catch (e) {
      notes.push(`"${clip.animName}" won't play: ${e instanceof Error ? e.message : String(e)}`);
      return [];
    }
  } else {
    const inside = source.sourceAnimName;
    if (inside && inside !== clip.animName) {
      notes.push(`"${rec.fileName}" holds an animation called "${inside}", and an .fbx can't be renamed, so this step won't play. Export it as .glb, or rename the animation to "${clip.animName}" in Blender.`);
    }
  }
  return [binary(layout.animClip(`${clip.animName}.${source.format}`), out, 'anim/clip')];
}

function emitGripSets(
  p: WeaponPackProject,
  layout: Layout,
  notes: string[],
  candidates?: GripNodes,
): EmittedFile[] {
  const sets = Object.values(p.anims.gripSets).filter((s) => s.clipIds.length);
  if (!sets.length) return [];

  const out: EmittedFile[] = [];
  for (const set of sets.sort((a, b) => a.id.localeCompare(b.id))) {
    const editedMap = new Map<string, string>();
    for (const clipId of set.clipIds) {
      const clip = p.anims.clips[clipId];
      if (!clip) continue;
      if (clip.source.kind !== 'baseDelta') {
        notes.push(`"${set.namePrefix}" can't use "${clip.animName}". Build held poses from the game's own animations.`);
        continue;
      }
      editedMap.set(clip.gripClip ?? clip.source.baseClip, clip.animName);
    }
    if (!editedMap.size) continue;

    if (!candidates) {
      notes.push(`"${set.namePrefix}" couldn't be set up, so the gun is held the way it is now.`);
      continue;
    }

    const animId = set.animId || set.namePrefix;
    const picked = selectGripCandidates(candidates(), editedMap);
    if (!picked.length) {
      notes.push(`"${set.namePrefix}" matched none of the game's poses, so it wasn't written. Build it from poses the game uses.`);
      continue;
    }

    const wired = wireGripSet(picked, editedMap, {
      animId, prefix: set.namePrefix, priority: set.priority || 100,
    });
    notes.push(...wired.warnings);
    for (const node of wired.nodes) {
      out.push(binary(
        layout.animNode(node.state, `${node.nodeName}.xml`),
        enc.encode(toPrettyXml(node.clone)),
        'anim/grip-node',
      ));
    }
  }
  return out;
}

function emitWorld(p: WeaponPackProject, layout: Layout): EmittedFile[] {
  const out: EmittedFile[] = [];

  const dist = emitDistribution(p);
  if (dist) out.push(text(layout.serverLua('Distribution.lua'), dist, 'lua/distribution', 'lua'));

  const mounts = emitForeignMounts(p);
  if (mounts) out.push(text(layout.sharedLua('ExtendMounts.lua'), mounts, 'lua/mounts', 'lua'));

  for (const t of emitTranslations(p.i18n)) {
    out.push({
      path: layout.translation(t.lang, t.file),
      bytes: enc.encode(t.body),
      generator: 'i18n/translation',
      markerStyle: 'none',
    });
  }
  for (const lang of p.i18n.languages) {
    if (!emitTranslations(p.i18n).some((t) => t.lang === lang)) continue;
    out.push({
      path: layout.translation(lang, 'language.txt'),
      bytes: enc.encode(emitLanguageFile(lang)),
      generator: 'i18n/language',
      markerStyle: 'none',
    });
  }

  const sandbox = emitSandboxOptions(p.meta.modId, p.world.sandbox);
  if (sandbox) {
    out.push({
      path: layout.buildMedia('sandbox-options.txt'),
      bytes: enc.encode(sandbox),
      generator: 'world/sandbox',
      markerStyle: 'none',
    });
  }

  const sounds = emitSoundScript(p.layout.defaultModule, Object.values(p.scripts.sounds), (assetId) => {
    const rec = p.assets.records[assetId];
    return rec ? `media/sound/${rec.fileName}` : null;
  });
  if (sounds) out.push(text(layout.script('sound/sounds.txt'), sounds, 'scripts/sounds', 'script'));

  const carried = (p.scripts.verbatim ?? []).filter((b) => b.type === 'craftRecipe');
  const recipes = emitRecipeScript(p.layout.defaultModule, projectRecipes(p), carried);
  if (recipes) out.push(text(layout.script('crafting/recipes.txt'), recipes, 'scripts/recipes', 'script'));

  const others = (p.scripts.verbatim ?? []).filter((b) => b.type !== 'craftRecipe');
  for (const type of [...new Set(others.map((b) => b.type))].sort()) {
    const body = verbatimScript(others.filter((b) => b.type === type));
    out.push(text(layout.script(`carried/${type}.txt`), body, 'scripts/verbatim', 'script'));
  }

  return out;
}

export function verbatimScript(blocks: Array<{ module: string; text: string }>): string {
  const out: string[] = [];
  for (const module of [...new Set(blocks.map((b) => b.module))].sort()) {
    out.push(`module ${module}`, '{', blocks.filter((b) => b.module === module).map((b) => b.text).join('\n\n'), '}', '');
  }
  return out.join('\n');
}

interface StagePlan {
  stage: ReloadStage;
  animName: string;
  events?: ClipEvent[];
  blendTime?: number;
  forward?: boolean;
}

export function drivenStages(profile: ReloadProfile): ReloadStage[] {
  const out: ReloadStage[] = ['load'];
  if (isMagArchetype(profile.archetype)) {
    if (profile.shortRackAfterInsert) out.push('loadShort');
    out.push('rack', 'unload');
  } else if (profile.autoRack !== false && defaultBaseClip(profile.archetype, 'rack')) {
    out.push('rack');
  }
  return out;
}

export const emittedStages = (p: WeaponPackProject, profile: ReloadProfile): Set<ReloadStage> =>
  new Set(stagesToEmit(p, profile, []).map((s) => s.stage));

function magTransfers(p: WeaponPackProject, profile: ReloadProfile, events: ClipEvent[]): ClipEvent[] {
  const isMag = (v?: string) => !!v && (v === profile.magItem || p.scripts.items[v]?.kind === 'magazine');
  const part = profile.style === 'attachments' && profile.attachments?.magPart
    ? profile.attachments.parts?.[profile.attachments.magPart]?.itemType
    : undefined;
  const at = (e: ClipEvent) => e.timePc ?? (e.time === 'End' ? 1 : 0);
  const heldIn = new Map<string, string>();
  const out: ClipEvent[] = [];
  for (const e of [...events].sort((a, b) => at(a) - at(b))) {
    if (e.event === 'gwSetProp' || e.event === 'gwSetHandProp') {
      for (const [item, slot] of heldIn) if (slot === e.event) heldIn.delete(item);
      if (e.value) heldIn.set(e.value, e.event);
    }
    if ((e.event !== 'gwPartToGun' && e.event !== 'gwPartToHand') || !isMag(e.value)) { out.push(e); continue; }
    const sprite = e.event === 'gwPartToGun' ? profile.sprite?.loaded : profile.sprite?.unloaded;
    const swap = part ? { ...e, event: 'changeWeaponPart', value: part }
      : profile.style === 'sprite' && sprite ? { ...e, event: 'changeWeaponSprite', value: sprite } : null;
    if (!swap) { out.push(e); continue; }
    out.push(swap);
    const slot = e.event === 'gwPartToGun' ? heldIn.get(e.value!) : undefined;
    if (slot) { out.push({ event: slot, timePc: at(e), value: '' }); heldIn.delete(e.value!); }
  }
  return out;
}

const MAGAZINE_SEATS_AT = 0.3;

function seatMagazine(profile: ReloadProfile, stage: string, events: ClipEvent[]): ClipEvent[] {
  if (stage !== 'load' && stage !== 'loadShort') return events;
  const key = profile.style === 'attachments' ? profile.attachments?.magPart : undefined;
  const part = key ? profile.attachments?.parts?.[key]?.itemType : undefined;
  if (!part || !isMagArchetype(profile.archetype)) return events;
  if (events.some((e) => e.event === 'changeWeaponPart' || e.event === 'changeWeaponAttachmentState')) return events;
  return [...events, { event: 'changeWeaponPart', timePc: MAGAZINE_SEATS_AT, value: part }];
}

function stagesToEmit(p: WeaponPackProject, profile: ReloadProfile, notes: string[]): StagePlan[] {
  const out: StagePlan[] = [];
  for (const [stage, def] of Object.entries(profile.stages)) {
    if (!def?.clipId) continue;
    if (isAppOnlyStage(profile.archetype, stage as ReloadStage)) continue;
    const clip = p.anims.clips[def.clipId];
    if (!clip) continue;
    const events = seatMagazine(profile, stage, magTransfers(p, profile, clip.events));
    out.push({ stage: stage as ReloadStage, animName: clip.animName, events, blendTime: def.blendTime, ...(clip.reverseOf ? { forward: true } : {}) });
  }

  const built = new Set(out.map((s) => s.stage));
  const load = out.find((s) => s.stage === 'load');
  if (!load) return out;
  const mag = isMagArchetype(profile.archetype);

  if (mag && profile.shortRackAfterInsert && !built.has('loadShort')) {
    notes.push(`"${profile.animId}" plays the fast reload whenever the gun is empty, using your reload animation. Build the fast reload step to make them differ.`);
    out.push({ ...load, stage: 'loadShort' });
  }

  if ((mag || profile.autoRack !== false) && !built.has('rack')) {
    const stock = defaultBaseClip(profile.archetype, 'rack');
    if (stock) {
      if (mag) notes.push(`"${profile.animId}" has no Rack step, so it uses the game's own racking animation. Build the Rack step to replace it.`);
      out.push({ stage: 'rack', animName: stock });
    } else if (mag) {
      notes.push(`"${profile.animId}" has no Rack step and there's no standard one for this gun, so the reload stops after the magazine goes in. Build the Rack step.`);
    }
  }

  if (mag && !built.has('unload')) {
    const events = (load.events ?? []).filter((e) => e.event === 'changeWeaponPart' || e.event === 'changeWeaponAttachmentState');
    out.push({ stage: 'unload', animName: load.animName, events, blendTime: undefined });
  }
  return out;
}

function emitAnimNodes(p: WeaponPackProject, layout: Layout, notes: string[]): EmittedFile[] {
  const out: EmittedFile[] = [];
  const seen = new Set<string>();

  for (const entry of Object.values(p.gunworks.weapons)) {
    for (const profile of entry.reload) {
      if (isPlaceholderReload(profile)) continue;
      for (const plan of stagesToEmit(p, profile, notes)) {
        const node = stageNode({
          animId: profile.animId,
          stage: plan.stage,
          animName: plan.animName,
          events: plan.events,
          blendTime: plan.blendTime,
          reverse: plan.stage === 'unload' && isMagArchetype(profile.archetype) && !plan.forward,
          magazine: isMagArchetype(profile.archetype),
        });
        if (seen.has(node.nodeName)) continue;
        seen.add(node.nodeName);
        out.push({
          path: layout.animNode('actions', nodeFileName(node)),
          bytes: enc.encode(emitAnimNode(node)),
          generator: 'anim/node',
          markerStyle: 'none',
        });
      }
    }
  }
  return out;
}

function emitIcons(p: WeaponPackProject, layout: Layout, notes: string[], read?: AssetBytes): EmittedFile[] {
  const out: EmittedFile[] = [];
  const seen = new Set<string>();
  for (const item of Object.values(derivedItems(p))) {
    if (!item.icon || !item.iconAssetId) continue;
    if (seen.has(item.icon)) continue;
    const rec = p.assets.records[item.iconAssetId];
    if (!rec) continue;
    if (!read) continue;
    const bytes = read(rec.id);
    if (!bytes) {
      notes.push(`Couldn't read the icon for "${item.name}", so it shows as a blank square.`);
      continue;
    }
    seen.add(item.icon);
    out.push(binary(layout.icon(item.icon), bytes, 'assets/icon'));
  }
  return out;
}

function emitAssets(p: WeaponPackProject, layout: Layout, notes: string[], read?: AssetBytes): EmittedFile[] {
  const out: EmittedFile[] = [];
  const iconAssetIds = new Set(
    Object.values(p.scripts.items).map((i) => i.iconAssetId).filter(Boolean) as string[],
  );
  const modelAssetIds = new Set<string>();
  const unused = unusedLooseModels(p);
  for (const m of Object.values(p.scripts.models)) {
    if (unused.has(m.id)) continue;
    modelAssetIds.add(m.meshAssetId);
    if (m.textureAssetId) modelAssetIds.add(m.textureAssetId);
  }

  for (const rec of Object.values(p.assets.records)) {
    if (rec.origin === 'external') continue;
    if (iconAssetIds.has(rec.id) && !modelAssetIds.has(rec.id)) continue;
    if (rec.kind === 'image' && rec.id !== p.meta.posterAssetId && rec.id !== p.meta.iconAssetId && !modelAssetIds.has(rec.id)) continue;
    if ((rec.kind === 'mesh' || rec.kind === 'texture') && rec.origin === 'imported' && !rec.externalPath && !modelAssetIds.has(rec.id)) continue;
    if (rec.kind === 'clip') continue;
    if (!read) continue;
    const bytes = read(rec.id);
    if (!bytes) {
      notes.push(`Couldn't read "${rec.name}", so it wasn't copied into the project.`);
      continue;
    }
    const path = assetPathFor(layout, rec.kind, rec.externalPath || rec.fileName);
    if (path) out.push(binary(path, bytes, `assets/${rec.kind}`));
  }
  return out;
}

function assetPathFor(layout: Layout, kind: string, rel: string): string | null {
  const inWeapons = rel.includes('/') ? rel : `weapons/${rel}`;
  switch (kind) {
    case 'mesh': return layout.model(inWeapons);
    case 'texture': return layout.texture(inWeapons);
    case 'sound': return layout.sound(rel);
    case 'clip': return layout.animClip(rel);
    case 'image': return layout.packRoot(rel);
    default: return null;
  }
}

export function fileTree(files: EmittedFile[]): Array<{ path: string; bytes: number; generator: string }> {
  return files.map((f) => ({ path: f.path, bytes: f.bytes.length, generator: f.generator }));
}
