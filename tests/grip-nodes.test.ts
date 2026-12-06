import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { gripCandidatesFrom } from '../src/platform/grip-nodes';
import { poseAnimNames, selectGripCandidates } from '@core/anim/wireset';
import type { AssetSource } from '../src/platform/fsa-source';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const haveInstall = fs.existsSync(path.join(INSTALL, 'media/AnimSets/player'));

function dirSource(root: string, over: Partial<AssetSource> = {}): AssetSource {
  const at = (rel: string) => path.join(root, rel);
  return {
    id: `dir:${root}`,
    isMod: false,
    async listDir(relDir) {
      const d = at(relDir);
      if (!fs.existsSync(d)) return [];
      return fs.readdirSync(d, { withFileTypes: true })
        .map((e) => ({ name: e.name, kind: e.isDirectory() ? ('dir' as const) : ('file' as const) }));
    },
    async readBytes(rel) { return new Uint8Array(fs.readFileSync(at(rel))); },
    async readText(rel) { return fs.readFileSync(at(rel), 'utf8'); },
    async stat(rel) {
      if (!fs.existsSync(at(rel))) return null;
      const s = fs.statSync(at(rel));
      return { size: s.size, mtimeMs: s.mtimeMs };
    },
    ...over,
  };
}

describe.skipIf(!haveInstall)('the held poses the app can see', () => {
  it('finds the game own nodes, flattened, with their states', async () => {
    const found = await gripCandidatesFrom(dirSource(INSTALL));
    expect(found.length).toBeGreaterThan(1000);

    const states = new Set(found.map((c) => c.state));
    expect(states.has('idle')).toBe(true);
    expect(states.has('aim')).toBe(true);
    expect([...states].some((s) => s.includes('/'))).toBe(true);

    const idleRifle = found.find((c) => c.state === 'idle' && c.nodeName === 'IdleRifle');
    expect(idleRifle).toBeDefined();
    expect(idleRifle!.flat.attrs.x_extends).toBeUndefined();
    expect(poseAnimNames(idleRifle!.flat).length).toBeGreaterThan(0);
  }, 120000);

  it('feeds selection: a rifle idle picks the nodes that play it', async () => {
    const found = await gripCandidatesFrom(dirSource(INSTALL));
    const edited = new Map([['Bob_IdleRifle', 'MyGrip_IdleRifle']]);
    const picked = selectGripCandidates(found, edited);

    expect(picked.length).toBeGreaterThan(0);
    expect(picked.some((c) => c.nodeName === 'IdleRifle')).toBe(true);
    for (const c of picked) expect(poseAnimNames(c.flat)).toContain('Bob_IdleRifle');
  }, 120000);

  it('marks a mod source, so a grip can say where a pose came from', async () => {
    const found = await gripCandidatesFrom(dirSource(INSTALL, { isMod: true, modId: 'PretendMod' }));
    expect(found.every((c) => c.modId === 'PretendMod')).toBe(true);
  }, 120000);
});
