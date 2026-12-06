export interface NativeStat { size: number; mtimeMs: number; dir: boolean }
export interface NativeBridge {
  pickDirectory(id: string): Promise<string | null>;
  readDir(path: string): Promise<{ name: string; dir: boolean }[]>;
  readText(path: string): Promise<string>;
  readBytes(path: string): Promise<Uint8Array>;
  readRange?(path: string, offset: number, length: number): Promise<Uint8Array>;
  stat(path: string): Promise<NativeStat | null>;
  writeFile?(path: string, bytes: Uint8Array): Promise<string>;
  mkdirp?(path: string): Promise<void>;
  remove?(path: string): Promise<void>;
  walkDir?(path: string, maxDepth?: number): Promise<{ rel: string; dir: boolean; size: number }[]>;
  grantRoot?(path: string): Promise<string>;
  pickOpenFile?(id: string, extensions: string[]): Promise<string | null>;
  pickSaveFile?(id: string, defaultName: string, extensions: string[]): Promise<string | null>;
}

export const nativeBridge = (): NativeBridge | null =>
  (typeof window !== 'undefined' ? (window as unknown as { pzDesktop?: NativeBridge }).pzDesktop ?? null : null);

const bridge = (): NativeBridge => {
  const b = nativeBridge();
  if (!b) throw new Error('Native file bridge unavailable');
  return b;
};

const join = (path: string, name: string) => `${path}/${name}`;
const notFound = () => new DOMException('A requested file or directory could not be found.', 'NotFoundError');

function makeFileHandle(path: string, name: string) {
  return {
    kind: 'file' as const,
    name,
    async getFile() {
      const st = await bridge().stat(path);
      return {
        name,
        size: st?.size ?? 0,
        lastModified: st?.mtimeMs ?? 0,
        text: () => bridge().readText(path),
        async arrayBuffer() {
          const b = await bridge().readBytes(path);
          return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
        },
        slice: (start = 0, end = st?.size ?? 0) => ({
          async arrayBuffer() {
            const b = bridge();
            const bytes = b.readRange
              ? await b.readRange(path, start, Math.max(0, end - start))
              : (await b.readBytes(path)).subarray(start, end);
            return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
          },
        }),
      };
    },
  };
}

function makeDirHandle(path: string, name: string) {
  const self = {
    kind: 'directory' as const,
    name,
    __nativePath: path,
    async *values() {
      for (const e of await bridge().readDir(path)) {
        yield e.dir ? makeDirHandle(join(path, e.name), e.name) : makeFileHandle(join(path, e.name), e.name);
      }
    },
    async getDirectoryHandle(childName: string) {
      const st = await bridge().stat(join(path, childName));
      if (!st || !st.dir) throw notFound();
      return makeDirHandle(join(path, childName), childName);
    },
    async getFileHandle(childName: string) {
      const st = await bridge().stat(join(path, childName));
      if (!st || st.dir) throw notFound();
      return makeFileHandle(join(path, childName), childName);
    },
    async queryPermission() { return 'granted' as PermissionState; },
    async requestPermission() { return 'granted' as PermissionState; },
  };
  return self;
}

export const nativeDirHandle = (path: string, name?: string): FileSystemDirectoryHandle =>
  makeDirHandle(path, name || path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path) as unknown as FileSystemDirectoryHandle;

export const nativePathOf = (h: unknown): string | null =>
  (h && typeof h === 'object' && '__nativePath' in h) ? (h as { __nativePath: string }).__nativePath : null;
