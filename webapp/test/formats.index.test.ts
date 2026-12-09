import { describe, expect, it } from 'vitest';

import {
  archivedMediaFiles,
  canonicalIndexJson,
  decodeIndex,
  encodeIndexRaw,
  IndexFormatError,
  mediaFiles,
} from '../src/core/formats';
import { fixtureBytes, fixtureJson, fixtureText, INDEX_FIXTURES } from './fixtures';

interface Summary {
  version: number;
  folders: number;
  files: number;
  albums: number;
  thumb_packs: number;
  media_files: number;
  archived_media_files: number;
  extra_keys: string[];
  file_ids: string[];
}

describe('index JSON parity with Dart', () => {
  for (const name of INDEX_FIXTURES) {
    describe(name, () => {
      const bytes = fixtureBytes(`index/${name}.json`);
      const index = decodeIndex(bytes);

      it('decodes to the same counts and ids as FileIndex.decode', () => {
        const s = fixtureJson<Summary>(`index/${name}.summary.json`);
        expect(index.version).toBe(s.version);
        expect(index.folders.length).toBe(s.folders);
        expect(index.files.length).toBe(s.files);
        expect(index.albums.length).toBe(s.albums);
        expect(index.thumbPacks.length).toBe(s.thumb_packs);
        expect(mediaFiles(index).length).toBe(s.media_files);
        expect(archivedMediaFiles(index).length).toBe(s.archived_media_files);
        expect(Object.keys(index.extra)).toEqual(s.extra_keys);
        expect(index.files.map((f) => f.id)).toEqual(s.file_ids);
      });

      it('canonical encoding equals Dart FileIndex.decode(raw).encode() byte for byte', () => {
        expect(canonicalIndexJson(index)).toBe(fixtureText(`index/${name}.dart.json`));
      });

      if (name === 'v1_pretty') {
        it('is flagged as not byte-exact under compact re-encoding', () => {
          expect(index.roundTripExact).toBe(false);
        });
      } else {
        it('raw decode -> encode is byte-identical', () => {
          expect(index.roundTripExact).toBe(true);
          const out = new TextEncoder().encode(encodeIndexRaw(index));
          expect(Buffer.from(out).equals(Buffer.from(bytes))).toBe(true);
        });
      }
    });
  }

  it('keeps unknown keys raw and in order', () => {
    const index = decodeIndex(fixtureBytes('index/v1_full.json'));
    const c = index.files.find((f) => f.id === 'file-c')!;
    expect(Object.keys(c.extra)).toEqual(['future_flag', 'future_obj']);
    expect(c.extra['future_obj']).toEqual({ z: [1, 2, 3], a: null, nested: { k: 'v' } });
    const a = index.files.find((f) => f.id === 'file-a')!;
    expect(a.extra['taken_at']).toBe(1704464553000);
    expect(a.preview?.startsWith('th1:')).toBe(true);
    expect(Object.keys(index.extra)).toEqual(['zz_future_top']);
    const b = index.files.find((f) => f.id === 'file-b')!;
    expect(b.archived).toBe(true);
    expect(b.parts.map((p) => p.part)).toEqual([0, 1, 2]);
    expect(b.totalSize).toBe(4200000000);
  });

  it('reads old documents with Dart defaults', () => {
    const index = decodeIndex(fixtureBytes('index/legacy_minimal.json'));
    expect(index.albums).toEqual([]);
    expect(index.thumbPacks).toEqual([]);
    expect(index.files.every((f) => !f.archived && f.preview === null)).toBe(true);
  });

  it('flags documents that JSON.stringify cannot reproduce', () => {
    expect(decodeIndex('{"version":1,"x":1.0}').roundTripExact).toBe(false);
    expect(decodeIndex('{"version":1,"x":9007199254740993}').roundTripExact).toBe(false);
    expect(decodeIndex('{"version":1,"x":1}').roundTripExact).toBe(true);
  });

  it('rejects malformed documents like the Dart casts do', () => {
    expect(() => decodeIndex('[]')).toThrow(IndexFormatError);
    expect(() => decodeIndex('{"files":[{"id":1}]}')).toThrow(IndexFormatError);
    expect(() => decodeIndex('not json')).toThrow(IndexFormatError);
    expect(() =>
      decodeIndex(
        '{"files":[{"id":"a","name":"n","total_size":1,"mime_type":"x","created_at":"yesterday","parts":[]}]}',
      ),
    ).toThrow(IndexFormatError);
  });

  it('never mutates the parsed document', () => {
    const index = decodeIndex(fixtureBytes('index/v1_full.json'));
    expect(Object.isFrozen(index)).toBe(true);
    expect(Object.isFrozen(index.files[0])).toBe(true);
  });
});
