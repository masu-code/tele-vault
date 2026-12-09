import { describe, expect, it } from 'vitest';

import { DartDateFormatError, dartIsoNormalize, dartIsoToUtc } from '../src/core/formats';

describe('Dart DateTime.parse / toIso8601String', () => {
  it.each([
    ['2021-03-04T05:06:07', '2021-03-04T05:06:07.000'],
    ['2021-03-04T05:06:07.5+02:00', '2021-03-04T03:06:07.500Z'],
    ['2021-03-09', '2021-03-09T00:00:00.000'],
    ['2021-03-10 01:02:03Z', '2021-03-10T01:02:03.000Z'],
    ['2022-01-02T03:04:05.123456Z', '2022-01-02T03:04:05.123456Z'],
    ['2022-01-02T03:04:05.000100Z', '2022-01-02T03:04:05.000100Z'],
    ['20220102T030405Z', '2022-01-02T03:04:05.000Z'],
    ['2022-01-01T00:30:00-01:00', '2022-01-01T01:30:00.000Z'],
    ['2022-01-01T00:30:00+01:00', '2021-12-31T23:30:00.000Z'],
  ])('%s -> %s', (input, expected) => {
    expect(dartIsoNormalize(input)).toBe(expected);
  });

  it('toUtc of a UTC string keeps it', () => {
    expect(dartIsoToUtc('2026-11-11T12:30:45.123Z')).toBe('2026-11-11T12:30:45.123Z');
  });

  it('rejects what Dart rejects', () => {
    expect(() => dartIsoNormalize('yesterday')).toThrow(DartDateFormatError);
    expect(() => dartIsoNormalize('2021-3-4')).toThrow(DartDateFormatError);
  });
});
