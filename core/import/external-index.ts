import { parseScriptFile } from '../scripts/item-parse';
import { flattenNode } from '../anim/flatten';
import { childText, childrenOf, type XmlElement } from '../anim/xml';
import { GUNWORKS_RECEIVERS, scanCalls } from '../lua/lua-scan';
import { captureRegistrationLua, isRetirable } from '../lua/lua-sandbox';
import { captureDistributionLua, readLootContainers } from '../lua/distribution-sandbox';
import { verbatimBlocks } from '../scripts/verbatim';
import { scanLuaSpawns } from '../lua/spawn-scan';
import type {
  AmmoTypeReg, ClipEvent, ExternalIndex, ExternalMod, ImportedAnimNode, ImportedGwCall, WholeModReading,
} from '../model/project';

export interface ScanSource {
  id: string;
  isMod: boolean;
  modId?: string;
  modName?: string;
  rootName?: string;
  listDir(relDir: string): Promise<Array<{ name: string; kind: 'file' | 'dir' }>>;
  readText(relPath: string): Promise<string>;
}

export interface ScanOptions {
  onProgress?: (p: { source: string; step: string; count: number }) => void;
  skipAnimSets?: boolean;
  maxFiles?: number;
  keepProps?: boolean;
  runRegistrations?: boolean;
  whole?: boolean;
}

const ANIM_EXTS = new Set(['.x', '.fbx', '.glb', '.gltf']);

const FRAMEWORK_MOD_IDS = new Set(['SWMG', 'Gunworks_gang_framework', 'Gunworks-gang']);
const ext = (n: string) => { const i = n.lastIndexOf('.'); return i < 0 ? '' : n.slice(i).toLowerCase(); };
const baseNoExt = (n: string) => { const i = n.lastIndexOf('.'); return i < 0 ? n : n.slice(0, i); };

async function walk(src: ScanSource, relRoot: string, onFile: (rel: string, name: string) => Promise<void>, budget: { left: number }) {
  let entries: Array<{ name: string; kind: 'file' | 'dir' }>;
  try { entries = await src.listDir(relRoot); } catch { return; }
  for (const e of entries) {
    if (budget.left <= 0) return;
    const rel = relRoot ? `${relRoot}/${e.name}` : e.name;
    if (e.kind === 'dir') await walk(src, rel, onFile, budget);
    else { budget.left--; await onFile(rel, e.name); }
  }
}

async function realSubdir(src: ScanSource, relLower: string): Promise<string | null> {
  let real = '';
  for (const seg of relLower.toLowerCase().split('/').filter(Boolean)) {
    let entries: Array<{ name: string; kind: 'file' | 'dir' }>;
    try { entries = await src.listDir(real); } catch { return null; }
    const hit = entries.find((e) => e.name.toLowerCase() === seg && e.kind === 'dir');
    if (!hit) return null;
    real = real ? `${real}/${hit.name}` : hit.name;
  }
  return real;
}

