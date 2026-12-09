// Finding and reading the vault index in Saved Messages. READ-ONLY.
//
// Mirrors the lookup of lib/core/index/index_remote.dart (`remoteLoad`):
//  1. `messages.search` of Saved Messages for the caption marker, documents
//     only (100 results);
//  2. plus the index message id remembered on this browser, if the search
//     missed it (search indexing can lag a fresh write);
//  3. if nothing was found: the remembered id, then the 100 newest messages,
//     then a scan of up to 5000 messages back. "No index" is only concluded
//     when the search succeeded or the scan reached the start of history.
//
// Deliberate differences from the Android app:
//  - several snapshot messages (forked lineages) are NOT merged or
//    consolidated here: the primary one (remembered id, else the newest) is
//    read and the others are only reported. Consolidation writes and deletes
//    messages; the web client never does either (see test/noWriteRpc.test.ts).
//  - nothing is cached by document id yet (M1).

import { decodeIndex, type VaultIndex } from '../formats/fileIndex';

export const INDEX_MARKER = 'TELEVAULT_INDEX_V1';
export const INDEX_FILE_NAME = 'televault_index.json';
const DEEP_SCAN_LIMIT = 5000;

/** A Saved Messages message, reduced to what the lookup needs. */
export interface IndexMessage<Doc = unknown> {
  id: number;
  /** Text, or the caption of a media message ('' for service messages). */
  text: string;
  /** The attached document, if the message holds one. */
  document: { id: string; size: number; handle: Doc } | null;
}

/** The read-only RPCs the lookup makes. Implemented over mtcute in src/tg. */
export interface IndexLookupRpc<Doc = unknown> {
  /** Search Saved Messages for [INDEX_MARKER], documents only, limit 100. Throws on failure. */
  search(): Promise<IndexMessage<Doc>[]>;
  /** One Saved Messages message by id (empty when gone). Throws on failure. */
  getMessage(id: number): Promise<IndexMessage<Doc>[]>;
  /** 100 messages older than [offsetId] (0 = newest), newest first. Throws on failure. */
  history(offsetId: number): Promise<IndexMessage<Doc>[]>;
  /** Downloads a document's bytes. Throws on failure. */
  download(doc: Doc, size: number): Promise<Uint8Array>;
}

export class IndexLoadError extends Error {}

export type LoadedIndexKind = 'document' | 'legacy' | 'none';

export interface LoadedIndex {
  kind: LoadedIndexKind;
  index: VaultIndex | null;
  /** Message holding the index (null when [kind] is 'none'). */
  messageId: number | null;
  /** Telegram document id as a decimal string ('document' only). */
  documentId: string | null;
  /** The bytes decoded (for parity checks: decode -> encode must give them back). */
  bytes: Uint8Array | null;
  /** Other index snapshot messages found and NOT read (Android consolidates them). */
  otherSnapshotIds: number[];
  /** The remembered id turned out stale: forget it. */
  clearPersisted: boolean;
}

const isIndexDocument = <D>(m: IndexMessage<D>) => m.text.startsWith(INDEX_MARKER) && m.document !== null;
const isIndexMessage = <D>(m: IndexMessage<D>) => m.text.startsWith(INDEX_MARKER);

function decodeOrThrow(bytes: Uint8Array, what: string): VaultIndex {
  try {
    return decodeIndex(bytes);
  } catch (e) {
    throw new IndexLoadError(`${what} is corrupt: ${(e as Error).message}`);
  }
}

async function readDocument<D>(
  rpc: IndexLookupRpc<D>,
  m: IndexMessage<D>,
  others: number[],
  clearPersisted: boolean,
): Promise<LoadedIndex> {
  const doc = m.document!;
  const bytes = await rpc.download(doc.handle, doc.size);
  return {
    kind: 'document',
    index: decodeOrThrow(bytes, 'Index document'),
    messageId: m.id,
    documentId: doc.id,
    bytes,
    otherSnapshotIds: others,
    clearPersisted,
  };
}

