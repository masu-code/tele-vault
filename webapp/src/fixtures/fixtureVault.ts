// Fixture mode (`npm run dev:fixtures`): the synthetic vault exported from
// Dart (fixtures/index/gallery.json + fixtures/tvtp/gallery.tvtp) stands in
// for Telegram, so the UI can be developed and screenshotted offline. Only
// imported when __TV_FIXTURE_MODE__ is true; other builds drop this module.
import galleryIndexUrl from '../../fixtures/index/gallery.json?url';
import galleryPackUrl from '../../fixtures/tvtp/gallery.tvtp?url';

import { decodeIndex, decodeThumbPack, type ThumbPackEntry } from '../core/formats';
import type { VaultSource } from '../app/vault';

/** Simulated network latency, so placeholders are visible before thumbnails. */
const MIN_DELAY_MS = 120;
const MAX_DELAY_MS = 900;

export async function loadFixtureVault(): Promise<VaultSource> {
  const [indexRes, packRes] = await Promise.all([fetch(galleryIndexUrl), fetch(galleryPackUrl)]);
  if (!indexRes.ok || !packRes.ok) throw new Error('fixtures missing: run `dart run tool/export_fixtures.dart`');
  const index = decodeIndex(new Uint8Array(await indexRes.arrayBuffer()));
  const pack = decodeThumbPack(new Uint8Array(await packRes.arrayBuffer()));
  const entries = new Map<string, ThumbPackEntry>(pack.entries.map((e) => [e.id, e]));
  const urls = new Map<string, string>();

  const urlFor = (id: string): string | null => {
    const hit = urls.get(id);
    if (hit) return hit;
    const e = entries.get(id);
    if (!e) return null;
    const url = URL.createObjectURL(new Blob([e.jpeg as BlobPart], { type: 'image/jpeg' }));
    urls.set(id, url);
    return url;
  };

  const delay = () =>
    new Promise<void>((r) => setTimeout(r, MIN_DELAY_MS + Math.random() * (MAX_DELAY_MS - MIN_DELAY_MS)));

  return {
    mode: 'fixtures',
    index,
    async thumbnailUrl(id) {
      if (!urls.has(id)) await delay();
      return urlFor(id);
    },
    async viewerUrl(id) {
      return urlFor(id);
    },
    notice: null,
  };
}