export async function buildExternalIndex(sources: ScanSource[], opts: ScanOptions = {}): Promise<ExternalIndex> {
  const report = opts.onProgress ?? (() => {});
  const cap = opts.maxFiles ?? 20000;

  const out: ExternalIndex = {
    mods: [], items: {}, models: {}, animNodes: {}, clips: {},
    gunworksCalls: [], reloadRegs: [], ammoTypes: [], itemTags: [], lootContainers: {},
  };
  const ammoTypes = new Map<string, AmmoTypeReg>();
  const itemTags = new Set<string>();
  const whole: WholeModReading | undefined = opts.whole
    ? { verbatim: [], translations: [], modInfo: [], lua: [], spawns: [], scripts: [], nodes: [], clips: [], files: [] }
    : undefined;

  for (const src of sources) {
    const label = src.modName ?? src.modId ?? (src.isMod ? src.id : 'Game install');
    const modPath = (rel: string) => (src.rootName ? `${src.rootName}/${rel}` : rel);

    if (whole) await readWhole(src, whole, modPath, cap);

    const scriptsDir = await realSubdir(src, 'media/scripts');
    if (scriptsDir) {
      const budget = { left: cap };
      await walk(src, scriptsDir, async (rel, name) => {
        if (ext(name) !== '.txt') return;
        let text: string;
        try { text = await src.readText(rel); } catch { return; }
        const parsed = parseScriptFile(text, rel, src.modId, { keepProps: opts.keepProps });
        for (const it of parsed.items) if (!out.items[it.fullType]) out.items[it.fullType] = it;
        for (const m of parsed.models) if (!out.models[m.name]) out.models[m.name] = m;
        if (whole) {
          const blocks = verbatimBlocks(text);
          for (const b of blocks) whole.verbatim.push({ ...b, file: modPath(rel) });
          whole.scripts.push({
            path: modPath(rel),
            items: parsed.items.map((i) => i.fullType),
            models: parsed.models.map((m) => m.name),
            verbatim: blocks.length,
          });
        }
      }, budget);
      report({ source: label, step: 'scripts', count: Object.keys(out.items).length });
    }

    for (const cand of ['media/registries.lua', 'media/Registries.lua']) {
      try {
        const text = await src.readText(cand);
        for (const m of text.matchAll(/AmmoType\.register\s*\(\s*["']([^"']+)["']\s*(?:,\s*["']([^"']+)["'])?/g)) {
          if (!ammoTypes.has(m[1])) ammoTypes.set(m[1], { id: m[1], item: m[2] ?? '' });
        }
        for (const m of text.matchAll(/ItemTag\.register\s*\(\s*["']([^"']+)["']/g)) itemTags.add(m[1]);
        if (whole && !whole.registriesPath) whole.registriesPath = modPath(cand);
        break;
      } catch {  }
    }

    const luaDir = FRAMEWORK_MOD_IDS.has(src.modId ?? '') ? null : await realSubdir(src, 'media/lua');
    if (luaDir) {
      const budget = { left: cap };
      await walk(src, luaDir, async (rel, name) => {
        if (!name.toLowerCase().endsWith('.lua')) return;
        let text: string;
        try { text = await src.readText(rel); } catch { return; }
        if (whole && src.isMod) {
          const reading = scanLuaSpawns(text);
          if (reading.placed.length || reading.turnsInto.length || reading.swapsIn?.length) whole.spawns.push({ path: modPath(rel), reading });
        }
        if (!mentionsGunworks(text)) return;
        for (const c of scanCalls(text, GUNWORKS_RECEIVERS)) {
          if (!isRegistrationFn(c.fn)) continue;
          out.gunworksCalls.push(toImportedCall(c, rel));
        }
        const loot = src.isMod && text.includes('ProceduralDistributions') ? captureDistributionLua(text, rel) : null;
        for (const name of loot?.defined ?? []) {
          if (!out.lootContainers[name]) out.lootContainers[name] = { rolls: 0, items: [], source: src.modId ?? src.id };
        }
        const pureLoot = loot?.pure && loot.placements.length ? loot.placements : [];
        if (opts.runRegistrations || whole) {
          const got = captureRegistrationLua(text, rel);
          if (opts.runRegistrations) out.reloadRegs!.push(...got.reloads);
          whole?.lua.push({
            path: modPath(rel), consumes: got.consumes, families: got.families, itemFamilies: got.itemFamilies,
            animatedParts: got.animatedParts, reloads: got.reloads.length, loot: pureLoot,
            retirable: isRetirable(got) || pureLoot.length > 0,
          });
        }
      }, budget);
      report({ source: label, step: 'lua', count: out.gunworksCalls.length });
    }

    if (!src.isMod) {
      try {
        const text = await src.readText('media/lua/server/Items/ProceduralDistributions.lua');
        for (const c of readLootContainers(text, 'ProceduralDistributions.lua') ?? []) {
          out.lootContainers[c.name] = { rolls: c.rolls, items: c.items, source: 'game' };
        }
        report({ source: label, step: 'loot', count: Object.keys(out.lootContainers).length });
      } catch {  }
    }

    const animsDir = await realSubdir(src, 'media/anims_x');
    if (animsDir) {
      const budget = { left: cap };
      await walk(src, animsDir, async (rel, name) => {
        const e = ext(name);
        if (!ANIM_EXTS.has(e)) return;
        const animName = baseNoExt(name);
        if (!out.clips[animName]) {
          out.clips[animName] = { animName, rel, format: e.slice(1), modId: src.modId };
        }
        whole?.clips.push({ animName, path: modPath(rel) });
      }, budget);
      report({ source: label, step: 'clips', count: Object.keys(out.clips).length });
    }

    if (!opts.skipAnimSets) {
      const setsDir = await realSubdir(src, 'media/AnimSets/player');
      if (setsDir) {
        const budget = { left: cap };
        const read = async (p: string): Promise<string | null> => {
          try { return await src.readText(`${setsDir}/${p}`); } catch { return null; }
        };
        await walk(src, setsDir, async (rel, name) => {
          if (!name.toLowerCase().endsWith('.xml')) return;
          const nodeRel = rel.slice(setsDir.length + 1);
          try {
            const el = await flattenNode(nodeRel, read);
            const node = toImportedNode(el, nodeRel, rel, src.modId);
            if (node && !out.animNodes[node.nodeName]) out.animNodes[node.nodeName] = node;
            if (node) whole?.nodes.push({ nodeName: node.nodeName, path: modPath(rel) });
          } catch {  }
        }, budget);
        report({ source: label, step: 'animsets', count: Object.keys(out.animNodes).length });
      }
    }

    if (src.isMod && src.modId) {
      const existing = out.mods.find((m) => m.modId === src.modId);
      if (existing) existing.roots.push(src.id);
      else out.mods.push(makeMod(src));
    }
  }

  out.ammoTypes = [...ammoTypes.values()].sort((a, b) => a.id.localeCompare(b.id));
  out.itemTags = [...itemTags].sort();
  if (whole) out.whole = whole;
  return out;
}

async function readWhole(
  src: ScanSource,
  whole: WholeModReading,
  modPath: (rel: string) => string,
  cap: number,
): Promise<void> {
  await walk(src, '', async (rel) => { whole.files.push(modPath(rel)); }, { left: cap * 4 });
  if (!whole.modInfoPath) {
    try {
      whole.modInfo = parseModInfo(await src.readText('mod.info'));
      whole.modInfoPath = modPath('mod.info');
    } catch {  }
  }
  const translateDir = await realSubdir(src, 'media/lua/shared/translate');
  if (!translateDir) return;
  await walk(src, translateDir, async (rel, name) => {
    if (ext(name) !== '.json') return;
    const lang = rel.slice(translateDir.length + 1).split('/')[0];
    let entries: Record<string, string>;
    try { entries = parseTranslationJson(await src.readText(rel)); } catch { return; }
    whole.translations.push({ lang, file: baseNoExt(name), entries, path: modPath(rel) });
  }, { left: cap });
}

export function parseModInfo(text: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const line of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i <= 0) continue;
    out.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
  }
  return out;
}

