// ThumbHash decoding, a line-by-line port of
// packages/tv_core/lib/src/codecs/thumbhash.dart (itself a port of
// https://github.com/evanw/thumbhash by Evan Wallace, MIT). Decode only: the
// web client does not create previews in this milestone.

export interface ThumbHashImage {
  width: number;
  height: number;
  /** Straight (non-premultiplied) RGBA, width * height * 4 bytes. */
  rgba: Uint8ClampedArray;
}

export interface ThumbHashAverage {
  r: number;
  g: number;
  b: number;
  a: number;
}

function acCount(nx: number, ny: number): number {
  let n = 0;
  for (let cy = 0; cy < ny; cy++) {
    for (let cx = cy !== 0 ? 0 : 1; cx * ny < nx * (ny - cy); cx++) n++;
  }
  return n;
}

interface Header {
  header24: number;
  header16: number;
  hasAlpha: boolean;
  isLandscape: boolean;
  lx: number;
  ly: number;
  acStart: number;
  expectedLength: number;
}

function parse(hash: Uint8Array): Header | null {
  if (hash.length < 5) return null;
  const header24 = hash[0] | (hash[1] << 8) | (hash[2] << 16);
  const header16 = hash[3] | (hash[4] << 8);
  const hasAlpha = header24 >> 23 !== 0;
  const isLandscape = header16 >> 15 !== 0;
  const lx = Math.max(3, isLandscape ? (hasAlpha ? 5 : 7) : header16 & 7);
  const ly = Math.max(3, isLandscape ? header16 & 7 : hasAlpha ? 5 : 7);
  const acStart = hasAlpha ? 6 : 5;
  const acTotal = acCount(lx, ly) + 2 * acCount(3, 3) + (hasAlpha ? acCount(5, 5) : 0);
  const expectedLength = acStart + ((acTotal + 1) >> 1);
  if (hash.length < expectedLength) return null;
  return { header24, header16, hasAlpha, isLandscape, lx, ly, acStart, expectedLength };
}

function ratio(hd: Header): number {
  const lx = hd.isLandscape ? (hd.hasAlpha ? 5 : 7) : hd.header16 & 7;
  const ly = hd.isLandscape ? hd.header16 & 7 : hd.hasAlpha ? 5 : 7;
  return Math.max(1, lx) / Math.max(1, ly);
}

/** Whether [hash] is long enough for what its own header announces. */
export function isValidThumbHash(hash: Uint8Array): boolean {
  return parse(hash) !== null;
}

/** Approximate width / height of the original image, or null if malformed. */
export function thumbHashToApproximateAspectRatio(hash: Uint8Array): number | null {
  const hd = parse(hash);
  return hd ? ratio(hd) : null;
}

/** Average colour (each channel 0..1), or null if malformed. */
export function thumbHashToAverageRGBA(hash: Uint8Array): ThumbHashAverage | null {
  const hd = parse(hash);
  if (!hd) return null;
  const l = (hd.header24 & 63) / 63;
  const p = ((hd.header24 >> 6) & 63) / 31.5 - 1;
  const q = ((hd.header24 >> 12) & 63) / 31.5 - 1;
  const a = hd.hasAlpha ? (hash[5] & 15) / 15 : 1;
  const b = l - (2 / 3) * p;
  const r = (3 * l - b + q) / 2;
  const g = r - q;
  const c = (v: number) => Math.max(0, Math.min(1, v));
  return { r: c(r), g: c(g), b: c(b), a };
}

/** Decodes to RGBA, at most 32 px on the long side; null if malformed. */
export function thumbHashToRGBA(hash: Uint8Array): ThumbHashImage | null {
  const hd = parse(hash);
  if (!hd) return null;
  const { header24, header16, hasAlpha, lx, ly, acStart } = hd;
  const lDc = (header24 & 63) / 63;
  const pDc = ((header24 >> 6) & 63) / 31.5 - 1;
  const qDc = ((header24 >> 12) & 63) / 31.5 - 1;
  const lScale = ((header24 >> 18) & 31) / 31;
  const pScale = ((header16 >> 3) & 63) / 63;
  const qScale = ((header16 >> 9) & 63) / 63;
  const aDc = hasAlpha ? (hash[5] & 15) / 15 : 1;
  const aScale = hasAlpha ? (hash[5] >> 4) / 15 : 0;

  let acIndex = 0;
  const decodeChannel = (nx: number, ny: number, scale: number): number[] => {
    const ac: number[] = [];
    for (let cy = 0; cy < ny; cy++) {
      for (let cx = cy !== 0 ? 0 : 1; cx * ny < nx * (ny - cy); cx++) {
        const nibble = (hash[acStart + (acIndex >> 1)] >> ((acIndex & 1) << 2)) & 15;
        acIndex++;
        ac.push((nibble / 7.5 - 1) * scale);
      }
    }
    return ac;
  };
  const lAc = decodeChannel(lx, ly, lScale);
  const pAc = decodeChannel(3, 3, pScale * 1.25);
  const qAc = decodeChannel(3, 3, qScale * 1.25);
  const aAc = hasAlpha ? decodeChannel(5, 5, aScale) : [];

  const rt = ratio(hd);
  const w = Math.max(1, Math.round(rt > 1 ? 32 : 32 * rt));
  const h = Math.max(1, Math.round(rt > 1 ? 32 / rt : 32));
  const rgba = new Uint8ClampedArray(w * h * 4);
  const nfx = Math.max(lx, hasAlpha ? 5 : 3);
  const nfy = Math.max(ly, hasAlpha ? 5 : 3);
  const fx = new Float64Array(nfx);
  const fy = new Float64Array(nfy);
  // Dart truncates `max(0, 255 * min(1, v)).toInt()`; mirror it exactly.
  const ch = (v: number) => Math.trunc(Math.max(0, 255 * Math.min(1, v)));
  for (let y = 0, i = 0; y < h; y++) {
    for (let cy = 0; cy < nfy; cy++) fy[cy] = Math.cos((Math.PI / h) * (y + 0.5) * cy);
    for (let x = 0; x < w; x++, i += 4) {
      let l = lDc;
      let p = pDc;
      let q = qDc;
      let a = aDc;
      for (let cx = 0; cx < nfx; cx++) fx[cx] = Math.cos((Math.PI / w) * (x + 0.5) * cx);
      for (let cy = 0, j = 0; cy < ly; cy++) {
        const fy2 = fy[cy] * 2;
        for (let cx = cy !== 0 ? 0 : 1; cx * ly < lx * (ly - cy); cx++, j++) l += lAc[j] * fx[cx] * fy2;
      }
      for (let cy = 0, j = 0; cy < 3; cy++) {
        const fy2 = fy[cy] * 2;
        for (let cx = cy !== 0 ? 0 : 1; cx < 3 - cy; cx++, j++) {
          const f = fx[cx] * fy2;
          p += pAc[j] * f;
          q += qAc[j] * f;
        }
      }
      if (hasAlpha) {
        for (let cy = 0, j = 0; cy < 5; cy++) {
          const fy2 = fy[cy] * 2;
          for (let cx = cy !== 0 ? 0 : 1; cx < 5 - cy; cx++, j++) a += aAc[j] * fx[cx] * fy2;
        }
      }
      const b = l - (2 / 3) * p;
      const r = (3 * l - b + q) / 2;
      const g = r - q;
      rgba[i] = ch(r);
      rgba[i + 1] = ch(g);
      rgba[i + 2] = ch(b);
      rgba[i + 3] = ch(a);
    }
  }
  return { width: w, height: h, rgba };
}
