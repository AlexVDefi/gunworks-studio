import { useCallback, useEffect, useMemo, useState } from 'react';
import { useProjectApi, useProjectSelector } from '../state/project-context';
import { propItems, propLanes, type PropLane } from '@core/anim/markers';
import { mountForPartType, propRender } from '@core/anim/prop-render';
import type { ClipEvent } from '@core/model/project';
import type { ReloadStage } from '@core/model/project';
import { ensureBytes, ensureGlb } from '../platform/asset-store';
import { clipGeometryKey, clipPreviewGlb } from '../platform/clip-preview';
import { useAssetEpoch } from '../state/use-assets';
import type { PropInput } from '../viewport/rig-engine';

export interface RigInputs {
  clipGlb: Uint8Array | null;
  clipFormat: 'x' | 'glb' | 'fbx';
  clipSrc: string | null;
  clipGlbFor: string | null;
  clipGlbKey: string | null;
  props: PropInput[];
  lanes: PropLane[];
  events: ClipEvent[];
  error: string | null;
  clipId: string | null;
}

export type AnimTarget =
  | { kind: 'reload'; stage: ReloadStage }
  | { kind: 'grip'; clipId: string | null };

export function useRigInputs(fullType: string, target: AnimTarget): RigInputs {
  const { store } = useProjectApi();
  const assetEpoch = useAssetEpoch();
  const [clip, setClip] = useState<{ glb: Uint8Array | null; format: 'x' | 'glb' | 'fbx'; srcText: string | null; id: string | null; key: string | null }>({ glb: null, format: 'x', srcText: null, id: null, key: null });
  const [props, setProps] = useState<PropInput[]>([]);
  const [error, setError] = useState<string | null>(null);

  const clipId = useProjectSelector(['gunworks', 'anims'], useCallback((p) => (
    target.kind === 'grip'
      ? (target.clipId && p.anims.clips[target.clipId] ? target.clipId : null)
      : p.gunworks.weapons[fullType]?.reload?.[0]?.stages?.[target.stage]?.clipId ?? null
  ), [fullType, target.kind, target.kind === 'grip' ? target.clipId : target.stage]));

  const events = useProjectSelector(['anims', 'clips'], useCallback((p) => (
    clipId ? p.anims.clips[clipId]?.events ?? null : null
  ), [clipId]));

  const lanes = useMemo(() => (events ? propLanes(events) : []), [events]);
  const markerEvents = useMemo(() => events ?? [], [events]);

  const geometryKey = useProjectSelector(['anims', 'clips'], useCallback((p) => {
    const clip = clipId ? p.anims.clips[clipId] : null;
    return clip ? clipGeometryKey(clip) : null;
  }, [clipId]));

  useEffect(() => {
    let live = true;
    if (!clipId) { setClip({ glb: null, format: 'x', srcText: null, id: null, key: null }); setError(null); return; }
    void (async () => {
      try {
        const r = await clipPreviewGlb(store.get(), clipId);
        if (live) { setClip({ glb: r.glb, format: r.sourceFormat, srcText: r.srcText ?? null, id: clipId, key: geometryKey }); setError(r.problem); }
      } catch (e) {
        if (live) { setClip({ glb: null, format: 'x', srcText: null, id: null, key: null }); setError(e instanceof Error ? e.message : String(e)); }
      }
    })();
    return () => { live = false; };
  }, [clipId, geometryKey, store, assetEpoch]);

  const items = useMemo(() => propItems(markerEvents), [markerEvents]);
  const itemKey = items.join('|');
  useEffect(() => {
    let live = true;
    if (!items.length) { setProps([]); return; }
    void (async () => {
      const p = store.get();
      const out: PropInput[] = [];
      for (const item of items) {
        const r = propRender(p, fullType, item);
        if (!r) continue;
        const meshRec = r.model.meshAssetId ? p.assets.records[r.model.meshAssetId] : undefined;
        if (!meshRec) continue;
        const glb = await ensureGlb(meshRec);
        if (!glb) continue;
        const texRec = r.model.textureAssetId ? p.assets.records[r.model.textureAssetId] : undefined;
        out.push({
          item,
          glb,
          texture: texRec ? await ensureBytes(texRec) : null,
          subMesh: r.model.subMesh ?? null,
          scale: r.model.scale ?? 1,
          gunSocket: r.gun ?? mountForPartType(p, fullType, partTypeFor(markerEvents, item), r.model),
          handSocket: r.hand,
        });
      }
      if (live) setProps(out);
    })();
    return () => { live = false; };
  }, [itemKey, fullType, store, assetEpoch]);

  return {
    clipGlb: clip.glb, clipFormat: clip.format, clipSrc: clip.srcText, clipGlbFor: clip.id, clipGlbKey: clip.key,
    props, lanes, events: markerEvents, error, clipId,
  };
}

function partTypeFor(events: ClipEvent[], item: string): string {
  for (const e of events) {
    if (e.event !== 'gwSetPart') continue;
    const v = e.value ?? '';
    const eq = v.indexOf('=');
    if (eq > 0 && v.slice(eq + 1) === item) return v.slice(0, eq);
  }
  return '';
}
