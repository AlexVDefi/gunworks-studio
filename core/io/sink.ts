export interface SinkEntry { name: string; dir: boolean }

export interface OutputSink {
  readonly id: string;
  readonly label: string;
  writeFile(relPath: string, bytes: Uint8Array): Promise<void>;
  readFile(relPath: string): Promise<Uint8Array | null>;
  remove(relPath: string): Promise<void>;
  list(relDir: string): Promise<SinkEntry[]>;
  finalize?(): Promise<Blob | void>;
}

export const splitPath = (relPath: string): { dirs: string[]; name: string } => {
  const parts = relPath.split('/').filter(Boolean);
  return { dirs: parts.slice(0, -1), name: parts[parts.length - 1] ?? '' };
};

export function bytesEqual(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
