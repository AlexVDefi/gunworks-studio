import { useEffect, useMemo, useRef, useState } from 'react';
import { buildModelCatalogue, catalogueSummary, type ModelEntry } from '@core/browse/model-catalogue';
import { ModelThumbnails } from '../render/model-thumbs';
import { converter } from '../render/converter';
import type { Workspace } from '../platform/install';
import { AssetGrid, type GridItem } from './AssetGrid';
import { IconBtn } from './icons';
import { Info } from './Info';
import { Dialog } from './Dialog';

interface ModelTile extends GridItem { entry: ModelEntry }

export const meshRef = (e: { mesh: string; subMesh?: string }): string =>
  (e.subMesh ? `${e.mesh}|${e.subMesh}` : e.mesh);

const USE_LABEL: Record<ModelEntry['use'], string> = {
  weapon: 'Weapons',
  part: 'Parts and props',
  other: 'Everything else',
};

export function ModelBrowser({ ws, picked, kind, onPick, onClose }: {
  ws: Workspace | null;
  kind?: ModelEntry['use'];
  picked?: string;
  onPick: (entry: ModelEntry) => void;
  onClose: () => void;
}) {
  const thumbs = useThumbnails(ws);

  const tiles = useMemo<ModelTile[]>(() => {
    if (!ws) return [];
    const sources = ws.index.sources.map((s: { id: string; isMod?: boolean; modName?: string }, index: number) => ({
      index,
      label: s.modName || (s.isMod ? s.id : 'Game'),
      isMod: !!s.isMod,
    }));
    const entries = buildModelCatalogue(
      ws.index.scriptFiles as Array<{ rel: string; text: string; sourceIndex: number }>,
      sources,
    );
    return entries.map((entry) => ({
      key: entry.key,
      label: entry.name,
      facet: USE_LABEL[entry.use],
      source: entry.source,
      isMod: entry.isMod,
      search: `${entry.name} ${entry.mesh} ${entry.usedBy.join(' ')}`,
      entry,
    }));
  }, [ws]);

  const summary = useMemo(() => catalogueSummary(tiles.map((t) => t.entry)), [tiles]);
  const mods = useMemo(() => new Set(tiles.filter((t) => t.isMod).map((t) => t.source)).size, [tiles]);

  return (
    <Dialog onClose={onClose} label="Game models" style={{
        width: 900, maxWidth: 'calc(100vw - 40px)', height: 'calc(100vh - 60px)',
        display: 'flex', flexDirection: 'column', textAlign: 'left', padding: 20,
      }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, marginBottom: 12 }}>
        <div style={{ fontSize: 17, fontWeight: 700 }}>Game models</div>
        <Info
          what="Models in your game and mods"
          effect="The model you pick stays where it is. It isn't copied into your project."
        />
        {ws && mods ? (
          <span className="pill" title={`${summary.total} models from the game and ${mods} mod${mods === 1 ? '' : 's'}`}>
            +{mods} mod{mods === 1 ? '' : 's'}
          </span>
        ) : null}
        <div style={{ flex: 1 }} />
        <IconBtn icon="x" title="Close" onClick={onClose} />
      </div>

      <div style={{ flex: 1, minHeight: 0 }}>
        <AssetGrid<ModelTile>
          items={tiles}
          facetLabel="kinds"
          facetOrder={[USE_LABEL.weapon, USE_LABEL.part, USE_LABEL.other]}
          defaultFacet={kind ? USE_LABEL[kind] : undefined}
          active={(t) => meshRef(t.entry) === picked}
          onPick={(t) => onPick(t.entry)}
          emptyNote={ws
            ? 'No models found. Check the game folder.'
            : 'Connect your game folder on the project page'}
          renderThumb={(t) => (thumbs
            ? <Thumb depKey={t.key} getUrl={() => thumbs.url(t.entry)} />
            : <NoThumb />)}
        />
      </div>
    </Dialog>
  );
}

function useThumbnails(ws: Workspace | null): ModelThumbnails | null {
  const ref = useRef<ModelThumbnails | null>(null);
  const [, force] = useState(0);

  useEffect(() => {
    if (!ws?.index?.resolver) { ref.current = null; force((n) => n + 1); return; }
    const t = new ModelThumbnails({ resolver: ws.index.resolver, converter });
    ref.current = t;
    force((n) => n + 1);
    return () => { t.dispose(); ref.current = null; };
  }, [ws]);

  return ref.current;
}

function Thumb({ depKey, getUrl }: { depKey: string; getUrl: () => Promise<string> }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setUrl(null);
    setFailed(false);
    getUrl().then((u) => { if (alive) setUrl(u); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [depKey]);

  if (failed) return <NoThumb />;
  if (!url) return <span className="spinner" style={{ width: 16, height: 16 }} />;
  return <img src={url} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />;
}

function NoThumb() {
  return (
    <span style={{ color: '#3a3a44' }} title="Couldn't draw this model">
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
        strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
        <path d="M3.3 7 12 12l8.7-5M12 22V12" />
      </svg>
    </span>
  );
}
