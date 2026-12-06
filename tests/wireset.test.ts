import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { flattenSource } from '@core/anim/flatten';
import { childText, parseXml, toPrettyXml, type XmlElement } from '@core/anim/xml';
import {
  addGatedTransitions, allAnimNames, GRIP_VARIABLE, gripAnimId, gripCloneName, isGripClone,
  makeGripClone, needsSneakFalse, poseAnimNames, selectGripCandidates, wireGripSet,
  type GripCandidate,
} from '@core/anim/wireset';
import { planFiles } from '@core/emit/plan';
import { cleanClipName } from '@core/anim/clean-base';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const PLAYER_DIR = path.join(INSTALL, 'media/AnimSets/player');
const NA = process.env.PZ_NA_GUNS || 'c:/dev/mods/N-A-Guns';
const NA_SETS = path.join(NA, '42.13/media/AnimSets/player');
const NA_CLIPS = path.join(NA, 'common/media/anims_X/Bob');
const PREFIX = 'SMGForegrip';

const MODS = process.env.PZ_MODS_DIR || 'c:/dev/mods';

const haveInstall = fs.existsSync(PLAYER_DIR);
const haveGolden = haveInstall && fs.existsSync(NA_SETS) && fs.existsSync(NA_CLIPS);

const el = (src: string) => parseXml(src);

function xmlFilesUnder(dir: string): string[] {
  const out: string[] = [];
  (function walk(d: string) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.toLowerCase().endsWith('.xml')) out.push(p);
    }
  })(dir);
  return out;
}

function animSetRoots(base: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(base)) return out;
  (function walk(d: string) {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name === '.git' || e.name === 'node_modules') continue;
      const p = path.join(d, e.name);
      if (e.name.toLowerCase() === 'player' && path.basename(d).toLowerCase() === 'animsets') out.push(p);
      else walk(p);
    }
  })(base);
  return out;
}

async function flattenRoots(roots: Array<{ dir: string; modId?: string }>): Promise<GripCandidate[]> {
  const out: GripCandidate[] = [];
  for (const { dir: root, modId } of roots) {
    const read = async (rel: string): Promise<string | null> => {
      const abs = path.join(root, rel);
      return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
    };
    for (const abs of xmlFilesUnder(root)) {
      const rel = path.relative(root, abs).replace(/\\/g, '/');
      let flat: XmlElement;
      try {
        flat = await flattenSource(rel, fs.readFileSync(abs, 'utf8'), read);
      } catch {
        continue;
      }
      const name = childText(flat, 'm_Name')?.trim() || path.basename(rel, '.xml');
      const dir = path.dirname(rel);
      const state = dir === '.' ? '' : dir.replace(/\\/g, '/');
      out.push({ state, nodeName: name, flat, modId });
    }
  }
  return out;
}

const MOD_ROOTS = animSetRoots(MODS)
  .filter((r) => !path.resolve(r).startsWith(path.resolve(NA)))
  .filter((r) => !fs.existsSync(path.join(MODS, path.relative(MODS, r).split(path.sep)[0], '.rcpz', 'project.json')))
  .map((dir) => ({ dir, modId: path.relative(MODS, dir).split(path.sep)[0] }));

function goldenEditedMap(): Map<string, string> {
  const map = new Map<string, string>();
  for (const f of fs.readdirSync(NA_CLIPS)) {
    if (!f.startsWith(`${PREFIX}_`)) continue;
    const stem = f.replace(/\.[^.]+$/, '');
    map.set(`Bob_${stem.slice(PREFIX.length + 1)}`, stem);
  }
  return map;
}

