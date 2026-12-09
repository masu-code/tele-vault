import { describe, expect, it } from 'vitest';

import { crc32, decodeThumbPack, readThumbPackToc, thumbPackTocLength } from '../src/core/formats';
import { fixtureBytes, fixtureJson } from './fixtures';

type Expected = {
  toc: Record<string, unknown>;
  decoded: Record<string, unknown>;
};

function tocAsDart(bytes: Uint8Array) {
  try {
    const t = readThumbPackToc(bytes);
    return {
      pack_id: t.packId,
      created_at: t.createdAt,
      data_offset: t.dataOffset,
      malformed_entries: t.malformedEntries,
      corrupt_ids: t.corruptIds,
      entries: t.entries.map((e) => ({
        id: e.id,
        offset: e.offset,
        length: e.length,
        width: e.width,
        height: e.height,
        crc: e.crc,
        preview: e.preview,
      })),
    };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

function decodedAsDart(bytes: Uint8Array) {
  try {
    const d = decodeThumbPack(bytes);
    return {
      pack_id: d.packId,
      created_at: d.createdAt,
      ids: d.entries.map((e) => e.id),
      corrupt_ids: d.corruptIds,
      malformed_entries: d.malformedEntries,
    };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

describe('TVTP reader parity with ThumbPackCodec', () => {
  for (const name of ['small', 'empty', 'damaged_blob', 'bad_toc_crc', 'toc_only']) {
    it(name, () => {
      const bytes = fixtureBytes(`tvtp/${name}.tvtp`);
      const expected = fixtureJson<Expected>(`tvtp/${name}.expected.json`);
      expect(tocAsDart(bytes)).toEqual(expected.toc);
      expect(decodedAsDart(bytes)).toEqual(expected.decoded);
    });
  }

  it('reads the gallery pack: every blob is a JPEG with a matching CRC', () => {
    const bytes = fixtureBytes('tvtp/gallery.tvtp');
    expect(thumbPackTocLength(bytes.subarray(0, 16))).toBeGreaterThan(16);
    const pack = decodeThumbPack(bytes);
    expect(pack.entries.length).toBe(300);
    expect(pack.corruptIds).toEqual([]);
    for (const e of pack.entries) {
      expect(e.jpeg[0]).toBe(0xff);
      expect(e.jpeg[1]).toBe(0xd8);
    }
    const crcs = fixtureJson<{ gallery_thumb_crcs: number[] }>('crc32.json').gallery_thumb_crcs;
    expect(pack.entries.slice(0, crcs.length).map((e) => crc32(e.jpeg))).toEqual(crcs);
  });
});
