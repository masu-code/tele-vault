// The vault index (`televault_index.json`), read-only and raw-preserving.
//
// Mirrors packages/tv_core/lib/src/models/file_index.dart and friends. Every
// view keeps the parsed JSON object it came from (`raw`) untouched, so a
// future writer can change one item and re-emit everything else byte for
// byte, including keys this version does not know about.
//
// This milestone exposes NO write path to Telegram. `encodeIndexRaw` and
// `canonicalIndexJson` are pure functions used to prove format parity with the
// Android app (see test/formats.index.test.ts).

import { dartEpochMs, dartIsoNormalize, dartIsoToUtc, parseDartIso } from './dartIso';

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export class IndexFormatError extends Error {}

export interface FilePartView {
  readonly messageId: number;
  readonly part: number;
  readonly size: number;
}

export interface FileItemView {
  readonly raw: JsonObject;
  readonly id: string;
  readonly name: string;
  readonly folderId: string | null;
  readonly totalSize: number;
  readonly mimeType: string;
  /** The stored `created_at` string, verbatim. */
  readonly createdAtRaw: string;
  /** `created_at` as epoch ms (local strings read in the browser's zone, like Dart). */
  readonly createdAtMs: number;
  readonly parts: readonly FilePartView[];
  readonly archived: boolean;
  /** `th1:<base64>` placeholder, if any. */
  readonly preview: string | null;
  /** Keys the Dart model does not know, in document order (e.g. `taken_at`). */
  readonly extra: Readonly<JsonObject>;
}

export interface FolderView {
  readonly raw: JsonObject;
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
}

export interface AlbumView {
  readonly raw: JsonObject;
  readonly id: string;
  readonly name: string;
  readonly fileIds: readonly string[];
  readonly createdAtRaw: string;
}

export interface ThumbPackRefView {
  readonly raw: JsonObject;
  readonly id: string;
  readonly messageId: number;
  readonly count: number;
  readonly size: number;
  readonly createdAtRaw: string;
  readonly version: number;
}

export interface VaultIndex {
  /** The parsed document, never mutated. */
  readonly raw: JsonObject;
  /**
   * True when `JSON.stringify(raw)` reproduces the input bytes exactly
   * (compact, no unsafe integers, no doubles like `1.0`, no integer-like
   * keys after other keys). A future writer must refuse to rewrite an index
   * for which this is false.
   */
  readonly roundTripExact: boolean;
  readonly version: number;
  readonly folders: readonly FolderView[];
  readonly files: readonly FileItemView[];
  readonly albums: readonly AlbumView[];
  readonly thumbPacks: readonly ThumbPackRefView[];
  readonly extra: Readonly<JsonObject>;
}

const INDEX_KEYS = new Set(['version', 'folders', 'files', 'albums', 'thumb_packs']);
const FILE_KEYS = new Set([
  'id',
  'name',
  'folder_id',
  'total_size',
  'mime_type',
  'created_at',
  'parts',
  'archived',
  'preview',
]);

function isObject(v: unknown): v is JsonObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(o: JsonObject, k: string, where: string): string {
  const v = o[k];
  if (typeof v !== 'string') throw new IndexFormatError(`${where}.${k} is not a string`);
  return v;
}

function optStr(o: JsonObject, k: string, where: string): string | null {
  const v = o[k];
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw new IndexFormatError(`${where}.${k} is not a string`);
  return v;
}

function int(o: JsonObject, k: string, where: string): number {
  const v = o[k];
  if (typeof v !== 'number' || !Number.isInteger(v)) {
    throw new IndexFormatError(`${where}.${k} is not an integer`);
  }
  return v;
}

function optInt(o: JsonObject, k: string, where: string): number | null {
  const v = o[k];
  if (v === undefined || v === null) return null;
  return int(o, k, where);
}

function list(o: JsonObject, k: string, where: string): JsonValue[] {
  const v = o[k];
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new IndexFormatError(`${where}.${k} is not a list`);
  return v;
}