describe('what a grip set clones', () => {
  it('selects on the pose, not on anything the node merely blends through', () => {
    const node = el(`<animNode>
      <m_Name>IdleRifle</m_Name>
      <m_AnimName>Bob_IdleRifle</m_AnimName>
      <m_2DBlends><m_AnimName>Bob_IdleRifle_Up</m_AnimName></m_2DBlends>
      <m_Transitions><m_Target>aim_rifle</m_Target><m_AnimName>Bob_IdleToAim</m_AnimName></m_Transitions>
    </animNode>`);
    expect(poseAnimNames(node)).toEqual(['Bob_IdleRifle', 'Bob_IdleRifle_Up']);
  });

  it('guards an upright idle against the crouch node, and leaves aim alone', () => {
    const idle = el(`<animNode><m_Name>IdleRifle</m_Name>
      <m_Transitions><m_Target>sneakIdleRifle</m_Target></m_Transitions></animNode>`);
    expect(needsSneakFalse(idle, 'IdleRifle')).toBe(true);

    const aim = el(`<animNode><m_Name>aim_rifle</m_Name>
      <m_Transitions><m_Target>sneakIdle</m_Target></m_Transitions></animNode>`);
    expect(needsSneakFalse(aim, 'aim_rifle')).toBe(false);
  });

  it('does not guard a node that already decides for itself', () => {
    const node = el(`<animNode><m_Name>IdleRifle</m_Name>
      <m_Conditions><m_Name>sneaking</m_Name><m_Type>BOOL</m_Type><m_Value>true</m_Value></m_Conditions>
      <m_Transitions><m_Target>sneakIdleRifle</m_Target></m_Transitions></animNode>`);
    expect(needsSneakFalse(node, 'IdleRifle')).toBe(false);
  });

  it('adds a transition to the gated twin and KEEPS the vanilla one', () => {
    const clone = el(`<animNode><m_Name>aim_rifle_G</m_Name>
      <m_Transitions><m_Target>IdleRifle</m_Target><m_blendInTime>0.3</m_blendInTime></m_Transitions>
      <m_Transitions><m_Target>sneakIdle</m_Target></m_Transitions></animNode>`);
    const added = addGatedTransitions(clone, new Map([['IdleRifle', 'IdleRifle_G']]));
    expect(added).toBe(1);
    const targets = clone.children.filter((c) => c.tag === 'm_Transitions')
      .map((c) => childText(c, 'm_Target'));
    expect(targets).toEqual(['IdleRifle', 'IdleRifle_G', 'sneakIdle']);
    expect(childText(clone.children[2], 'm_blendInTime')).toBe('0.3');
  });

  it('gates on a STRING variable, ahead of the node own conditions', () => {
    const node = el(`<animNode><m_Name>IdleRifle</m_Name><m_AnimName>Bob_IdleRifle</m_AnimName>
      <m_Conditions><m_Name>Weapon</m_Name><m_Type>STRING</m_Type><m_Value>firearm</m_Value></m_Conditions>
    </animNode>`);
    const { clone, nodeName } = makeGripClone(node, 'IdleRifle', new Map([['Bob_IdleRifle', 'G_IdleRifle']]), 'MyGrip', 'G');
    expect(nodeName).toBe('IdleRifle_G');
    expect(childText(clone, 'm_AnimName')).toBe('G_IdleRifle');
    expect(childText(clone, 'm_ConditionPriority')).toBe('100');
    const conds = clone.children.filter((c) => c.tag === 'm_Conditions');
    expect(childText(conds[0], 'm_Name')).toBe(GRIP_VARIABLE);
    expect(childText(conds[0], 'm_StringValue')).toBe('MyGrip');
    expect(childText(conds[1], 'm_Name')).toBe('Weapon');
    expect(gripAnimId(clone)).toBe('MyGrip');
    expect(isGripClone(clone)).toBe(true);
    expect(isGripClone(node)).toBe(false);
  });

  it('reports an either/or condition rather than quietly guessing where the gate goes', () => {
    const node = el(`<animNode><m_Name>X</m_Name><m_AnimName>Bob_A</m_AnimName>
      <m_Conditions><m_Type>OR</m_Type><m_Name>g</m_Name></m_Conditions></animNode>`);
    const { warnings } = wireGripSet(
      [{ state: 'idle', nodeName: 'X', flat: node }],
      new Map([['Bob_A', 'G_A']]), { animId: 'G', prefix: 'G' },
    );
    expect(warnings.join(' ')).toMatch(/either\/or/);
  });
});

describe.skipIf(!haveGolden)('the SMGForegrip grip N-A-Guns ships', () => {
  it('selects exactly the nodes the shipped grip has, and writes them identically', async () => {
    const editedMap = goldenEditedMap();
    expect(editedMap.size).toBeGreaterThan(50);

    const shipped = new Map<string, string>();
    for (const abs of xmlFilesUnder(NA_SETS)) {
      const text = fs.readFileSync(abs, 'utf8');
      const root = parseXml(text);
      if (!isGripClone(root)) continue;
      const name = childText(root, 'm_Name')?.trim() ?? path.basename(abs, '.xml');
      const state = path.relative(NA_SETS, path.dirname(abs)).replace(/\\/g, '/');
      shipped.set(`${state}/${name}`, text);
    }
    expect(shipped.size).toBeGreaterThan(100);

    const all = await flattenRoots([{ dir: PLAYER_DIR }, ...MOD_ROOTS]);
    const candidates = selectGripCandidates(all, editedMap);

    const wired = wireGripSet(candidates, editedMap, { animId: PREFIX, prefix: PREFIX });

    const mine = new Set(wired.nodes.map((n) => `${n.state}/${n.nodeName}`));
    const missing = [...shipped.keys()].filter((n) => !mine.has(n));
    const extra = [...mine].filter((n) => !shipped.has(n));
    expect({ missing, extra }).toEqual({ missing: [], extra: [] });

    const diffs: string[] = [];
    const modDiffs: string[] = [];
    for (const node of wired.nodes) {
      const want = shipped.get(`${node.state}/${node.nodeName}`)!;
      const got = toPrettyXml(node.clone);
      const wantLines = want.replace(/\r\n/g, '\n').split('\n');
      const gotLines = got.split('\n');
      if (wantLines.join('\n').trimEnd() === gotLines.join('\n').trimEnd()) continue;
      const at = wantLines.findIndex((l, i) => l !== gotLines[i]);
      const line = `${node.state}/${node.nodeName} line ${at + 1}: shipped ${JSON.stringify(wantLines[at])} vs ours ${JSON.stringify(gotLines[at])}`;
      (node.modId ? modDiffs : diffs).push(line);
    }
    expect(diffs.slice(0, 5)).toEqual([]);
    for (const d of modDiffs) console.log(`  from a mod, so not asserted: ${d}`);

    const fromMods = wired.nodes.filter((n) => n.modId).length;
    console.log(`  SMGForegrip: ${wired.nodes.length} nodes (${fromMods} from mods), ${wired.gatedTransitions} gated transitions, ${wired.warnings.length} warnings`);
  }, 120000);
});

