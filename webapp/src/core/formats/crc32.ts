// CRC-32 (IEEE 802.3, zlib/PNG), port of packages/tv_core/lib/src/codecs/crc32.dart.

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/**
 * CRC-32 of `data[start..end)`. Pass a previous result as [crc] to checksum
 * in chunks. `crc32("123456789") === 0xCBF43926`.
 */
export function crc32(data: Uint8Array, crc = 0, start = 0, end = data.length): number {
  if (start < 0 || end > data.length || start > end) throw new RangeError('invalid range');
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = start; i < end; i++) c = TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
