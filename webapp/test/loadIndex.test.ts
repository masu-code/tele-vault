// The index lookup (src/core/index/indexRemote.ts) against an in-memory
// Saved Messages, mirroring the cases of the Android lookup.
import { describe, expect, it } from 'vitest';

import {
  INDEX_MARKER,
  IndexLoadError,
  loadIndex,
  type IndexLookupRpc,
  type IndexMessage,
} from '../src/core/index/indexRemote';
import { fixtureBytes } from './fixtures';

type Doc = { bytes: Uint8Array };

interface FakeOptions {
  messages: IndexMessage<Doc>[];
  searchFails?: boolean;
  /** Messages the search index does not see (lagging indexing). */
  hiddenFromSearch?: number[];
  historyFailsAfterPages?: number;
}

function fake(opts: FakeOptions) {
  const calls: string[] = [];
  const sorted = [...opts.messages].sort((a, b) => b.id - a.id);
  let pages = 0;
  const rpc: IndexLookupRpc<Doc> = {
    async search() {
      calls.push('search');
      if (opts.searchFails) throw new Error('FLOOD_WAIT_X');
      return sorted
        .filter((m) => m.document && m.text.includes(INDEX_MARKER) && !opts.hiddenFromSearch?.includes(m.id))
        .slice(0, 100);
    },
    async getMessage(id) {
      calls.push(`get:${id}`);
      return sorted.filter((m) => m.id === id);
    },
    async history(offsetId) {
      calls.push(`history:${offsetId}`);
      if (opts.historyFailsAfterPages !== undefined && pages >= opts.historyFailsAfterPages) {
        throw new Error('network');
      }
      pages++;
      return sorted.filter((m) => offsetId === 0 || m.id < offsetId).slice(0, 100);
    },
    async download(doc) {
      calls.push('download');
      return doc.bytes;
    },
  };
  return { rpc, calls };
}

const indexBytes = fixtureBytes('index/v1_full.json');
const emptyBytes = fixtureBytes('index/empty.json');

const indexMsg = (id: number, bytes = indexBytes): IndexMessage<Doc> => ({
  id,
  text: INDEX_MARKER,
  document: { id: `doc-${id}`, size: bytes.length, handle: { bytes } },
});
const fileMsgs = (from: number, n: number): IndexMessage<Doc>[] =>
  Array.from({ length: n }, (_, i) => ({
    id: from + i,
    text: '',
    document: { id: `f${from + i}`, size: 1, handle: { bytes: new Uint8Array(1) } },
  }));

describe('loadIndex', () => {
  it('finds the index by marker search and decodes it byte-exactly', async () => {
    const { rpc, calls } = fake({ messages: [indexMsg(10), ...fileMsgs(11, 3000)] });
    const r = await loadIndex(rpc);
    expect(r.kind).toBe('document');
    expect(r.messageId).toBe(10);
    expect(r.documentId).toBe('doc-10');
    expect(r.index!.files.length).toBe(3);
    expect(r.index!.roundTripExact).toBe(true);
    expect(calls).toEqual(['search', 'download']);
  });

  it('prefers the remembered id, reports other snapshots without reading them', async () => {
    const { rpc, calls } = fake({ messages: [indexMsg(10), indexMsg(20, emptyBytes)] });
    const r = await loadIndex(rpc, { persistedId: 10 });
    expect(r.messageId).toBe(10);
    expect(r.otherSnapshotIds).toEqual([20]);
    expect(calls.filter((c) => c === 'download').length).toBe(1);
  });

  it('newest snapshot is primary when nothing is remembered', async () => {
    const { rpc } = fake({ messages: [indexMsg(10), indexMsg(20, emptyBytes)] });
    const r = await loadIndex(rpc);
    expect(r.messageId).toBe(20);
    expect(r.otherSnapshotIds).toEqual([10]);
  });

  it('adds the remembered id when the search lags', async () => {
    const { rpc } = fake({ messages: [indexMsg(50)], hiddenFromSearch: [50] });
    const r = await loadIndex(rpc, { persistedId: 50 });
    expect(r.messageId).toBe(50);
  });

  it('falls back to a history scan when the search fails', async () => {
    const { rpc } = fake({ messages: [indexMsg(5), ...fileMsgs(6, 450)], searchFails: true });
    const r = await loadIndex(rpc);
    expect(r.kind).toBe('document');
    expect(r.messageId).toBe(5);
  });

  it('reads a legacy text-message index', async () => {
    const payload = new TextDecoder().decode(indexBytes);
    const { rpc } = fake({
      messages: [{ id: 3, text: `${INDEX_MARKER}\n${payload}`, document: null }, ...fileMsgs(4, 10)],
    });
    const r = await loadIndex(rpc);
    expect(r.kind).toBe('legacy');
    expect(r.index!.files.length).toBe(3);
  });

  it('a stale remembered id is reported for clearing', async () => {
    const { rpc } = fake({ messages: fileMsgs(1, 10) });
    const r = await loadIndex(rpc, { persistedId: 999 });
    expect(r.kind).toBe('none');
    expect(r.clearPersisted).toBe(true);
  });

  it('an empty account is "none" only when the search worked or history was fully read', async () => {
    const ok = await loadIndex(fake({ messages: fileMsgs(1, 120) }).rpc);
    expect(ok.kind).toBe('none');
    const scannedAll = await loadIndex(fake({ messages: fileMsgs(1, 120), searchFails: true }).rpc);
    expect(scannedAll.kind).toBe('none');
  });

  it('refuses to call the vault empty when search failed and the scan was cut short', async () => {
    const { rpc } = fake({ messages: fileMsgs(1, 6000), searchFails: true });
    await expect(loadIndex(rpc)).rejects.toThrow(IndexLoadError);
    const broken = fake({ messages: fileMsgs(1, 400), searchFails: true, historyFailsAfterPages: 2 });
    await expect(loadIndex(broken.rpc)).rejects.toThrow(IndexLoadError);
  });

  it('a corrupt index document is an error, not an empty vault', async () => {
    const { rpc } = fake({ messages: [indexMsg(7, new TextEncoder().encode('{"files":[{"id":1}]}'))] });
    await expect(loadIndex(rpc)).rejects.toThrow(IndexLoadError);
  });
});
