export type AssetSlot = 'mesh' | 'texture';

const MESH_EXT = ['.x', '.fbx', '.glb', '.gltf'];
const TEX_EXT = ['.png', '.jpg', '.jpeg'];

const extOf = (name: string): string => {
  const i = name.lastIndexOf('.');
  return i < 0 ? '' : name.slice(i).toLowerCase();
};

export const slotOf = (name: string): AssetSlot | null => {
  const e = extOf(name);
  if (MESH_EXT.includes(e)) return 'mesh';
  if (TEX_EXT.includes(e)) return 'texture';
  return null;
};

const stemOf = (name: string): string => {
  const slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
  const base = slash < 0 ? name : name.slice(slash + 1);
  const dot = base.lastIndexOf('.');
  return (dot < 0 ? base : base.slice(0, dot)).toLowerCase();
};

const SECONDARY = /(_|-)?(normal|nrm|spec|specular|rough|roughness|metal|metallic|ao|occlusion|height|bump|emissive|mask)$/i;

export interface DropPlan {
  mesh: number | null;
  texture: number | null;
  extra: number[];
  ignored: number[];
}

export function planDrop(names: string[], preferStem?: string): DropPlan {
  const meshes: number[] = [];
  const textures: number[] = [];
  const ignored: number[] = [];

  names.forEach((n, i) => {
    const slot = slotOf(n);
    if (slot === 'mesh') meshes.push(i);
    else if (slot === 'texture') textures.push(i);
    else ignored.push(i);
  });

  const stem = preferStem ? stemOf(preferStem) : null;

  const mesh = pick(meshes, names, (i) => (stem && stemOf(names[i]) === stem ? 2 : 1));

  const meshStem = mesh != null ? stemOf(names[mesh]) : stem;
  const texture = pick(textures, names, (i) => {
    const s = stemOf(names[i]);
    if (SECONDARY.test(s)) return 0;
    return meshStem && s === meshStem ? 2 : 1;
  });

  const extra = [...meshes, ...textures].filter((i) => i !== mesh && i !== texture).sort((a, b) => a - b);
  return { mesh, texture, extra, ignored };
}

function pick(candidates: number[], _names: string[], score: (i: number) => number): number | null {
  if (!candidates.length) return null;
  let best = candidates[0];
  let bestScore = score(best);
  for (const i of candidates.slice(1)) {
    const s = score(i);
    if (s > bestScore) { best = i; bestScore = s; }
  }
  return best;
}
