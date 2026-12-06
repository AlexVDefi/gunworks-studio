import { makeZip, readZip } from '../io/zip';
import { ProjectLoadError, parseProject, serializeProject } from './persist';
import type { WeaponPackProject } from './project';

export const GWPROJECT_EXT = 'gwproject';
const MANIFEST = 'gwproject.json';
const PROJECT = 'project.json';
const SOURCES = 'sources/';

export interface ProjectTarget { label: string; path?: string }

interface Manifest { format: 'gwproject'; version: 1; savedAt: number; target?: ProjectTarget }

export interface ProjectAsset { sha256: string; ext: string; bytes: Uint8Array }

const enc = new TextEncoder();
const dec = new TextDecoder();

export function packGwProject(project: WeaponPackProject, assets: ProjectAsset[], target?: ProjectTarget | null, savedAt = Date.now()): Uint8Array {
  const manifest: Manifest = { format: 'gwproject', version: 1, savedAt, ...(target ? { target } : {}) };
  const seen = new Set<string>();
  const files: { name: string; bytes: Uint8Array }[] = [
    { name: MANIFEST, bytes: enc.encode(JSON.stringify(manifest, null, 2)) },
    { name: PROJECT, bytes: enc.encode(serializeProject(project)) },
  ];
  for (const a of assets) {
    if (seen.has(a.sha256)) continue;
    seen.add(a.sha256);
    files.push({ name: `${SOURCES}${a.sha256}.${a.ext || 'bin'}`, bytes: a.bytes });
  }
  return makeZip(files);
}

export interface OpenedGwProject {
  project: WeaponPackProject;
  target: ProjectTarget | null;
  savedAt: number | null;
  assets: Map<string, Uint8Array>;
}

export function unpackGwProject(bytes: Uint8Array): OpenedGwProject {
  let entries;
  try { entries = readZip(bytes); } catch { throw new ProjectLoadError("That file isn't a Gunworks project."); }
  const projectEntry = entries.find((e) => e.name === PROJECT);
  if (!projectEntry) throw new ProjectLoadError('That file has no project inside it.');
  const project = parseProject(dec.decode(projectEntry.bytes));

  let target: ProjectTarget | null = null, savedAt: number | null = null;
  const manifestEntry = entries.find((e) => e.name === MANIFEST);
  if (manifestEntry) {
    try {
      const m = JSON.parse(dec.decode(manifestEntry.bytes)) as Partial<Manifest>;
      if (m.target && typeof m.target.label === 'string') target = { label: m.target.label, ...(typeof m.target.path === 'string' ? { path: m.target.path } : {}) };
      if (typeof m.savedAt === 'number') savedAt = m.savedAt;
    } catch {  }
  }

  const assets = new Map<string, Uint8Array>();
  for (const e of entries) {
    if (!e.name.startsWith(SOURCES)) continue;
    const base = e.name.slice(SOURCES.length);
    const sha = base.includes('.') ? base.slice(0, base.lastIndexOf('.')) : base;
    if (sha) assets.set(sha, e.bytes);
  }
  return { project, target, savedAt, assets };
}
