import assimpjsFactory from 'assimpjs';

export function fixPzMeshBytes(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8.includes(0)) return u8;
  const text = new TextDecoder().decode(u8);
  const lines = text.split(/\r?\n/);
  const cleaned = lines.filter((l) => !/^\s*;\s*$/.test(l));
  if (cleaned.length === lines.length) return u8;
  return new TextEncoder().encode(cleaned.join('\n'));
}

let _mod = null;
let _initPromise = null;

function init(opts) {
  if (_mod) return Promise.resolve(_mod);
  if (!_initPromise) {
    const factoryOpts = {};
    if (opts && typeof opts.locateFile === 'function') factoryOpts.locateFile = opts.locateFile;
    _initPromise = assimpjsFactory(factoryOpts).then((m) => { _mod = m; return m; });
  }
  return _initPromise;
}

let _queue = Promise.resolve();

export function createMeshConverter(opts = {}) {
  const convertToGlb = (bytes, srcFormat) => {
    const run = async () => {
      const fmt = String(srcFormat || '').toLowerCase();
      if (fmt === 'glb' || fmt === 'gltf') {
        return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      }
      if (fmt !== 'x' && fmt !== 'fbx') throw new Error(`unsupported mesh format: "${srcFormat}"`);
      const ajs = await init(opts);
      const input = fmt === 'x'
        ? fixPzMeshBytes(bytes)
        : (bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
      const list = new ajs.FileList();
      list.AddFile(`mesh.${fmt}`, input);
      const result = ajs.ConvertFileList(list, 'glb2');
      if (!result.IsSuccess() || result.FileCount() === 0) {
        throw new Error(`assimp convert failed (${fmt}): ${result.GetErrorCode()}`);
      }
      return new Uint8Array(result.GetFile(0).GetContent());
    };
    const p = _queue.then(run, run);
    _queue = p.catch(() => {});
    return p;
  };
  return { ready: () => init(opts).then(() => undefined), convertToGlb };
}