describe.skipIf(!haveInstall)('the vanilla tree', () => {
  it('names a clone after the node it came from', () => {
    expect(gripCloneName('IdleRifle', 'MyGrip')).toBe('IdleRifle_MyGrip');
  });
});

describe.skipIf(!haveInstall)('a grip set in the export', () => {
  async function packWithGrip() {
    let p = emptyProject({ modId: 'GripPack', name: 'Grip Pack', author: 'me', layoutKind: 'contents' });
    const gun = gunFromRecipe(recipeById('assault-rifle')!, p, { displayName: 'Grip Rifle' });
    p = applyPatch(p, addGunPatch(gun, p)).next;

    for (const [id, base] of [['c1', 'Bob_IdleRifle'], ['c2', 'Bob_IdleAimRifle']] as const) {
      p = applyPatch(p, setPath('clip', ['anims', 'clips', id], {
        id, animName: `MyGrip_${base.slice(4)}`, lengthSeconds: 1, events: [],
        source: { kind: 'baseDelta', baseClip: base, baseFrom: 'vanilla', deltas: {}, order: 'XYZ', mode: 'post' },
      })).next;
    }
    p = applyPatch(p, setPath('grip', ['anims', 'gripSets', 'g1'], {
      id: 'g1', namePrefix: 'MyGrip', animId: 'MyGrip', variable: GRIP_VARIABLE,
      priority: 100, clipIds: ['c1', 'c2'],
    })).next;
    return p;
  }

  it('writes the nodes, ships the poses, and gates both on the same grip', async () => {
    const project = await packWithGrip();
    const nodes = await flattenRoots([{ dir: PLAYER_DIR }]);
    const readBase = (name: string) => {
      const f = path.join(PLAYER_DIR, '..', '..', 'anims_X/Bob', `${name}.x`);
      return fs.existsSync(f) ? fs.readFileSync(f, 'latin1') : null;
    };

    const { files, notes } = planFiles(project, { gripNodes: () => nodes, baseClips: readBase });

    const clones = files.filter((f) => f.generator === 'anim/grip-node');
    expect(clones.length).toBeGreaterThan(10);
    expect(clones.every((f) => f.path.includes('AnimSets/player/'))).toBe(true);
    expect(clones.every((f) => f.path.endsWith('_MyGrip.xml'))).toBe(true);

    for (const f of clones) {
      expect(gripAnimId(parseXml(new TextDecoder().decode(f.bytes)))).toBe('MyGrip');
    }

    const shipped = new Set(files
      .filter((f) => f.path.includes('anims_X/Bob/'))
      .map((f) => path.basename(f.path).replace(/\.[^.]+$/, '')));
    expect(shipped.has('MyGrip_IdleRifle')).toBe(true);
    expect(shipped.has('MyGrip_IdleAimRifle')).toBe(true);

    const named = new Set(clones.flatMap((f) =>
      allAnimNames(parseXml(new TextDecoder().decode(f.bytes)))).filter((a) => a.startsWith('MyGrip_')));
    const dangling = [...named].filter((a) => !shipped.has(a));
    expect(dangling).toEqual([]);
    expect(notes.filter((n) => /MyGrip/.test(n))).toEqual([]);
  }, 120000);

  it('wires a grip built the way the app builds it, on a cleaned base', async () => {
    let p = await packWithGrip();
    for (const [id, base] of [['c1', 'Bob_IdleRifle'], ['c2', 'Bob_IdleAimRifle']] as const) {
      p = applyPatch(p, setPath('clip', ['anims', 'clips', id, 'source'], {
        kind: 'baseDelta', baseClip: cleanClipName(base), baseFrom: 'cleanBase', deltas: {}, order: 'XYZ', mode: 'post',
      })).next;
      p = applyPatch(p, setPath('grip clip', ['anims', 'clips', id, 'gripClip'], base)).next;
    }
    const nodes = await flattenRoots([{ dir: PLAYER_DIR }]);
    const { files, notes } = planFiles(p, { gripNodes: () => nodes });
    expect(files.filter((f) => f.generator === 'anim/grip-node').length).toBeGreaterThan(10);
    expect(notes.filter((n) => /matched none/.test(n))).toEqual([]);
  }, 120000);

  it('says so rather than shipping a grip with no nodes', async () => {
    const { files, notes } = planFiles(await packWithGrip(), {});
    expect(files.filter((f) => f.generator === 'anim/grip-node')).toHaveLength(0);
    expect(notes.join(' ')).toMatch(/couldn't be set up/);
  });
});
