import {
  applyToChannel, axisAngle, loadGlb, nodeIndex, realAnimations, rebuildGlb, rotationAccessor,
  type GlbFile, type GltfJson,
} from './glb-edit';

export const PROP_SOCKETS = ['Bip01_Prop1', 'Bip01_Prop2'] as const;

export const MARKER = 'pz_prop_fix';
const LEGACY_MARKER = 'pz_prop1_fix';

const FIX = axisAngle('x', -90);

export interface SocketReport {
  bone: string;
  keys?: number;
  channels?: number;
  skipped?: string;
}

export interface PropFixReport {
  fixed: string[];
  sockets: SocketReport[];
  unchanged: boolean;
}

export function fixedSockets(gltf: GltfJson): Set<string> {
  const extras = gltf.extras ?? {};
  const current = extras[MARKER];
  const legacy = extras[LEGACY_MARKER];
  const out = new Set<string>();
  if (Array.isArray(current)) for (const b of current) if (typeof b === 'string') out.add(b);
  if (legacy) out.add('Bip01_Prop1');
  return out;
}

export function propFixState(gltf: GltfJson): { present: string[]; fixed: string[]; needed: string[] } {
  const fixed = fixedSockets(gltf);
  const present = PROP_SOCKETS.filter((b) => nodeIndex(gltf, b) >= 0);
  return {
    present: [...present],
    fixed: [...fixed].filter((b) => (PROP_SOCKETS as readonly string[]).includes(b)).sort(),
    needed: present.filter((b) => !fixed.has(b)),
  };
}

export interface PropFixOptions {
  sockets?: readonly string[];
  force?: boolean;
}

export function applyPropFix(bytes: Uint8Array, opts: PropFixOptions = {}): { bytes: Uint8Array; report: PropFixReport } {
  const file: GlbFile = loadGlb(bytes);
  const { gltf } = file;
  const fixed = fixedSockets(gltf);
  const anims = realAnimations(gltf);
  const targets = opts.sockets ?? PROP_SOCKETS;

  const sockets: SocketReport[] = [];
  let touched = false;

  for (const bone of targets) {
    if (!(PROP_SOCKETS as readonly string[]).includes(bone)) {
      sockets.push({ bone, skipped: 'not a prop socket' });
      continue;
    }
    if (fixed.has(bone) && !opts.force) {
      sockets.push({ bone, skipped: 'already corrected' });
      continue;
    }
    const node = nodeIndex(gltf, bone);
    if (node < 0) {
      sockets.push({ bone, skipped: 'not in this animation' });
      continue;
    }

    let keys = 0;
    let channels = 0;
    let why: string | undefined;
    for (const anim of anims) {
      const { accessor, why: reason } = rotationAccessor(gltf, anim, node);
      if (accessor == null) { why = why ?? reason; continue; }
      keys += applyToChannel(file, accessor, FIX, 'post');
      channels++;
    }

    if (channels) {
      fixed.add(bone);
      touched = true;
      sockets.push({ bone, keys, channels });
    } else {
      sockets.push({ bone, skipped: why ?? 'no rotation channel' });
    }
  }

  const marked = [...fixed].filter((b) => (PROP_SOCKETS as readonly string[]).includes(b)).sort();
  gltf.extras = { ...(gltf.extras ?? {}), [MARKER]: marked };
  delete (gltf.extras as Record<string, unknown>)[LEGACY_MARKER];

  return {
    bytes: touched ? rebuildGlb(file) : bytes,
    report: { fixed: marked, sockets, unchanged: !touched },
  };
}