function readLegacy<D>(m: IndexMessage<D>, clearPersisted: boolean): LoadedIndex {
  const payload = m.text.slice(INDEX_MARKER.length).trimStart();
  const bytes = new TextEncoder().encode(payload);
  return {
    kind: 'legacy',
    index: payload.length === 0 ? decodeIndex('{}') : decodeOrThrow(bytes, 'Legacy index message'),
    messageId: m.id,
    documentId: null,
    bytes,
    otherSnapshotIds: [],
    clearPersisted,
  };
}

/** Locates and reads the index. Never writes, edits or deletes anything. */
export async function loadIndex<D>(
  rpc: IndexLookupRpc<D>,
  opts: { persistedId?: number | null } = {},
): Promise<LoadedIndex> {
  const persistedId = opts.persistedId ?? null;

  let found: IndexMessage<D>[] | null;
  try {
    found = (await rpc.search()).filter(isIndexDocument);
  } catch {
    found = null;
  }
  const docs: IndexMessage<D>[] = [];
  for (const m of found ?? []) if (docs.every((d) => d.id !== m.id)) docs.push(m);

  if (persistedId !== null && docs.every((d) => d.id !== persistedId)) {
    try {
      for (const m of await rpc.getMessage(persistedId)) if (isIndexDocument(m)) docs.push(m);
    } catch {
      // Same as Android: a failed lookup of the remembered id is not fatal here.
    }
  }

  if (docs.length === 0) return loadByRecentScan(rpc, persistedId, found !== null);

  docs.sort((a, b) => b.id - a.id); // newest first
  const primary = docs.find((d) => d.id === persistedId) ?? docs[0];
  const others = docs.filter((d) => d !== primary).map((d) => d.id);
  return readDocument(rpc, primary, others, false);
}

async function loadByRecentScan<D>(
  rpc: IndexLookupRpc<D>,
  persistedId: number | null,
  searchOk: boolean,
): Promise<LoadedIndex> {
  let clearPersisted = false;
  if (persistedId !== null) {
    let msgs: IndexMessage<D>[];
    try {
      msgs = await rpc.getMessage(persistedId);
    } catch {
      msgs = [];
    }
    const hit = msgs.find(isIndexMessage);
    if (hit) return found(rpc, hit, false);
    clearPersisted = true;
  }

  let recent: IndexMessage<D>[];
  try {
    recent = await rpc.history(0);
  } catch (e) {
    throw new IndexLoadError(`Failed to read history: ${(e as Error).message}`);
  }
  const hit = recent.find(isIndexMessage);
  if (hit) return found(rpc, hit, clearPersisted);

  const deep = await scanForIndexMessages(rpc, DEEP_SCAN_LIMIT);
  if (deep.hits.length > 0) return found(rpc, deep.hits[0], clearPersisted);

  if (!searchOk && !deep.complete) {
    throw new IndexLoadError(
      `Could not search Saved Messages for the index, and the history scan stopped after ` +
        `${deep.scanned} messages without reaching the start; not treating the vault as empty.`,
    );
  }
  return {
    kind: 'none',
    index: null,
    messageId: null,
    documentId: null,
    bytes: null,
    otherSnapshotIds: [],
    clearPersisted,
  };
}

function found<D>(rpc: IndexLookupRpc<D>, m: IndexMessage<D>, clearPersisted: boolean): Promise<LoadedIndex> {
  return m.document !== null ? readDocument(rpc, m, [], clearPersisted) : Promise.resolve(readLegacy(m, clearPersisted));
}

async function scanForIndexMessages<D>(
  rpc: IndexLookupRpc<D>,
  maxMessages: number,
): Promise<{ hits: IndexMessage<D>[]; complete: boolean; scanned: number }> {
  let offsetId = 0;
  let scanned = 0;
  while (scanned < maxMessages) {
    let page: IndexMessage<D>[];
    try {
      page = await rpc.history(offsetId);
    } catch (e) {
      if (scanned === 0) throw new IndexLoadError(`Failed to read history: ${(e as Error).message}`);
      break;
    }
    if (page.length === 0) return { hits: [], complete: true, scanned };
    scanned += page.length;
    const hits = page.filter(isIndexMessage);
    if (hits.length > 0) return { hits, complete: false, scanned };
    offsetId = Math.min(...page.map((m) => m.id));
  }
  return { hits: [], complete: false, scanned };
}
