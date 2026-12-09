// Virtualized media grid with optional month headers. Only the rows on
// screen (plus overscan) are mounted, so 10k+ items stay cheap.
import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { GalleryItem, MonthGroup } from '../../core/formats';
import { formatMonth } from '../../ui/format';
import { Thumb } from './Thumb';

type Row =
  | { kind: 'header'; key: string; label: string; count: number }
  | { kind: 'items'; key: string; items: GalleryItem[] };

const HEADER_HEIGHT = 48;
const GAP = 2;
const MIN_TILE = 150;
const PADDING = 16;

function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

export function MediaGrid({
  groups,
  showHeaders = true,
  onOpen,
  empty,
}: {
  groups: MonthGroup[];
  showHeaders?: boolean;
  onOpen: (item: GalleryItem) => void;
  empty?: string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const width = useWidth(scrollRef);
  const inner = Math.max(0, width - PADDING * 2);
  const columns = Math.max(3, Math.floor((inner + GAP) / (MIN_TILE + GAP)));
  const tile = columns > 0 ? Math.floor((inner - GAP * (columns - 1)) / columns) : 0;

  const rows = useMemo(() => {
    const out: Row[] = [];
    for (const g of groups) {
      if (showHeaders) {
        out.push({ kind: 'header', key: `h-${g.key}`, label: formatMonth(g.year, g.month), count: g.items.length });
      }
      for (let i = 0; i < g.items.length; i += columns) {
        out.push({ kind: 'items', key: `r-${g.key}-${i}`, items: g.items.slice(i, i + columns) });
      }
    }
    return out;
  }, [groups, columns, showHeaders]);

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual is the planned virtualizer
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (rows[i].kind === 'header' ? HEADER_HEIGHT : tile + GAP),
    getItemKey: (i) => rows[i].key,
    overscan: 6,
  });

  useEffect(() => {
    virtualizer.measure();
  }, [virtualizer, tile, columns]);

  return (
    <div ref={scrollRef} className="content" style={{ padding: `0 ${PADDING}px` }}>
      {rows.length === 0 && empty && <div className="empty-state">{empty}</div>}
      {width > 0 && (
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          {virtualizer.getVirtualItems().map((v) => {
            const row = rows[v.index];
            return (
              <div
                key={v.key}
                style={{ position: 'absolute', top: 0, left: 0, right: 0, height: v.size, transform: `translateY(${v.start}px)` }}
              >
                {row.kind === 'header' ? (
                  <div className="month-header" style={{ height: HEADER_HEIGHT }}>
                    {row.label}
                    <span className="count">{row.count}</span>
                  </div>
                ) : (
                  <div className="grid-row">
                    {row.items.map((item) => (
                      <Thumb
                        key={item.file.id}
                        file={item.file}
                        size={tile}
                        isVideo={item.isVideo}
                        onOpen={() => onOpen(item)}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
