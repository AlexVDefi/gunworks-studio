import type { LaneKind, SceneKeyRef } from '../viewport/character-engine';

export const keyId = (b: string, t: number) => b + '@' + t;
export const parseKeySel = (s: Set<string>) => [...s].map((id) => { const i = id.lastIndexOf('@'); return { bone: id.slice(0, i), tick: +id.slice(i + 1) }; });

export const splitKeySel = (sel: Set<string>) => {
  const bones: { bone: string; tick: number }[] = [], scene: SceneKeyRef[] = [];
  for (const { bone, tick } of parseKeySel(sel)) {
    const c = bone.indexOf(':');
    if (c > 0 && (bone.startsWith('actor:') || bone.startsWith('prop:') || bone.startsWith('camera:'))) scene.push({ kind: bone.slice(0, c) as LaneKind, id: bone.slice(c + 1), frame: tick });
    else bones.push({ bone, tick });
  }
  return { bones, scene };
};