export function parseTranslationJson(text: string): Record<string, string> {
  const parsed: unknown = JSON.parse(text.replace(/^﻿/, '').replace(/,(\s*[}\]])/g, '$1'));
  const out: Record<string, string> = {};
  if (parsed && typeof parsed === 'object') {
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) if (typeof v === 'string') out[k] = v;
  }
  return out;
}

const GW_HINT = /\b(Gunworks|ReloadAnim|GripAnim|RateOfFire|StatsFactory|Ammo|Railing|Magazine|SpeedLoader|Bayonet|Underbarrel|FoldingStock|FoldingBipod|OrdnanceFactory|WeaponDistribution|ProceduralDistributions)\b/;
const mentionsGunworks = (text: string): boolean => GW_HINT.test(text);

const REGISTRATION_FN = /^(Register|SetExclusives|Insert|InsertMany|RemoveEverywhere|RemoveMany|SetChance|SetChanceMany)/;
const isRegistrationFn = (fn: string): boolean => REGISTRATION_FN.test(fn);

function toImportedCall(c: ReturnType<typeof scanCalls>[number], sourceFile: string): ImportedGwCall {
  return {
    system: c.receiver,
    fn: c.fn,
    args: c.args,
    sourceFile,
    range: c.range,
    confidence: c.confidence,
  };
}

