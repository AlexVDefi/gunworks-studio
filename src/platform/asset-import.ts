import { converter } from '../render/converter';
import { sha256Hex } from '@core/io/hash';
import type { AssetKind, AssetRecord } from '@core/model/project';

export const MESH_EXTS = ['x', 'fbx', 'glb', 'gltf'] as const;
export const TEXTURE_EXTS = ['png', 'jpg', 'jpeg'] as const;

export class AssetImportError extends Error {}

export interface ImportedAsset {
  record: AssetRecord;
  bytes: Uint8Array;
  glb?: Uint8Array;
}

const extOf = (name: string): string => name.slice(name.lastIndexOf('.') + 1).toLowerCase();

export async function importAssetFile(file: File): Promise<ImportedAsset> {
  const ext = extOf(file.name);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!bytes.length) throw new AssetImportError(`"${file.name}" is empty.`);

  const kind = kindOf(ext);
  if (!kind) {
    throw new AssetImportError(
      `Can't read ".${ext}" files. Use ${MESH_EXTS.join(', ')} for models and ${TEXTURE_EXTS.join(', ')} for textures.`,
    );
  }

  const sha256 = await sha256Hex(bytes);
  const record: AssetRecord = {
    id: sha256.slice(0, 16),
    kind,
    name: file.name.replace(/\.[^.]+$/, ''),
    fileName: file.name,
    sha256,
    bytes: bytes.length,
    origin: 'imported',
  };

  if (kind !== 'mesh') {
    if (kind === 'texture') record.textureMeta = await readImageSize(bytes).catch(() => undefined);
    return { record, bytes };
  }

  let glb: Uint8Array;
  try {
    glb = await converter.convertToGlb(bytes, ext);
  } catch (e) {
    throw new AssetImportError(
      `Couldn't read "${file.name}" as a 3D model. Export it again as .fbx or .glb. (${(e as Error).message})`,
    );
  }
  return { record, bytes, glb };
}

function kindOf(ext: string): AssetKind | null {
  if ((MESH_EXTS as readonly string[]).includes(ext)) return 'mesh';
  if ((TEXTURE_EXTS as readonly string[]).includes(ext)) return 'texture';
  if (['ogg', 'wav'].includes(ext)) return 'sound';
  return null;
}

async function readImageSize(bytes: Uint8Array): Promise<{ width: number; height: number }> {
  const blob = new Blob([bytes as BlobPart]);
  const bmp = await createImageBitmap(blob);
  const size = { width: bmp.width, height: bmp.height };
  bmp.close();
  return size;
}

export { rememberImported, cachedBytes, cachedGlb } from './asset-store';
