import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';

export interface GridItem {
  key: string;
  label: string;
  facet: string;
  source: string;
  isMod: boolean;
  search?: string;
}

const GAP = 8;
const PAD = 8;
const LABEL_H = 38;
const COLS_KEY = 'gw-grid-cols';

export function AssetGrid<T extends GridItem>({
  items, facetLabel, active, onPick, renderThumb, facetOrder, emptyNote, defaultFacet,
}: {
  items: T[];
  facetLabel: string;
  active?: (item: T) => boolean;
  onPick: (item: T) => void;
  renderThumb?: (item: T) => ReactNode;
  facetOrder?: string[];
  emptyNote?: string;
  defaultFacet?: string;
}) {
  const [q, setQ] = useState('');
  const [chosenFacet, setFacet] = useState(defaultFacet ?? '');
  const [source, setSource] = useState('');
  const [sort, setSort] = useState<'name' | 'facet' | 'mod'>('name');
  const [cols, setColsState] = useState<number>(() => Number(localStorage.getItem(COLS_KEY)) || 3);
  const [width, setWidth] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  const facets = useMemo(() => {
    const counts = new Map<string, number>();
    for (const it of items) counts.set(it.facet, (counts.get(it.facet) ?? 0) + 1);
    const rank = (f: string) => {
      const i = facetOrder?.indexOf(f) ?? -1;
      return i < 0 ? 999 : i;
    };
    return [...counts].sort((a, b) => (rank(a[0]) - rank(b[0])) || a[0].localeCompare(b[0]));
  }, [items, facetOrder]);
  const facet = facets.some(([f]) => f === chosenFacet) ? chosenFacet : '';

  const sources = useMemo(() => {
    const counts = new Map<string, number>();
    for (const it of items) counts.set(it.source, (counts.get(it.source) ?? 0) + 1);
    return [...counts].sort((a, b) => (Number(isModded(items, a[0])) - Number(isModded(items, b[0]))) || a[0].localeCompare(b[0]));
  }, [items]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const rows = items.filter((it) =>
      (!facet || it.facet === facet)
      && (!source || it.source === source)
      && (!needle || (it.search ?? it.label).toLowerCase().includes(needle)));
    return rows.slice().sort((a, b) =>
      (sort === 'mod' ? (Number(b.isMod) - Number(a.isMod)) || a.label.localeCompare(b.label)
        : sort === 'facet' ? a.facet.localeCompare(b.facet) || a.label.localeCompare(b.label)
          : a.label.localeCompare(b.label)));
  }, [items, q, facet, source, sort]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const setCols = (n: number) => { setColsState(n); localStorage.setItem(COLS_KEY, String(n)); };
  const cardW = width ? Math.floor((width - PAD * 2 - (cols - 1) * GAP) / cols) : 120;
  const rowH = cardW + LABEL_H;
  const rowCount = Math.ceil(filtered.length / cols);
  const rowVirt = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowH + GAP,
    overscan: 3,
  });
  useEffect(() => { rowVirt.measure(); }, [rowH, cols, rowVirt]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, height: '100%' }}>
      <div style={{
        padding: '0 0 10px', display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', flexShrink: 0,
      }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${items.length} models`} aria-label="Search models"
          style={{ flex: '1 1 150px', minWidth: 110 }} />
        <select value={facet} onChange={(e) => setFacet(e.target.value)} title="Filter by kind" aria-label="Filter by kind">
          <option value="">All {facetLabel} ({items.length})</option>
          {facets.map(([f, n]) => <option key={f} value={f}>{f} ({n})</option>)}
        </select>
        {sources.length > 1 ? (
          <select value={source} onChange={(e) => setSource(e.target.value)} title="Filter by source" aria-label="Filter by source">
            <option value="">All sources</option>
            {sources.map(([s, n]) => <option key={s} value={s}>{s} ({n})</option>)}
          </select>
        ) : null}
        <select value={sort} onChange={(e) => setSort(e.target.value as 'name' | 'facet' | 'mod')} title="Sort by" aria-label="Sort by">
          <option value="name">Name</option>
          <option value="facet">{facetLabel}</option>
          <option value="mod">Mods first</option>
        </select>
        <div className="seg" style={{ marginLeft: 'auto' }} title="Thumbnail size">
          {[2, 3, 4, 6].map((n) => (
            <button key={n} aria-pressed={cols === n} onClick={() => setCols(n)}>{n}</button>
          ))}
        </div>
      </div>

      <div ref={scrollRef} style={{ overflow: 'auto', flex: 1, minHeight: 0, padding: PAD, background: 'var(--inset)', borderRadius: 8 }}>
        <div style={{ height: rowVirt.getTotalSize(), position: 'relative' }}>
          {rowVirt.getVirtualItems().map((vr) => {
            const start = vr.index * cols;
            return (
              <div key={vr.key} style={{
                position: 'absolute', top: 0, left: 0, width: '100%',
                transform: `translateY(${vr.start}px)`, height: rowH,
                display: 'grid', gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: GAP,
              }}>
                {filtered.slice(start, start + cols).map((it) => {
                  const on = !!active?.(it);
                  return (
                    <button
                      key={it.key}
                      onClick={() => onPick(it)}
                      title={`${it.label}\n${it.source}`}
                      style={{
                        all: 'unset', cursor: 'pointer', boxSizing: 'border-box', height: rowH,
                        border: `1px solid ${on ? 'var(--accent)' : 'transparent'}`,
                        background: on ? 'var(--accent-fill)' : 'var(--panel)',
                        borderRadius: 8, overflow: 'hidden', display: 'flex', flexDirection: 'column',
                      }}
                    >
                      <span style={{
                        flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
                        background: 'var(--inset-deep)', position: 'relative',
                      }}>
                        {renderThumb?.(it)}
                        {it.isMod ? (
                          <span className="pill" style={{ position: 'absolute', top: 4, right: 4, fontSize: 9, padding: '0 5px' }}>
                            MOD
                          </span>
                        ) : null}
                      </span>
                      <span style={{ padding: '4px 7px', borderTop: '1px solid var(--line)', height: LABEL_H, boxSizing: 'border-box', display: 'block' }}>
                        <span style={{ display: 'block', fontSize: 11, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {it.label}
                        </span>
                        <span style={{ display: 'block', fontSize: 10, color: 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {it.facet}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
        {!filtered.length ? (
          <div style={{ color: 'var(--muted)', padding: 24, textAlign: 'center', fontSize: 12.5, lineHeight: 1.6 }}>
            {items.length ? 'No matches' : emptyNote ?? 'Nothing to show'}
          </div>
        ) : null}
      </div>

      <div style={{ paddingTop: 6, color: 'var(--muted)', fontSize: 11, flexShrink: 0 }}>
        {filtered.length === items.length ? `${items.length} models` : `${filtered.length} of ${items.length}`}
      </div>
    </div>
  );
}

const isModded = <T extends GridItem>(items: T[], source: string): boolean =>
  !!items.find((i) => i.source === source)?.isMod;