function toImportedNode(el: XmlElement, nodeRel: string, sourceFile: string, modId?: string): ImportedAnimNode | null {
  const animName = childText(el, 'm_AnimName');
  const name = childText(el, 'm_Name') ?? baseNoExt(nodeRel.split('/').pop() ?? nodeRel);
  if (!name) return null;

  const conditions: Array<{ name: string; value: string }> = [];
  const valueOf = (c: XmlElement) => childText(c, 'm_Value') ?? childText(c, 'm_StringValue')
    ?? childText(c, 'm_BoolValue') ?? childText(c, 'm_FloatValue') ?? childText(c, 'm_ValueString');
  for (const group of [...childrenOf(el, 'm_Conditions'), ...childrenOf(el, 'm_BoolConditions')]) {
    const own = childText(group, 'm_Name');
    const entries = own ? [group] : group.children;
    for (const c of entries) {
      const n = childText(c, 'm_Name');
      if (n) conditions.push({ name: n, value: valueOf(c) ?? '' });
    }
  }
  const blend = childText(el, 'm_BlendTime');
  const reverse = childText(el, 'm_AnimReverse');

  const events: ClipEvent[] = [];
  for (const ev of childrenOf(el, 'm_Events')) {
    const event = childText(ev, 'm_EventName');
    if (!event) continue;
    const timePc = childText(ev, 'm_TimePc');
    const time = childText(ev, 'm_Time');
    events.push({
      event,
      timePc: timePc != null ? Number.parseFloat(timePc) : undefined,
      time: time === 'Start' || time === 'End' ? time : undefined,
      value: childText(ev, 'm_ParameterValue') ?? undefined,
    });
  }

  const state = nodeRel.includes('/') ? nodeRel.slice(0, nodeRel.lastIndexOf('/')) : '';
  return {
    state, nodeName: name, animName: animName ?? '', conditions, events, modId, sourceFile,
    ...(blend != null && Number.isFinite(Number.parseFloat(blend)) ? { blendTime: Number.parseFloat(blend) } : {}),
    ...(reverse === 'true' ? { reverse: true } : {}),
  };
}

function makeMod(src: ScanSource): ExternalMod {
  return {
    modId: src.modId!,
    name: src.modName ?? src.modId!,
    requires: [],
    buildFolders: [],
    roots: [src.id],
  };
}

export function externalGuns(idx: ExternalIndex): Array<{ fullType: string; modId?: string; sprite?: string }> {
  return Object.values(idx.items)
    .filter((i) => i.kind === 'weapon')
    .map((i) => ({ fullType: i.fullType, modId: i.modId, sprite: i.weaponSprite }))
    .sort((a, b) => a.fullType.localeCompare(b.fullType));
}

export function baseClips(idx: ExternalIndex, prefix = 'Bob_'): string[] {
  return Object.keys(idx.clips).filter((n) => n.startsWith(prefix)).sort();
}

export function itemIdClash(idx: ExternalIndex, fullType: string): { modId?: string; sourceFile: string } | null {
  const hit = idx.items[fullType];
  return hit ? { modId: hit.modId, sourceFile: hit.sourceFile } : null;
}
