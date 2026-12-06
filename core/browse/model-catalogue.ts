import { parseScriptFile } from '../scripts/item-parse';
import type { AssetRecord, AttachmentTransform } from '../model/project';
import type { Patch } from '../model/patch';

export interface CatalogueSource {
  index: number;
  label: string;
  isMod: boolean;
}

export interface ScriptText {
  rel: string;
  text: string;
  sourceIndex: number;
}

export type ModelUse = 'weapon' | 'part' | 'other';

export interface ModelEntry {
  key: string;
  fullType: string;
  module: string;
  name: string;
  mesh: string;
  subMesh?: string;
  texture?: string;
  scale: number;
  isStatic: boolean;
  attachments: Record<string, AttachmentTransform>;
  folder: string;
  use: ModelUse;
  source: string;
  isMod: boolean;
  usedBy: string[];
}

const meshFile = (mesh: string): string => mesh.split('|')[0].trim();
const meshSub = (mesh: string): string | undefined => {
  const i = mesh.indexOf('|');
  return i < 0 ? undefined : mesh.slice(i + 1).trim() || undefined;
};
const folderOf = (mesh: string): string => {
  const f = meshFile(mesh).replace(/\\/g, '/');
  const i = f.lastIndexOf('/');
  return i < 0 ? '' : f.slice(0, i);
};

const qualify = (token: string, module: string): string =>
  (token.includes('.') ? token : `${module}.${token}`);

export interface CatalogueOptions {
  limit?: number;
}

export function buildModelCatalogue(
  files: ScriptText[],
  sources: CatalogueSource[],
  opts: CatalogueOptions = {},
): ModelEntry[] {
  const byFullType = new Map<string, ModelEntry>();
  const uses = new Map<string, { use: ModelUse; items: Set<string> }>();

  const noteUse = (ref: string, module: string, use: ModelUse, item: string) => {
    const key = qualify(ref, module);
    const hit = uses.get(key) ?? { use, items: new Set<string>() };
    if (use === 'weapon' || hit.use === 'other') hit.use = use;
    hit.items.add(item);
    uses.set(key, hit);
  };

  for (const file of files) {
    const src = sources[file.sourceIndex];
    if (!src) continue;
    const parsed = parseScriptFile(file.text, file.rel, src.label, { keepProps: true });

    for (const item of parsed.items) {
      if (item.weaponSprite) {
        noteUse(item.weaponSprite, item.module, item.kind === 'weapon' ? 'weapon' : 'part', item.fullType);
      }
      for (const line of item.parts ?? []) noteUse(line.partModel, item.module, 'part', item.fullType);
      for (const key of ['StaticModel', 'WorldStaticModel']) {
        const v = item.props?.[key]?.[0];
        if (typeof v === 'string' && v) noteUse(v, item.module, 'part', item.fullType);
      }
    }

    for (const m of parsed.models) {
      const fullType = `${m.module}.${m.name}`;
      if (byFullType.has(fullType)) continue;
      byFullType.set(fullType, {
        key: `${src.label}:${fullType}`,
        fullType,
        module: m.module,
        name: m.name,
        mesh: meshFile(m.mesh),
        subMesh: meshSub(m.mesh),
        texture: m.texture,
        scale: m.scale,
        isStatic: !!m.isStatic,
        attachments: m.attachments,
        folder: folderOf(m.mesh),
        use: 'other',
        source: src.label,
        isMod: src.isMod,
        usedBy: [],
      });
    }
  }

  for (const entry of byFullType.values()) {
    const hit = uses.get(entry.fullType) ?? uses.get(`Base.${entry.name}`);
    if (!hit) continue;
    entry.use = hit.use;
    entry.usedBy = [...hit.items].sort();
  }

  const all = [...byFullType.values()].sort((a, b) => a.name.localeCompare(b.name));
  return opts.limit ? all.slice(0, opts.limit) : all;
}

export function borrowModelPatch(modelId: string, entry: ModelEntry): Patch {
  const mesh: AssetRecord = {
    id: externalId('mesh', entry.mesh),
    kind: 'mesh',
    name: entry.name,
    fileName: `${baseName(entry.mesh)}.x`,
    sha256: '',
    bytes: 0,
    origin: 'external',
    externalPath: entry.mesh,
  };
  const ops: Patch['ops'] = [
    { op: 'set', path: ['assets', 'records', mesh.id], value: mesh },
    { op: 'set', path: ['scripts', 'models', modelId, 'meshAssetId'], value: mesh.id },
    { op: 'set', path: ['scripts', 'models', modelId, 'subMesh'], value: entry.subMesh },
    { op: 'set', path: ['scripts', 'models', modelId, 'scale'], value: entry.scale },
  ];

  if (entry.texture) {
    const texture: AssetRecord = {
      id: externalId('tex', entry.texture),
      kind: 'texture',
      name: baseName(entry.texture),
      fileName: `${baseName(entry.texture)}.png`,
      sha256: '',
      bytes: 0,
      origin: 'external',
      externalPath: entry.texture,
    };
    ops.push({ op: 'set', path: ['assets', 'records', texture.id], value: texture });
    ops.push({ op: 'set', path: ['scripts', 'models', modelId, 'textureAssetId'], value: texture.id });
  } else {
    ops.push({ op: 'set', path: ['scripts', 'models', modelId, 'textureAssetId'], value: undefined });
  }

  return { label: `Use ${entry.name}`, ops };
}

const externalId = (kind: string, path: string): string =>
  `ext_${kind}_${path.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;

const baseName = (p: string): string => p.split('/').pop() ?? p;

export function catalogueSummary(entries: ModelEntry[]): { total: number; weapons: number; parts: number; sources: number } {
  const sources = new Set(entries.map((e) => e.source));
  return {
    total: entries.length,
    weapons: entries.filter((e) => e.use === 'weapon').length,
    parts: entries.filter((e) => e.use === 'part').length,
    sources: sources.size,
  };
}
