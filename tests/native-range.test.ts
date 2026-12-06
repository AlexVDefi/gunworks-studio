import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { nativeDirHandle, type NativeBridge } from '../src/platform/native-fs';
import { createFsaAssetSource } from '../src/platform/fsa-source';
import { indexPack } from '../core/assets/pack.js';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const UI2 = path.join(INSTALL, 'media/texturepacks/UI2.pack');

function fakeDesktop(withRange: boolean) {
  const calls = { range: 0, whole: 0 };
  const real = (p: string) => p.replace(/^\/root/, INSTALL);
  const bridge: NativeBridge = {
    pickDirectory: async () => null,
    readDir: async (p) => fs.readdirSync(real(p), { withFileTypes: true }).map((d) => ({ name: d.name, dir: d.isDirectory() })),
    readText: async (p) => fs.readFileSync(real(p), 'utf8'),
    readBytes: async (p) => { calls.whole++; return new Uint8Array(fs.readFileSync(real(p))); },
    stat: async (p) => {
      if (!fs.existsSync(real(p))) return null;
      const st = fs.statSync(real(p));
      return { size: st.size, mtimeMs: st.mtimeMs, dir: st.isDirectory() };
    },
    ...(withRange ? {
      readRange: async (p: string, offset: number, length: number) => {
        calls.range++;
        const fd = fs.openSync(real(p), 'r');
        const buf = Buffer.alloc(length);
        fs.readSync(fd, buf, 0, length, offset);
        fs.closeSync(fd);
        return new Uint8Array(buf);
      },
    } : {}),
  };
  (globalThis as unknown as { window: unknown }).window = { pzDesktop: bridge };
  return calls;
}

afterEach(() => { delete (globalThis as unknown as { window?: unknown }).window; });

describe.skipIf(!fs.existsSync(UI2))('ranged reads on the desktop bridge', () => {
  it('indexes UI2.pack through byte ranges, never reading the whole file', async () => {
    const calls = fakeDesktop(true);
    const src = createFsaAssetSource(nativeDirHandle('/root', 'ProjectZomboid'), { id: 'game' });
    const rel = 'media/texturepacks/UI2.pack';
    const st = await src.stat(rel);
    const idx = await indexPack((o: number, l: number) => src.readRange!(rel, o, l), st!.size);
    const names = idx.pages.flatMap((p: { entries: Array<{ name: string }> }) => p.entries.map((e) => e.name));
    expect(names.filter((n: string) => /^Item_/i.test(n)).length).toBeGreaterThan(1000);
    expect(calls.range).toBeGreaterThan(0);
    expect(calls.whole).toBe(0);
  });

  it('still answers on a bridge without the ranged command', async () => {
    const calls = fakeDesktop(false);
    const src = createFsaAssetSource(nativeDirHandle('/root', 'ProjectZomboid'), { id: 'game' });
    const head = await src.readRange!('media/texturepacks/UI2.pack', 0, 4);
    expect(head.length).toBe(4);
    expect(calls.whole).toBe(1);
  });
});