function obj(v: JsonValue, where: string): JsonObject {
  if (!isObject(v)) throw new IndexFormatError(`${where} is not an object`);
  return v;
}

function date(o: JsonObject, k: string, where: string): string {
  const s = str(o, k, where);
  try {
    parseDartIso(s);
  } catch {
    throw new IndexFormatError(`${where}.${k} is not a valid date`);
  }
  return s;
}

function extraOf(o: JsonObject, known: Set<string>): JsonObject {
  const extra: JsonObject = {};
  for (const [k, v] of Object.entries(o)) if (!known.has(k)) extra[k] = v;
  return Object.freeze(extra);
}

function decodeFile(v: JsonValue, i: number): FileItemView {
  const where = `files[${i}]`;
  const o = obj(v, where);
  const createdAtRaw = date(o, 'created_at', where);
  const archived = o['archived'];
  if (archived !== undefined && archived !== null && typeof archived !== 'boolean') {
    throw new IndexFormatError(`${where}.archived is not a bool`);
  }
  return Object.freeze({
    raw: o,
    id: str(o, 'id', where),
    name: str(o, 'name', where),
    folderId: optStr(o, 'folder_id', where),
    totalSize: int(o, 'total_size', where),
    mimeType: str(o, 'mime_type', where),
    createdAtRaw,
    createdAtMs: dartEpochMs(parseDartIso(createdAtRaw)),
    parts: Object.freeze(
      list(o, 'parts', where).map((p, j) => {
        const po = obj(p, `${where}.parts[${j}]`);
        const pw = `${where}.parts[${j}]`;
        return Object.freeze({
          messageId: int(po, 'message_id', pw),
          part: int(po, 'part', pw),
          size: int(po, 'size', pw),
        });
      }),
    ),
    archived: archived === true,
    preview: optStr(o, 'preview', where),
    extra: extraOf(o, FILE_KEYS),
  });
}

function decodeFolder(v: JsonValue, i: number): FolderView {
  const where = `folders[${i}]`;
  const o = obj(v, where);
  return Object.freeze({
    raw: o,
    id: str(o, 'id', where),
    name: str(o, 'name', where),
    parentId: optStr(o, 'parent_id', where),
  });
}

function decodeAlbum(v: JsonValue, i: number): AlbumView {
  const where = `albums[${i}]`;
  const o = obj(v, where);
  const fileIds = list(o, 'file_ids', where).map((x, j) => {
    if (typeof x !== 'string') throw new IndexFormatError(`${where}.file_ids[${j}] is not a string`);
    return x;
  });
  return Object.freeze({
    raw: o,
    id: str(o, 'id', where),
    name: str(o, 'name', where),
    fileIds: Object.freeze(fileIds),
    createdAtRaw: date(o, 'created_at', where),
  });
}

function decodePackRef(v: JsonValue, i: number): ThumbPackRefView {
  const where = `thumb_packs[${i}]`;
  const o = obj(v, where);
  return Object.freeze({
    raw: o,
    id: str(o, 'id', where),
    messageId: int(o, 'message_id', where),
    count: int(o, 'count', where),
    size: int(o, 'size', where),
    createdAtRaw: date(o, 'created_at', where),
    version: optInt(o, 'v', where) ?? 1,
  });
}

/** Decodes the index document (UTF-8 bytes or text). Throws [IndexFormatError]. */
export function decodeIndex(input: Uint8Array | string): VaultIndex {
  const text = typeof input === 'string' ? input : new TextDecoder('utf-8', { fatal: true }).decode(input);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    throw new IndexFormatError(`index is not valid JSON: ${(e as Error).message}`);
  }
  if (!isObject(parsed)) throw new IndexFormatError('index is not a JSON object');
  const raw = parsed;
  return Object.freeze({
    raw,
    roundTripExact: JSON.stringify(raw) === text,
    version: optInt(raw, 'version', 'index') ?? 1,
    folders: Object.freeze(list(raw, 'folders', 'index').map(decodeFolder)),
    files: Object.freeze(list(raw, 'files', 'index').map(decodeFile)),
    albums: Object.freeze(list(raw, 'albums', 'index').map(decodeAlbum)),
    thumbPacks: Object.freeze(list(raw, 'thumb_packs', 'index').map(decodePackRef)),
    extra: extraOf(raw, INDEX_KEYS),
  });
}

