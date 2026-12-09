// Mirrors test/capture_date_test.dart (cloud side) case by case. Local-time
// expectations are built with the same local constructor, so the test holds
// in any time zone.
import { describe, expect, it } from 'vitest';

import {
  captureDateFromName,
  cloudCaptureMs,
  decodeIndex,
  galleryItems,
  groupByMonth,
  plausibleCaptureMs,
  resolveCaptureMs,
  type FileItemView,
} from '../src/core/formats';
import { fixtureBytes } from './fixtures';

const NOW = local(2026, 11, 11, 12);
const parse = (name: string) => captureDateFromName(name, NOW);

function local(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): number {
  const t = new Date(0);
  t.setFullYear(y, mo - 1, d);
  t.setHours(h, mi, s, 0);
  return t.getTime();
}

const CREATED = Date.UTC(2026, 5, 20, 22);

function file(name: string, extra: Record<string, unknown> = {}): FileItemView {
  const doc = {
    files: [
      {
        id: `id-${name}`,
        name,
        folder_id: null,
        total_size: 1,
        mime_type: 'image/jpeg',
        created_at: '2026-06-20T22:00:00.000Z',
        parts: [{ message_id: 1, part: 0, size: 1 }],
        archived: false,
        ...extra,
      },
    ],
  };
  return decodeIndex(JSON.stringify(doc)).files[0];
}

describe('captureDateFromName', () => {
  it('camera and app patterns', () => {
    expect(parse('IMG_20190505_143022.jpg')).toBe(local(2019, 5, 5, 14, 30, 22));
    expect(parse('VID_20180102_030405.mp4')).toBe(local(2018, 1, 2, 3, 4, 5));
    expect(parse('PXL_20231224_235959123.jpg')).toBe(local(2023, 12, 24, 23, 59, 59));
    expect(parse('MVIMG_20200101_000001.jpg')).toBe(local(2020, 1, 1, 0, 0, 1));
    expect(parse('20170704_101112.jpg')).toBe(local(2017, 7, 4, 10, 11, 12));
    expect(parse('20170704_101112(1).jpg')).toBe(local(2017, 7, 4, 10, 11, 12));
    expect(parse('IMG_20190505_143022-edited.jpg')).toBe(local(2019, 5, 5, 14, 30, 22));
    expect(parse('Screenshot_20210309-081500.png')).toBe(local(2021, 3, 9, 8, 15));
    expect(parse('Screenshot_20210309_081500_com.app.jpg')).toBe(local(2021, 3, 9, 8, 15));
    expect(parse('Screenshot_2021-03-09-08-15-00-123_com.app.jpg')).toBe(local(2021, 3, 9, 8, 15));
    expect(parse('signal-2022-11-30-191817.jpg')).toBe(local(2022, 11, 30, 19, 18, 17));
    expect(parse('signal-2022-11-30-19-18-17-555.jpg')).toBe(local(2022, 11, 30, 19, 18, 17));
    expect(parse('WhatsApp Image 2020-02-14 at 21.05.33.jpeg')).toBe(local(2020, 2, 14, 21, 5, 33));
    expect(parse('WhatsApp Image 2020-02-14 at 9.05.33 PM.jpeg')).toBe(local(2020, 2, 14, 21, 5, 33));
    expect(parse('WhatsApp Image 2020-02-14 at 12.05.33 AM.jpeg')).toBe(local(2020, 2, 14, 0, 5, 33));
    expect(parse('WhatsApp Video 2020-02-14 at 21.05.33.mp4')).toBe(local(2020, 2, 14, 21, 5, 33));
    expect(parse('IMG-20150817-WA0003.jpg')).toBe(local(2015, 8, 17));
    expect(parse('VID-20150817-WA0003.mp4')).toBe(local(2015, 8, 17));
    expect(parse('img_20190505_143022.JPG')).toBe(local(2019, 5, 5, 14, 30, 22));
  });

  it('no recognized date -> null', () => {
    for (const name of [
      'image.jpg',
      'IMG_1234.jpg',
      'DSC00042.JPG',
      'photo_2019.jpg',
      'holiday 20190505_143022.jpg',
      '1699999999999.jpg',
      '',
    ]) {
      expect(parse(name), name).toBeNull();
    }
  });

  it('implausible dates are rejected', () => {
    expect(parse('IMG_19991231_235959.jpg')).toBeNull();
    expect(parse('IMG_20000101_000000.jpg')).toBe(local(2000, 1, 1));
    expect(parse('IMG_20261112_000000.jpg')).toBeNull();
    expect(parse('IMG_20261111_115959.jpg')).toBe(local(2026, 11, 11, 11, 59, 59));
    expect(parse('IMG_20230230_120000.jpg')).toBeNull();
    expect(parse('IMG_20231301_120000.jpg')).toBeNull();
    expect(parse('IMG_20230101_246000.jpg')).toBeNull();
    expect(parse('IMG_20230101_126000.jpg')).toBeNull();
    expect(parse('WhatsApp Image 2020-02-14 at 13.05.33 PM.jpeg')).toBeNull();
  });
});

