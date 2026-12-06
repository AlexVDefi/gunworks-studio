import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { cleanBaseClip } from '../core/anim/clean-base';
import { bakeClip } from '../core/anim/bake';
import type { ClipDef } from '../core/model/project';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMS = path.join(INSTALL, 'media/anims_X/Bob');
const have = fs.existsSync(ANIMS);
const read = (n: string) => fs.readFileSync(path.join(ANIMS, `${n}.x`), 'latin1');

function animBlocks(t: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = /Animation\s*\w*\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    let i = m.index + m[0].length, depth = 1;
    while (i < t.length && depth > 0) { if (t[i] === '{') depth++; else if (t[i] === '}') depth--; i++; }
    const body = t.slice(m.index + m[0].length, i - 1);
    const bone = /^\s*\{\s*([A-Za-z0-9_]+)\s*\}/.exec(body)?.[1];
    if (bone) out.set(bone, body);
  }
  return out;
}

function keysOf(body: string, typeCode: number): Array<[number, number[]]> | null {
  const re = /AnimationKey\s*\w*\s*\{([\s\S]*?)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const b = m[1];
    const head = /^\s*(\d+)\s*;\s*(\d+)\s*;/.exec(b);
    if (!head || Number(head[1]) !== typeCode) continue;
    return [...b.matchAll(/(\d+)\s*;\s*\d+\s*;([-\d.,e ]+);;/g)]
      .map((r) => [Number(r[1]), r[2].split(',').map(Number)] as [number, number[]]);
  }
  return null;
}

function degBetween(a: number[], b: number[]): number {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return 2 * Math.acos(Math.min(1, d)) * (180 / Math.PI);
}

const PROP = 'Bip01_Prop1';
const WRONG = 'Bob_IdleRifle';
const RIGHT = 'Bob_AttackRifle';

const clipDef = (animName: string, baseClip: string): ClipDef => ({
  id: 'x', animName, lengthSeconds: 1, events: [],
  source: { kind: 'baseDelta', baseClip, baseFrom: 'cleanBase', deltas: {}, order: 'XYZ', mode: 'post' },
} as unknown as ClipDef);

describe.skipIf(!have)('what the grip build does to the gun bone', () => {
  it.each([WRONG, RIGHT])('%s: the stock clip drives the gun bone at all', (name) => {
    const b = animBlocks(read(name)).get(PROP);
    expect(b, `${name} has no ${PROP} track`).toBeTruthy();
    expect(keysOf(b!, 0), `${name}: ${PROP} has no rotation keys`).toBeTruthy();
  });

  it.each([WRONG, RIGHT])('%s: clean + bake leaves the gun bone where the game put it', (name) => {
    const stock = read(name);
    const cleaned = cleanBaseClip(name, stock);
    const baked = bakeClip(clipDef(`Bob_Probe_${name}`, cleaned.cleanClip), cleaned.text);

    const before = keysOf(animBlocks(stock).get(PROP)!, 0)!;
    const after = keysOf(animBlocks(baked.text).get(PROP)!, 0)!;

    expect(after.length, `${name}: ${PROP} key count changed`).toBe(before.length);
    const worst = before.reduce((mx, [, q], i) => Math.max(mx, degBetween(q, after[i][1])), 0);
    console.log(`${name}: ${PROP} ${before.length} rotation keys, worst drift through the build ${worst.toFixed(3)} deg`);
    expect(worst, `${name}: the build rotated the gun by ${worst.toFixed(1)} degrees`).toBeLessThan(0.5);
  });

  it('every rifle grip clip survives the build with its gun bone unmoved', () => {
    const CLIPS = [
      'Bob_IdleRifle', 'Bob_IdleAimRifle', 'Bob_IdleAimRifle_Up45', 'Bob_IdleAimRifle_Up75',
      'Bob_IdleAimRifle_Down', 'Bob_IdleAimRifle_Down75',
      'Bob_IdleToAim_Rifle', 'Bob_AimToIdle_Rifle',
      'Bob_AttackRifle', 'Bob_AttackRifleUp45', 'Bob_AttackRifleUp75',
      'Bob_AttackRifleDown45', 'Bob_AttackRifleDown75',
      'Bob_Reload_Rifle', 'Bob_Reload_Rifle_Load', 'Bob_Reload_Rifle_Rack',
      'Bob_RunRifle', 'Bob_WalkRifle', 'Bob_Equip_Rifle_Back',
    ].filter((c) => fs.existsSync(path.join(ANIMS, `${c}.x`)));

    const bad: string[] = [];
    for (const name of CLIPS) {
      const stock = read(name);
      const cleaned = cleanBaseClip(name, stock);
      const baked = bakeClip(clipDef(`Bob_Probe_${name}`, cleaned.cleanClip), cleaned.text);
      const before = keysOf(animBlocks(stock).get(PROP)!, 0)!;
      const afterBlock = animBlocks(baked.text).get(PROP);
      if (!afterBlock) { bad.push(`${name}: the build DROPPED the ${PROP} track`); continue; }
      const after = keysOf(afterBlock, 0);
      if (!after) { bad.push(`${name}: the build dropped ${PROP}'s rotation keys`); continue; }
      if (after.length !== before.length) {
        bad.push(`${name}: ${PROP} rotation keys ${before.length} -> ${after.length}`);
        continue;
      }
      const worst = before.reduce((mx, [, q], i) => Math.max(mx, degBetween(q, after[i][1])), 0);
      console.log(`${name.padEnd(24)} ${String(before.length).padStart(3)} keys, despiked ${String(cleaned.despiked).padStart(2)}, worst drift ${worst.toFixed(3)} deg`);
      if (worst >= 0.5) bad.push(`${name}: the build rotated the gun by ${worst.toFixed(1)} deg`);
    }
    expect(bad, `the build must not move the gun bone:\n  ${bad.join('\n  ')}`).toEqual([]);
  });

  it('reports the resting gun angle of every rifle grip clip', () => {
    const CLIPS = [
      'Bob_IdleRifle', 'Bob_IdleAimRifle', 'Bob_IdleAimRifle_Up45', 'Bob_IdleAimRifle_Down',
      'Bob_IdleToAim_Rifle', 'Bob_AimToIdle_Rifle',
      'Bob_AttackRifle', 'Bob_AttackRifleUp45', 'Bob_AttackRifleDown45',
      'Bob_Reload_Rifle', 'Bob_Reload_Rifle_Load', 'Bob_Reload_Rifle_Rack',
      'Bob_RunRifle', 'Bob_WalkRifle', 'Bob_Equip_Rifle_Back',
    ].filter((c) => fs.existsSync(path.join(ANIMS, `${c}.x`)));

    const ref = keysOf(animBlocks(read(RIGHT)).get(PROP)!, 0)![0][1];
    for (const c of CLIPS) {
      const rot = keysOf(animBlocks(read(c)).get(PROP)!, 0)!;
      const pos = keysOf(animBlocks(read(c)).get(PROP)!, 2);
      console.log(
        `${c.padEnd(24)} R ${String(rot.length).padStart(3)}k  T ${String(pos?.length ?? 0).padStart(3)}k` +
        `  vs ${RIGHT} at t0: ${degBetween(ref, rot[0][1]).toFixed(1).padStart(6)} deg`,
      );
    }
    expect(CLIPS.length).toBeGreaterThan(0);
  });
});