/** The raw-preserving encoding: identical bytes when [VaultIndex.roundTripExact]. */
export function encodeIndexRaw(index: VaultIndex): string {
  return JSON.stringify(index.raw);
}

/**
 * What the Android app writes after decoding this index
 * (`FileIndex.decode(raw).encode()`): known keys in Dart's order with Dart's
 * defaults, dates re-emitted by `toIso8601String`, unknown keys of the index
 * and of files kept after the known ones, unknown keys of folders, parts and
 * albums dropped (the Dart models do not keep them).
 */
export function canonicalIndexJson(index: VaultIndex): string {
  const out: JsonObject = {
    version: index.version,
    folders: index.folders.map((f) => ({ id: f.id, name: f.name, parent_id: f.parentId })),
    files: index.files.map(canonicalFile),
    albums: index.albums.map((a) => ({
      id: a.id,
      name: a.name,
      file_ids: [...a.fileIds],
      created_at: dartIsoNormalize(a.createdAtRaw),
    })),
  };
  if (index.thumbPacks.length > 0) {
    out['thumb_packs'] = index.thumbPacks.map((p) => ({
      id: p.id,
      message_id: p.messageId,
      count: p.count,
      size: p.size,
      created_at: dartIsoToUtc(p.createdAtRaw),
      v: p.version,
    }));
  }
  for (const [k, v] of Object.entries(index.extra)) if (!(k in out)) out[k] = v;
  return JSON.stringify(out);
}

function canonicalFile(f: FileItemView): JsonObject {
  const m: JsonObject = {
    id: f.id,
    name: f.name,
    folder_id: f.folderId,
    total_size: f.totalSize,
    mime_type: f.mimeType,
    created_at: dartIsoNormalize(f.createdAtRaw),
    parts: f.parts.map((p) => ({ message_id: p.messageId, part: p.part, size: p.size })),
    archived: f.archived,
  };
  if (f.preview !== null) m['preview'] = f.preview;
  for (const [k, v] of Object.entries(f.extra)) if (!(k in m)) m[k] = v;
  return m;
}

/** True for images and videos (what the Gallery and Albums show). */
export function isMedia(f: FileItemView): boolean {
  return f.mimeType.startsWith('image/') || f.mimeType.startsWith('video/');
}

/** Non-archived media, newest upload first (Dart `FileIndex.mediaFiles`). */
export function mediaFiles(index: VaultIndex): FileItemView[] {
  return index.files.filter((f) => !f.archived && isMedia(f)).sort((a, b) => b.createdAtMs - a.createdAtMs);
}

/** Archived media, newest upload first (Dart `FileIndex.archivedMediaFiles`). */
export function archivedMediaFiles(index: VaultIndex): FileItemView[] {
  return index.files.filter((f) => f.archived && isMedia(f)).sort((a, b) => b.createdAtMs - a.createdAtMs);
}

/** Files directly in [folderId] (null = root). */
export function filesIn(index: VaultIndex, folderId: string | null): FileItemView[] {
  return index.files.filter((f) => f.folderId === folderId);
}

/** Folders directly in [parentId] (null = root). */
export function foldersIn(index: VaultIndex, parentId: string | null): FolderView[] {
  return index.folders.filter((f) => f.parentId === parentId);
}

/** Files by id, in the given order; missing ids are skipped. */
export function filesByIds(index: VaultIndex, ids: readonly string[]): FileItemView[] {
  const byId = new Map(index.files.map((f) => [f.id, f]));
  const out: FileItemView[] = [];
  for (const id of ids) {
    const f = byId.get(id);
    if (f) out.push(f);
  }
  return out;
}
