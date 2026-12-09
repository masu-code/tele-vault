// Gallery feed: non-archived media sorted by capture time, bucketed into
// local-time month sections (lib/features/gallery/models/gallery_entry.dart,
// cloud-only).

import { cloudCaptureMs } from './captureDate';
import { isMedia, type FileItemView, type VaultIndex } from './fileIndex';

export interface GalleryItem {
  file: FileItemView;
  /** Capture time, epoch ms (the sort and grouping key). */
  captureMs: number;
  isVideo: boolean;
}

export interface MonthGroup {
  /** `YYYY-MM` in local time. */
  key: string;
  year: number;
  /** 1..12 */
  month: number;
  items: GalleryItem[];
}

/** Media to show, newest capture first. [archived] selects the Archive view. */
export function galleryItems(index: VaultIndex, { archived = false } = {}): GalleryItem[] {
  const out: GalleryItem[] = [];
  for (const f of index.files) {
    if (f.archived !== archived || !isMedia(f)) continue;
    out.push({ file: f, captureMs: cloudCaptureMs(f), isVideo: f.mimeType.startsWith('video/') });
  }
  // Stable sort: equal times keep index order.
  out.sort((a, b) => b.captureMs - a.captureMs);
  return out;
}

/** Buckets items already sorted newest first into month sections, in one pass. */
export function groupByMonth(sorted: readonly GalleryItem[]): MonthGroup[] {
  const groups: MonthGroup[] = [];
  const byKey = new Map<string, MonthGroup>();
  for (const item of sorted) {
    const d = new Date(item.captureMs);
    const year = d.getFullYear();
    const month = d.getMonth() + 1;
    const key = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
    let g = byKey.get(key);
    if (!g) {
      g = { key, year, month, items: [] };
      byKey.set(key, g);
      groups.push(g);
    }
    g.items.push(item);
  }
  return groups;
}
