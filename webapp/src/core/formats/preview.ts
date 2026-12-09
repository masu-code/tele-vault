// `th1:<base64 ThumbHash>` previews, port of the read side of
// packages/tv_core/lib/src/codecs/preview_codec.dart.

import {
  isValidThumbHash,
  thumbHashToApproximateAspectRatio,
  thumbHashToAverageRGBA,
  thumbHashToRGBA,
  type ThumbHashImage,
} from './thumbhash';

export const PREVIEW_WIRE_PREFIX = 'th1:';
const MAX_HASH_BYTES = 64;

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_VALUE: Record<string, number> = (() => {
  const m: Record<string, number> = {};
  for (let i = 0; i < 64; i++) m[B64[i]] = i;
  m['-'] = 62; // Dart's decoder also accepts the URL-safe alphabet
  m['_'] = 63;
  return m;
})();

/**
 * Base64 decode with the rules of Dart's `base64.decode` that matter here:
 * either alphabet, length a multiple of 4, `=` padding only at the end.
 * Returns null instead of throwing.
 */
export function decodeBase64Dart(s: string): Uint8Array | null {
  if (s.length % 4 !== 0) return null;
  let pad = 0;
  if (s.endsWith('==')) pad = 2;
  else if (s.endsWith('=')) pad = 1;
  const body = s.slice(0, s.length - pad);
  const out = new Uint8Array((s.length / 4) * 3 - pad);
  let bits = 0;
  let acc = 0;
  let o = 0;
  for (const c of body) {
    const v = B64_VALUE[c];
    if (v === undefined) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  return o === out.length ? out : null;
}

/** `th1:<base64>` -> raw hash, or null when prefix, base64 or hash is invalid. */
export function previewFromWire(wire: string): Uint8Array | null {
  if (!wire.startsWith(PREVIEW_WIRE_PREFIX)) return null;
  const body = wire.slice(PREVIEW_WIRE_PREFIX.length);
  if (body.length === 0 || body.length > MAX_HASH_BYTES * 2) return null;
  const hash = decodeBase64Dart(body);
  if (!hash || hash.length > MAX_HASH_BYTES || !isValidThumbHash(hash)) return null;
  return hash;
}

/** Decoded pixels (at most 32 px on the long side), or null. */
export function decodePreview(wire: string): ThumbHashImage | null {
  const hash = previewFromWire(wire);
  return hash ? thumbHashToRGBA(hash) : null;
}

/** Average colour as 0xAARRGGBB (unsigned), or null. */
export function previewAverageArgb(wire: string): number | null {
  const hash = previewFromWire(wire);
  const c = hash ? thumbHashToAverageRGBA(hash) : null;
  if (!c) return null;
  const ch = (v: number) => Math.min(255, Math.max(0, Math.round(v * 255)));
  return ((ch(c.a) << 24) | (ch(c.r) << 16) | (ch(c.g) << 8) | ch(c.b)) >>> 0;
}

/** CSS colour of the preview's average, or null. */
export function previewAverageCss(wire: string): string | null {
  const argb = previewAverageArgb(wire);
  if (argb === null) return null;
  const a = (argb >>> 24) / 255;
  return `rgba(${(argb >>> 16) & 255}, ${(argb >>> 8) & 255}, ${argb & 255}, ${a.toFixed(3)})`;
}

/** Approximate width / height of the original image, or null. */
export function previewAspectRatio(wire: string): number | null {
  const hash = previewFromWire(wire);
  return hash ? thumbHashToApproximateAspectRatio(hash) : null;
}
