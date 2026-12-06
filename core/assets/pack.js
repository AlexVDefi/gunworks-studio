const DEADBEEF = 0xdeadbeef | 0;

export function parsePack(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let o = 0;
  const i32 = () => { const v = dv.getInt32(o, true); o += 4; return v; };
  const str = () => { const n = i32(); const s = latin1(u8, o, o + n); o += n; return s; };

  let version = 0;
  if (latin1(u8, 0, 4) === 'PZPK') { o = 4;  i32(); version = 1; } else { o = 0; version = 0; }
  const numPages = i32();
  const pages = [];
  for (let p = 0; p < numPages; p++) {
    if (o + 8 > u8.length) break;
    const name = str();
    const numEntries = i32();
     i32();
    const entries = readEntries(i32, str, numEntries);
    let png;
    if (version === 1) {
      const pngSize = i32();
      png = u8.subarray(o, o + pngSize); o += pngSize;
    } else {
      const end = findDeadbeef(u8, o);
      png = u8.subarray(o, end);
      o = end + 4;
    }
    pages.push({ name, entries, png });
  }
  return { version, pages };
}

export async function indexPack(readRange, fileSize) {
  let buf = new Uint8Array(0), bufStart = 0, pos = 0;
  const CHUNK = 1 << 16;
  const ensure = async (n) => {
    if (pos < bufStart || pos > bufStart + buf.length) { buf = new Uint8Array(0); bufStart = pos; }
    else if (pos > bufStart) { buf = buf.subarray(pos - bufStart); bufStart = pos; }
    while (buf.length < n) {
      const start = bufStart + buf.length;
      const len = Math.min(Math.max(CHUNK, n - buf.length), fileSize - start);
      if (len <= 0) throw new Error('unexpected EOF while indexing pack');
      const chunk = await readRange(start, len);
      const merged = new Uint8Array(buf.length + chunk.length);
      merged.set(buf); merged.set(chunk, buf.length); buf = merged;
    }
  };
  const dv = () => new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const i32 = async () => { await ensure(4); const v = dv().getInt32(pos - bufStart, true); pos += 4; return v; };
  const str = async () => { const n = await i32(); await ensure(n); const off = pos - bufStart; let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(buf[off + i]); pos += n; return s; };

  await ensure(4);
  const magic = String.fromCharCode(buf[0], buf[1], buf[2], buf[3]);
  let version;
  if (magic === 'PZPK') { pos = 4; await i32(); version = 1; } else { pos = 0; version = 0; }
  if (version === 0) throw new Error('indexPack supports v1 (PZPK) only; load v0 packs whole via parsePack');
  const numPages = await i32();
  const pages = [];
  for (let p = 0; p < numPages; p++) {
    const name = await str();
    const numEntries = await i32();
     await i32();
    const entries = [];
    for (let e = 0; e < numEntries; e++) {
      const nm = await str();
      const x = await i32(), y = await i32(), w = await i32(), h = await i32(), ox = await i32(), oy = await i32(), fx = await i32(), fy = await i32();
      entries.push({ name: nm, x, y, w, h, ox, oy, fx, fy });
    }
    const pngSize = await i32();
    const pngOffset = pos;
    pos += pngSize;
    pages.push({ name, entries, pngOffset, pngSize });
  }
  return { version, pages };
}

function readEntries(i32, str, numEntries) {
  const entries = [];
  for (let e = 0; e < numEntries; e++) {
    const name = str();
    const x = i32(), y = i32(), w = i32(), h = i32(), ox = i32(), oy = i32(), fx = i32(), fy = i32();
    entries.push({ name, x, y, w, h, ox, oy, fx, fy });
  }
  return entries;
}

function findDeadbeef(u8, from) {
  for (let i = from; i + 4 <= u8.length; i++) {
    if (u8[i] === 0xef && u8[i + 1] === 0xbe && u8[i + 2] === 0xad && u8[i + 3] === 0xde) return i;
  }
  return u8.length;
}
void DEADBEEF;

function latin1(u8, a, b) { let s = ''; for (let i = a; i < b; i++) s += String.fromCharCode(u8[i]); return s; }
