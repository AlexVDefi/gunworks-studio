export type PathSeg = string | number;
export type Path = readonly PathSeg[];

export function getIn(root: unknown, path: Path): unknown {
  let cur: unknown = root;
  for (const seg of path) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<PathSeg, unknown>)[seg];
  }
  return cur;
}

const clone = (v: unknown): unknown => (Array.isArray(v) ? [...v] : { ...(v as object) });

export function setIn<T>(root: T, path: Path, value: unknown): T {
  if (path.length === 0) return value as T;
  const [head, ...rest] = path;
  const base: Record<PathSeg, unknown> =
    root == null || typeof root !== 'object'
      ? (typeof head === 'number' ? [] : {}) as Record<PathSeg, unknown>
      : clone(root) as Record<PathSeg, unknown>;
  base[head] = rest.length ? setIn(base[head], rest, value) : value;
  return base as T;
}

export function deleteIn<T>(root: T, path: Path): T {
  if (path.length === 0) return undefined as T;
  const [head, ...rest] = path;
  if (root == null || typeof root !== 'object') return root;
  const base = clone(root) as Record<PathSeg, unknown>;
  if (rest.length) {
    if (!(head in base)) return root;
    base[head] = deleteIn(base[head], rest);
  } else if (Array.isArray(base) && typeof head === 'number') {
    (base as unknown[]).splice(head, 1);
  } else {
    delete base[head];
  }
  return base as T;
}

export type Op =
  | { op: 'set'; path: Path; value: unknown }
  | { op: 'delete'; path: Path }
  | { op: 'insert'; path: Path; index: number; value: unknown }
  | { op: 'move'; path: Path; from: number; to: number };

export interface Patch {
  label: string;
  ops: Op[];
  coalesceKey?: string;
}

export const setPath = (label: string, path: Path, value: unknown, coalesceKey?: string): Patch =>
  ({ label, ops: [{ op: 'set', path, value }], coalesceKey });

export const editPath = (label: string, path: Path, value: unknown): Patch =>
  setPath(label, path, value, `edit:${path.join('.')}`);

export function applyPatch<T>(root: T, patch: Patch): { next: T; inverse: Patch } {
  let next = root;
  const inverseOps: Op[] = [];
  for (const op of patch.ops) {
    switch (op.op) {
      case 'set': {
        const before = getIn(next, op.path);
        const existed = before !== undefined || hasIn(next, op.path);
        inverseOps.unshift(existed ? { op: 'set', path: op.path, value: before } : { op: 'delete', path: op.path });
        next = setIn(next, op.path, op.value);
        break;
      }
      case 'delete': {
        const before = getIn(next, op.path);
        inverseOps.unshift({ op: 'set', path: op.path, value: before });
        next = deleteIn(next, op.path);
        break;
      }
      case 'insert': {
        const arr = (getIn(next, op.path) as unknown[] | undefined) ?? [];
        const copy = [...arr];
        copy.splice(op.index, 0, op.value);
        inverseOps.unshift({ op: 'set', path: op.path, value: arr });
        next = setIn(next, op.path, copy);
        break;
      }
      case 'move': {
        const arr = (getIn(next, op.path) as unknown[] | undefined) ?? [];
        const copy = [...arr];
        const [moved] = copy.splice(op.from, 1);
        copy.splice(op.to, 0, moved);
        inverseOps.unshift({ op: 'set', path: op.path, value: arr });
        next = setIn(next, op.path, copy);
        break;
      }
    }
  }
  return { next, inverse: { label: patch.label, ops: inverseOps } };
}

function hasIn(root: unknown, path: Path): boolean {
  if (path.length === 0) return true;
  const parent = getIn(root, path.slice(0, -1));
  if (parent == null || typeof parent !== 'object') return false;
  return String(path[path.length - 1]) in (parent as object);
}

export function pathTouches(scope: Path, path: Path): boolean {
  const n = Math.min(scope.length, path.length);
  for (let i = 0; i < n; i++) if (String(scope[i]) !== String(path[i])) return false;
  return true;
}

export const touchedPaths = (patch: Patch): Path[] => patch.ops.map((o) => o.path);
