import fs from 'node:fs';
import path from 'node:path';

export function createNodeAssetSource(rootAbs, opts = {}) {
  const root = path.resolve(rootAbs);
  const abs = (rel) => path.join(root, rel.replace(/\\/g, '/'));
  return {
    id: opts.id || root,
    isMod: !!opts.isMod,
    modName: opts.modName || null,
    async listDir(relDir) {
      let entries;
      try { entries = await fs.promises.readdir(abs(relDir), { withFileTypes: true }); }
      catch { return []; }
      return entries.map((e) => ({ name: e.name, kind: e.isDirectory() ? 'dir' : 'file' }));
    },
    async readBytes(relPath) {
      const buf = await fs.promises.readFile(abs(relPath));
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    },
    async readRange(relPath, offset, length) {
      const fh = await fs.promises.open(abs(relPath), 'r');
      try { const buf = Buffer.alloc(length); const { bytesRead } = await fh.read(buf, 0, length, offset); return new Uint8Array(buf.buffer, buf.byteOffset, bytesRead); }
      finally { await fh.close(); }
    },
    async readText(relPath) {
      return fs.promises.readFile(abs(relPath), 'utf8');
    },
    async stat(relPath) {
      try { const s = await fs.promises.stat(abs(relPath)); return { size: s.size, mtimeMs: s.mtimeMs }; }
      catch { return null; }
    },
  };
}
