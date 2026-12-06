import { useEffect, useState } from 'react';
import { useProjectApi } from '../state/project-context';
import { isWeapon } from '@core/model/project';
import { ensureBytes, ensureGlb, meshNamedTexture, onAssetsChanged } from '../platform/asset-store';
import { renderItemIcon } from '../viewport/icon-render';

const THUMB = 128;

const cache = new Map<string, string>();
let queue: Promise<unknown> = Promise.resolve();

function thumbKey(p: ReturnType<ReturnType<typeof useProjectApi>['store']['get']>, fullType: string): string | null {
  const gun = p.scripts.items[fullType];
  if (!gun || !isWeapon(gun)) return null;
  const m = p.scripts.models[gun.modelId];
  if (!m?.meshAssetId) return null;
  const mesh = p.assets.records[m.meshAssetId];
  if (!mesh) return null;
  const tex = m.textureAssetId ? p.assets.records[m.textureAssetId] : meshNamedTexture(mesh);
  const idOf = (r: { sha256: string; id: string }) => r.sha256 || r.id;
  return `${idOf(mesh)}|${tex ? idOf(tex) : ''}|${m.subMesh ?? ''}|${m.scale}`;
}

export function useGunThumb(fullType: string): string | null {
  const { store } = useProjectApi();
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let live = true;

    const run = () => {
      const p = store.get();
      const key = thumbKey(p, fullType);
      if (!key) { setUrl(null); return; }
      const hit = cache.get(key);
      if (hit) { setUrl(hit); return; }

      queue = queue.then(async () => {
        if (!live || cache.has(key)) { if (live) setUrl(cache.get(key) ?? null); return; }
        const cur = store.get();
        const gun = cur.scripts.items[fullType];
        if (!gun || !isWeapon(gun)) return;
        const m = cur.scripts.models[gun.modelId];
        const meshRec = m?.meshAssetId ? cur.assets.records[m.meshAssetId] : undefined;
        if (!m || !meshRec) return;

        const glb = await ensureGlb(meshRec);
        if (!glb) return;
        const texRec = m.textureAssetId ? cur.assets.records[m.textureAssetId] : meshNamedTexture(meshRec);
        const texture = texRec ? await ensureBytes(texRec) : null;

        try {
          const png = await renderItemIcon(
            { glb, texture, subMesh: m.subMesh, scale: m.scale },
            { size: THUMB, padding: 0.1, aspect: 16 / 9 },
          );
          const made = URL.createObjectURL(new Blob([png as BlobPart], { type: 'image/png' }));
          cache.set(key, made);
          if (live) setUrl(made);
        } catch {
        }
      });
    };

    run();
    const off = onAssetsChanged(run);
    return () => { live = false; off(); };
  }, [fullType, store]);

  return url;
}
