// `th1:` ThumbHash -> image URL (PNG data URL drawn on a canvas), cached.
import { decodePreview, previewAverageCss } from '../../core/formats';

const MAX_CACHE = 4000;
const cache = new Map<string, string | null>();

/** Data URL of the decoded preview (<= 32 px), or null when the wire is invalid. */
export function previewDataUrl(wire: string | null): string | null {
  if (!wire) return null;
  const hit = cache.get(wire);
  if (hit !== undefined) return hit;
  let url: string | null = null;
  const img = decodePreview(wire);
  if (img) {
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(img.rgba), img.width, img.height), 0, 0);
      url = canvas.toDataURL('image/png');
    }
  }
  if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value!);
  cache.set(wire, url);
  return url;
}

/** CSS colour for the tile background behind the preview. */
export function previewColor(wire: string | null): string | undefined {
  return (wire && previewAverageCss(wire)) || undefined;
}
