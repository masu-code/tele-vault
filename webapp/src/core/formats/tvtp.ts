// TVTP v1 thumbnail packs, read side. Port of
// packages/tv_core/lib/src/codecs/thumb_pack_codec.dart (readToc + decode).
//
// Layout: 16-byte little-endian header (`TVTP`, u16 version, u16 flags,
// u32 tocLen, u32 tocCrc32), a UTF-8 JSON TOC, then the concatenated JPEGs.

import { crc32 } from './crc32';
import { parseDartIso, dartIsoToUtc } from './dartIso';
import { previewFromWire } from './preview';

export const TVTP_VERSION = 1;
export const TVTP_HEADER_LENGTH = 16;
export const TVTP_FORMAT_NAME = 'televault-thumbpack';
export const TVTP_MAX_ENTRIES = 512;
export const TVTP_MAX_BLOB_BYTES = 200 * 1024;
export const TVTP_MAX_DATA_BYTES = 8 * 1024 * 1024;
export const TVTP_MAX_TOC_BYTES = 512 * 1024;
const MAX_DIM = 65535;

export class ThumbPackFormatError extends Error {}

export interface ThumbPackTocEntry {
  id: string;
  /** Relative to [ThumbPackToc.dataOffset]. */
  offset: number;
  length: number;
  width: number;
  height: number;
  crc: number;
  preview: string | null;
}

export interface ThumbPackToc {
  packId: string;
  /** Dart `toUtc().toIso8601String()` of the TOC's created_at. */
  createdAt: string;
  entries: ThumbPackTocEntry[];
  corruptIds: string[];
  malformedEntries: number;
  /** Absolute offset of the data section (16 + tocLen). */
  dataOffset: number;
}

export interface ThumbPackEntry {
  id: string;
  jpeg: Uint8Array;
  width: number;
  height: number;
  preview: string | null;
}

export interface ThumbPackDecoded {
  packId: string;
  createdAt: string;
  entries: ThumbPackEntry[];
  corruptIds: string[];
  malformedEntries: number;
}

/** Caption and file name of the Telegram message carrying a pack. */
export const thumbPackCaption = (packId: string) => `TELEVAULT_THUMBS_V1 ${packId}`;
export const thumbPackFileName = (packId: string) => `televault_thumbs_${packId}.tvtp`;

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** Bytes needed to read the TOC (header + tocLen), or null if [header] is too short. */
export function thumbPackTocLength(header: Uint8Array): number | null {
  if (header.length < TVTP_HEADER_LENGTH) return null;
  const dv = new DataView(header.buffer, header.byteOffset, header.byteLength);
  return TVTP_HEADER_LENGTH + dv.getUint32(8, true);
}

/**
 * Parses and validates header + TOC. [bytes] only needs the first
 * `16 + tocLen` bytes. Throws [ThumbPackFormatError] for container damage.
 */
