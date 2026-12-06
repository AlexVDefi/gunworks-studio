const BASE = '/__devfs';

const notFound = () => new DOMException('A requested file or directory could not be found.', 'NotFoundError');

interface Stat { dir: boolean; size: number; mtimeMs: number }

const qs = (root: string, rel: string) => `root=${encodeURIComponent(root)}&path=${encodeURIComponent(rel)}`;

async function statOf(root: string, rel: string): Promise<Stat | null> {
  const r = await fetch(`${BASE}/stat?${qs(root, rel)}`);
  return r.ok ? (await r.json()) as Stat : null;
}

const join = (a: string, b: string) => (a ? `${a}/${b}` : b);

function makeFileHandle(root: string, rel: string, name: string) {
  return {
    kind: 'file' as const,
    name,
    async getFile() {
      const st = await statOf(root, rel);
      return {
        name,
        size: st?.size ?? 0,
        lastModified: st?.mtimeMs ?? 0,
        async text() {
          const r = await fetch(`${BASE}/file?${qs(root, rel)}`);
          if (!r.ok) throw notFound();
          const buf = await r.arrayBuffer();
          return new TextDecoder('latin1').decode(buf);
        },
        async arrayBuffer() {
          const r = await fetch(`${BASE}/file?${qs(root, rel)}`);
          if (!r.ok) throw notFound();
          return r.arrayBuffer();
        },
        slice(start = 0, end = st?.size ?? 0) {
          return {
            async arrayBuffer() {
              const r = await fetch(`${BASE}/file?${qs(root, rel)}&start=${start}&end=${end}`);
              if (!r.ok) throw notFound();
              return r.arrayBuffer();
            },
          };
        },
      };
    },
  };
}

function makeDirHandle(root: string, rel: string, name: string) {
  return {
    kind: 'directory' as const,
    name,
    __devFsRoot: root,
    __devFsPath: rel,
    async *values() {
      const r = await fetch(`${BASE}/dir?${qs(root, rel)}`);
      if (!r.ok) return;
      const entries = (await r.json()) as Array<{ name: string; dir: boolean }>;
      for (const e of entries) {
        yield e.dir
          ? makeDirHandle(root, join(rel, e.name), e.name)
          : makeFileHandle(root, join(rel, e.name), e.name);
      }
    },
    async getDirectoryHandle(childName: string) {
      const st = await statOf(root, join(rel, childName));
      if (!st || !st.dir) throw notFound();
      return makeDirHandle(root, join(rel, childName), childName);
    },
    async getFileHandle(childName: string) {
      const st = await statOf(root, join(rel, childName));
      if (!st || st.dir) throw notFound();
      return makeFileHandle(root, join(rel, childName), childName);
    },
    async queryPermission() { return 'granted' as PermissionState; },
    async requestPermission() { return 'granted' as PermissionState; },
  };
}

export async function devFsRoots(): Promise<Array<{ key: string; name: string }>> {
  if (!import.meta.env.DEV) return [];
  try {
    const r = await fetch(`${BASE}/roots`);
    if (!r.ok) return [];
    return (await r.json()) as Array<{ key: string; name: string }>;
  } catch {
    return [];
  }
}

export function devFsHandle(key: string, name: string): FileSystemDirectoryHandle {
  return makeDirHandle(key, '', name) as unknown as FileSystemDirectoryHandle;
}
