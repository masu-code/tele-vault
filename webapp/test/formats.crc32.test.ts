import { describe, expect, it } from 'vitest';

import { crc32 } from '../src/core/formats';
import { fixtureJson, hexToBytes } from './fixtures';

interface Case {
  name: string;
  hex: string;
  crc: number;
  split?: number;
}

describe('crc32 parity with Dart', () => {
  for (const c of fixtureJson<{ cases: Case[] }>('crc32.json').cases) {
    it(c.name, () => {
      const bytes = hexToBytes(c.hex);
      const got = c.split === undefined ? crc32(bytes) : crc32(bytes, crc32(bytes, 0, 0, c.split), c.split);
      expect(got).toBe(c.crc);
    });
  }

  it('check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
});
