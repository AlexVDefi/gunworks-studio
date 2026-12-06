import { glbToX } from './glb-to-x';
import { applyPropFix } from './prop-fix';
import type { ClipDef } from '../model/project';

type Authored = NonNullable<Extract<ClipDef['source'], { kind: 'baseDelta' }>['authored']>;

export function authoredBaseText(baseClip: string, authored: Authored, glb: Uint8Array): string {
  const bytes = authored.propFix ? applyPropFix(glb).bytes : glb;
  return glbToX(bytes, baseClip).text;
}