describe('cloudCaptureMs', () => {
  it('stored taken_at wins over the name unless > 36 h apart, the name over createdAt', () => {
    const stored = local(2019, 5, 5, 20);
    expect(cloudCaptureMs(file('IMG_20190505_143022.jpg', { taken_at: stored }))).toBe(stored);
    expect(cloudCaptureMs(file('IMG_20190505_143022.jpg', { taken_at: local(2019, 5, 6, 23) }))).toBe(
      local(2019, 5, 6, 23),
    );
    expect(cloudCaptureMs(file('IMG_20190505_143022.jpg', { taken_at: local(2024, 11, 2) }))).toBe(
      local(2019, 5, 5, 14, 30, 22),
    );
    expect(cloudCaptureMs(file('IMG_20190505_143022.jpg'))).toBe(local(2019, 5, 5, 14, 30, 22));
    expect(cloudCaptureMs(file('image.jpg'))).toBe(CREATED);
  });

  it('an invalid stored value falls back', () => {
    expect(cloudCaptureMs(file('image.jpg', { taken_at: 'x' }))).toBe(CREATED);
    expect(cloudCaptureMs(file('image.jpg', { taken_at: 0 }))).toBe(CREATED);
  });

  it('an implausible stored value is skipped and never breaks grouping', () => {
    const nanos = local(2024, 1, 5) * 1_000_000;
    for (const bad of [nanos, 1e30, local(1999, 12, 31), local(2036, 3, 1)]) {
      const f = file('image.jpg', { taken_at: bad });
      expect(cloudCaptureMs(f)).toBe(CREATED);
    }
    expect(cloudCaptureMs(file('IMG_20190505_143022.jpg', { taken_at: local(2036, 3, 1) }))).toBe(
      local(2019, 5, 5, 14, 30, 22),
    );
  });
});

describe('resolveCaptureMs / bounds', () => {
  it('name wins past 36 h, raw wins within it', () => {
    const name = 'IMG-20240105-WA0012.jpg';
    expect(resolveCaptureMs(local(2026, 10, 1), name, NOW)).toBe(local(2024, 1, 5));
    expect(resolveCaptureMs(local(2024, 1, 6, 10), name, NOW)).toBe(local(2024, 1, 6, 10));
    expect(resolveCaptureMs(local(2024, 1, 7), name, NOW)).toBe(local(2024, 1, 5));
    expect(resolveCaptureMs(local(2024, 1, 7), 'IMG_1234.JPG', NOW)).toBe(local(2024, 1, 7));
    expect(resolveCaptureMs(null, name, NOW)).toBe(local(2024, 1, 5));
    expect(resolveCaptureMs(null, 'IMG_1234.JPG', NOW)).toBeNull();
  });

  it('bounds: year >= 2000, at most 1 day ahead', () => {
    expect(plausibleCaptureMs(local(1999, 12, 31, 23), NOW)).toBeNull();
    expect(plausibleCaptureMs(local(2000, 1, 1), NOW)).toBe(local(2000, 1, 1));
    expect(plausibleCaptureMs(local(2026, 11, 12), NOW)).toBe(local(2026, 11, 12));
    expect(plausibleCaptureMs(local(2026, 11, 13), NOW)).toBeNull();
    expect(plausibleCaptureMs(1e30, NOW)).toBeNull();
    expect(plausibleCaptureMs(Number.NaN, NOW)).toBeNull();
  });
});

describe('gallery grouping', () => {
  it('groups a cloud-only item by its name date', () => {
    const index = decodeIndex(
      JSON.stringify({
        files: [
          {
            id: 'a',
            name: 'IMG_20190505_143022.jpg',
            folder_id: null,
            total_size: 1,
            mime_type: 'image/jpeg',
            created_at: '2026-06-20T22:00:00.000Z',
            parts: [],
          },
        ],
      }),
    );
    const groups = groupByMonth(galleryItems(index));
    expect(groups.map((g) => g.key)).toEqual(['2019-05']);
  });

  it('gallery fixture: sorted newest first, months descending, archived and documents excluded', () => {
    const index = decodeIndex(fixtureBytes('index/gallery.json'));
    const items = galleryItems(index);
    expect(items.length).toBe(index.files.filter((f) => !f.archived && /^(image|video)\//.test(f.mimeType)).length);
    for (let i = 1; i < items.length; i++) expect(items[i - 1].captureMs).toBeGreaterThanOrEqual(items[i].captureMs);
    const groups = groupByMonth(items);
    const keys = groups.map((g) => g.key);
    expect([...keys].sort().reverse()).toEqual(keys);
    expect(new Set(keys).size).toBe(keys.length);
    expect(groups.reduce((n, g) => n + g.items.length, 0)).toBe(items.length);
    expect(galleryItems(index, { archived: true }).every((i) => i.file.archived)).toBe(true);
  });
});
