import { describe, expect, it } from 'vitest';

import { decodePreview, previewAspectRatio, previewAverageArgb, previewFromWire } from '../src/core/formats';
import { fixtureJson } from './fixtures';

interface Case {
  name: string;
  wire: string;
  width: number;
  height: number;
  rgba_base64: string;
  average_argb: number;
  aspect_ratio: number;
}

const data = fixtureJson<{ cases: Case[]; wire_validity: { wire: string; valid: boolean }[] }>(
  'thumbhash/previews.json',
);

describe('th1: previews (ThumbHash) parity with PreviewCodec', () => {
  for (const c of data.cases) {
    it(`${c.name}: decoded RGBA within +-1 of Dart`, () => {
      const img = decodePreview(c.wire)!;
      expect(img).not.toBeNull();
      expect([img.width, img.height]).toEqual([c.width, c.height]);
      const expected = Buffer.from(c.rgba_base64, 'base64');
      expect(img.rgba.length).toBe(expected.length);
      let maxDiff = 0;
      let exact = 0;
      for (let i = 0; i < expected.length; i++) {
        const d = Math.abs(img.rgba[i] - expected[i]);
        maxDiff = Math.max(maxDiff, d);
        if (d === 0) exact++;
      }
      expect(maxDiff).toBeLessThanOrEqual(1);
      // Same algorithm, same float ops: virtually every byte is identical.
      expect(exact / expected.length).toBeGreaterThan(0.99);
    });

    it(`${c.name}: average colour and aspect ratio match exactly`, () => {
      expect(previewAverageArgb(c.wire)).toBe(c.average_argb);
      expect(previewAspectRatio(c.wire)).toBe(c.aspect_ratio);
    });
  }

  it('accepts and rejects the same wire strings as Dart', () => {
    for (const v of data.wire_validity) {
      expect({ wire: v.wire, valid: previewFromWire(v.wire) !== null }).toEqual(v);
    }
  });
});