export function readThumbPackToc(bytes: Uint8Array): ThumbPackToc {
  if (bytes.length < TVTP_HEADER_LENGTH) throw new ThumbPackFormatError('shorter than the header');
  if (bytes[0] !== 0x54 || bytes[1] !== 0x56 || bytes[2] !== 0x54 || bytes[3] !== 0x50) {
    throw new ThumbPackFormatError('bad magic');
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ver = dv.getUint16(4, true);
  if (ver !== TVTP_VERSION) throw new ThumbPackFormatError(`unsupported version ${ver}`);
  const tocLen = dv.getUint32(8, true);
  const tocCrc = dv.getUint32(12, true);
  if (tocLen > TVTP_MAX_TOC_BYTES) throw new ThumbPackFormatError(`TOC of ${tocLen} B too large`);
  if (bytes.length < TVTP_HEADER_LENGTH + tocLen) throw new ThumbPackFormatError('truncated TOC');
  const tocBytes = bytes.subarray(TVTP_HEADER_LENGTH, TVTP_HEADER_LENGTH + tocLen);
  if (crc32(tocBytes) !== tocCrc) throw new ThumbPackFormatError('TOC CRC mismatch');

  let doc: unknown;
  try {
    doc = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(tocBytes));
  } catch {
    throw new ThumbPackFormatError('TOC is not valid UTF-8 JSON');
  }
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) {
    throw new ThumbPackFormatError('TOC is not an object');
  }
  const d = doc as Record<string, unknown>;
  if (d['format'] !== TVTP_FORMAT_NAME) throw new ThumbPackFormatError('wrong TOC format name');
  if (!isInt(d['v']) || d['v'] !== TVTP_VERSION) {
    throw new ThumbPackFormatError(`unsupported TOC version ${String(d['v'])}`);
  }
  const packId = d['pack_id'];
  if (typeof packId !== 'string' || packId.length === 0) throw new ThumbPackFormatError('missing pack_id');
  const created = d['created_at'];
  let createdAt: string;
  try {
    if (typeof created !== 'string') throw new Error();
    parseDartIso(created);
    createdAt = dartIsoToUtc(created);
  } catch {
    throw new ThumbPackFormatError('missing or invalid created_at');
  }
  const rawEntries = d['entries'];
  if (!Array.isArray(rawEntries)) throw new ThumbPackFormatError('entries is not a list');
  if (rawEntries.length > TVTP_MAX_ENTRIES) {
    throw new ThumbPackFormatError(`${rawEntries.length} entries > ${TVTP_MAX_ENTRIES}`);
  }

  const entries: ThumbPackTocEntry[] = [];
  const corrupt: string[] = [];
  const ids = new Set<string>();
  let malformed = 0;
  let prevEnd = 0;
  for (const raw of rawEntries as unknown[]) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      malformed++;
      continue;
    }
    const r = raw as Record<string, unknown>;
    const id = r['id'];
    if (typeof id !== 'string' || id.length === 0 || ids.has(id)) {
      malformed++;
      continue;
    }
    ids.add(id);
    const { off, len, w, h, crc, p } = r as Record<string, unknown> & {
      off: unknown;
      len: unknown;
      w: unknown;
      h: unknown;
      crc: unknown;
      p: unknown;
    };
    if (
      !isInt(off) ||
      !isInt(len) ||
      !isInt(w) ||
      !isInt(h) ||
      !isInt(crc) ||
      off < 0 ||
      len <= 0 ||
      len > TVTP_MAX_BLOB_BYTES ||
      w < 1 ||
      w > MAX_DIM ||
      h < 1 ||
      h > MAX_DIM ||
      crc < 0 ||
      crc > 0xffffffff ||
      off < prevEnd ||
      off + len > TVTP_MAX_DATA_BYTES
    ) {
      corrupt.push(id);
      continue;
    }
    prevEnd = off + len;
    entries.push({
      id,
      offset: off,
      length: len,
      width: w,
      height: h,
      crc,
      preview: typeof p === 'string' && previewFromWire(p) !== null ? p : null,
    });
  }
  return {
    packId,
    createdAt,
    entries,
    corruptIds: corrupt,
    malformedEntries: malformed,
    dataOffset: TVTP_HEADER_LENGTH + tocLen,
  };
}

const isJpeg = (b: Uint8Array) =>
  b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9;

/**
 * Decodes a whole pack. Container damage throws; a damaged entry is listed in
 * `corruptIds` and the rest is returned. Entry `jpeg`s are views into [bytes].
 */
export function decodeThumbPack(bytes: Uint8Array): ThumbPackDecoded {
  const toc = readThumbPackToc(bytes);
  const dataLen = bytes.length - toc.dataOffset;
  if (dataLen > TVTP_MAX_DATA_BYTES) throw new ThumbPackFormatError(`data of ${dataLen} B > ${TVTP_MAX_DATA_BYTES}`);
  const entries: ThumbPackEntry[] = [];
  const corrupt = [...toc.corruptIds];
  for (const e of toc.entries) {
    if (e.offset + e.length > dataLen) {
      corrupt.push(e.id);
      continue;
    }
    const start = toc.dataOffset + e.offset;
    const blob = bytes.subarray(start, start + e.length);
    if (!isJpeg(blob) || crc32(blob) !== e.crc) {
      corrupt.push(e.id);
      continue;
    }
    entries.push({ id: e.id, jpeg: blob, width: e.width, height: e.height, preview: e.preview });
  }
  return {
    packId: toc.packId,
    createdAt: toc.createdAt,
    entries,
    corruptIds: corrupt,
    malformedEntries: toc.malformedEntries,
  };
}
