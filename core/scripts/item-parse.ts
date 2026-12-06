import { parseScriptText, prop, walkBlocks } from './script-parser.js';
import type {
  AttachmentTransform, ImportedItem, ImportedModelScript, ImportedPartLine, ItemKind, ScriptValue,
  Vec3,
} from '../model/project';

interface RawBlock {
  type: string;
  name: string;
  props: Map<string, string[]>;
  children: RawBlock[];
}

export interface ParsedScriptFile {
  items: ImportedItem[];
  models: ImportedModelScript[];
  modules: string[];
}

const num = (v: string | undefined, fallback: number): number => {
  const n = Number.parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : fallback;
};

export function parseVec3(v: string | undefined): Vec3 {
  const parts = String(v ?? '').trim().split(/\s+/).map((s) => Number.parseFloat(s));
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

export const semiList = (v: string | undefined): string[] =>
  String(v ?? '').split(';').map((s) => s.trim()).filter(Boolean);

export const stripModule = (s: string): string => {
  const i = s.lastIndexOf('.');
  return i < 0 ? s : s.slice(i + 1);
};

export function classifyItem(b: RawBlock): ItemKind {
  const itemType = (prop(b, 'ItemType') ?? '').toLowerCase();
  const displayCat = (prop(b, 'DisplayCategory') ?? '').toLowerCase();
  const type = (prop(b, 'Type') ?? '').toLowerCase();

  if (itemType.includes('weaponpart') || displayCat === 'weaponpart' || prop(b, 'PartType')) return 'weaponPart';
  if (prop(b, 'OnCreate') && !['WeaponSprite', 'StaticModel', 'WorldStaticModel', 'Icon'].some((k) => prop(b, k))) return 'spawner';
  if (itemType.includes('weapon') || type === 'weapon' || prop(b, 'WeaponSprite')) return 'weapon';
  if (type === 'container' && prop(b, 'MaxAmmo')) return 'magazine';
  if (prop(b, 'MaxAmmo') && !prop(b, 'WeaponSprite')) return 'magazine';
  if (prop(b, 'AmmoType') && !prop(b, 'WeaponSprite')) return 'ammo';
  if ((prop(b, 'Hidden') ?? '').toLowerCase() === 'true' && prop(b, 'StaticModel')) return 'reloadProp';
  return 'generic';
}

export interface ParseOptions {
  keepProps?: boolean;
}

export function parseScriptFile(
  text: string,
  sourceFile: string,
  modId?: string,
  opts: ParseOptions = {},
): ParsedScriptFile {
  let blocks: RawBlock[];
  try {
    blocks = parseScriptText(text) as RawBlock[];
  } catch {
    return { items: [], models: [], modules: [] };
  }

  const items: ImportedItem[] = [];
  const models: ImportedModelScript[] = [];
  const modules: string[] = [];

  for (const top of blocks) {
    if (top.type !== 'module') continue;
    const module = top.name.trim();
    if (module) modules.push(module);

    walkBlocks(top.children, (b: RawBlock) => {
      if (b.type === 'item' && b.name) {
        const kind = classifyItem(b);
        items.push({
          fullType: `${module}.${b.name}`,
          module,
          name: b.name,
          kind,
          partType: prop(b, 'PartType'),
          mountOn: semiList(prop(b, 'MountOn')).map(stripModule),
          weaponSprite: prop(b, 'WeaponSprite') ? stripModule(prop(b, 'WeaponSprite')!) : undefined,
          modId,
          sourceFile,
          props: opts.keepProps ? allProps(b) : undefined,
          parts: opts.keepProps ? modelWeaponParts(b) : undefined,
        });
      } else if (b.type === 'model' && b.name && prop(b, 'mesh')) {
        models.push({
          name: b.name,
          module,
          mesh: prop(b, 'mesh')!,
          texture: prop(b, 'texture'),
          scale: num(prop(b, 'scale'), 1),
          isStatic: (prop(b, 'static') ?? '').toLowerCase() === 'true' || undefined,
          attachments: readAttachments(b),
          modId,
          sourceFile,
        });
      }
    });
  }
  return { items, models, modules };
}

function readAttachments(model: RawBlock): Record<string, AttachmentTransform> {
  const out: Record<string, AttachmentTransform> = {};
  for (const c of model.children) {
    if (c.type !== 'attachment' || !c.name) continue;
    out[c.name] = {
      offset: parseVec3(prop(c, 'offset')),
      rotate: parseVec3(prop(c, 'rotate')),
      scale: num(prop(c, 'scale'), 1),
    };
  }
  return out;
}

export type ModelWeaponPartLine = ImportedPartLine;

export function parseModelWeaponPart(line: string): ModelWeaponPartLine | null {
  const ss = String(line).trim().split(/\s+/);
  if (ss.length < 2) return null;
  const nz = (v: string | undefined) => (v && v.toLowerCase() !== 'none' ? v : null);
  return {
    partName: stripModule(ss[0]),
    modelName: stripModule(ss[1]),
    partItem: ss[0],
    partModel: ss[1],
    attachSelf: nz(ss[2]),
    attachParent: nz(ss[3]),
  };
}

export function modelWeaponParts(b: RawBlock): ModelWeaponPartLine[] {
  const raw = b.props.get('ModelWeaponPart') ?? [];
  return raw.map(parseModelWeaponPart).filter((x): x is ModelWeaponPartLine => x !== null);
}

export function rawProps(b: RawBlock, known: Set<string>): Record<string, ScriptValue[]> {
  const out: Record<string, ScriptValue[]> = {};
  for (const [k, v] of b.props) if (!known.has(k)) out[k] = [...v];
  return out;
}

function allProps(b: RawBlock): Record<string, ScriptValue[]> {
  const out: Record<string, ScriptValue[]> = {};
  for (const [k, vs] of b.props) out[k] = vs.map(coerce);
  return out;
}

function coerce(v: string): ScriptValue {
  const s = v.trim();
  const lower = s.toLowerCase();
  if (lower === 'true') return true;
  if (lower === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(s) && String(Number(s)) === s) return Number(s);
  return s;
}
