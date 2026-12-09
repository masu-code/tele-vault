// Exports byte-exact golden fixtures of the vault formats (index JSON, TVTP
// thumbnail packs, `th1:` ThumbHash previews, CRC-32) for the TypeScript web
// client in `webapp/`, so both implementations are tested against the same
// bytes (see webapp/fixtures/README.md).
//
// Synthetic data only: every name, id, date and pixel below is generated
// here. Output is deterministic and independent of the machine's time zone.
//
//   dart run tool/export_fixtures.dart          # (re)write webapp/fixtures/
//   dart run tool/export_fixtures.dart --check  # exit 1 if any file differs
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:image/image.dart' as img;
import 'package:tv_core/tv_core.dart';

Future<void> main(List<String> args) async {
  final check = args.contains('--check');
  final outDir = Directory.fromUri(Platform.script.resolve('../webapp/fixtures/'));
  final files = buildFixtures();
  var stale = 0;
  for (final e in files.entries) {
    final f = File.fromUri(outDir.uri.resolve(e.key));
    if (check) {
      final same = f.existsSync() && _sameBytes(f.readAsBytesSync(), e.value);
      if (!same) {
        stale++;
        stderr.writeln('stale: ${e.key}');
      }
    } else {
      f.parent.createSync(recursive: true);
      f.writeAsBytesSync(e.value);
    }
  }
  if (check) {
    if (stale > 0) {
      stderr.writeln('$stale fixture file(s) out of date; '
          'run: dart run tool/export_fixtures.dart');
      exit(1);
    }
    stdout.writeln('fixtures up to date (${files.length} files)');
  } else {
    stdout.writeln('wrote ${files.length} fixture files to ${outDir.path}');
  }
}

bool _sameBytes(List<int> a, List<int> b) {
  if (a.length != b.length) return false;
  for (var i = 0; i < a.length; i++) {
    if (a[i] != b[i]) return false;
  }
  return true;
}

List<int> _utf8(String s) => utf8.encode(s);
List<int> _json(Object? o) => utf8.encode(jsonEncode(o));
List<int> _prettyJson(Object? o) =>
    utf8.encode('${const JsonEncoder.withIndent('  ').convert(o)}\n');

/// Relative path -> bytes.
Map<String, List<int>> buildFixtures() {
  final out = <String, List<int>>{};
  _indexFixtures(out);
  _thumbHashFixtures(out);
  final gallery = _galleryFixtures(out);
  _packFixtures(out);
  _crcFixtures(out, gallery);
  return out;
}

// ---------------------------------------------------------------------------
// Index documents
// ---------------------------------------------------------------------------

/// Writes `index/<name>.json` (the raw document), `<name>.dart.json` (what the
/// Android app writes back after decoding it: `FileIndex.decode(raw).encode()`)
/// and `<name>.summary.json` (counts).
void _addIndex(Map<String, List<int>> out, String name, List<int> raw) {
  final index = FileIndex.decode(utf8.decode(raw));
  out['index/$name.json'] = raw;
  out['index/$name.dart.json'] = _utf8(index.encode());
  out['index/$name.summary.json'] = _prettyJson({
    'version': index.version,
    'folders': index.folders.length,
    'files': index.files.length,
    'albums': index.albums.length,
    'thumb_packs': index.thumbPacks.length,
    'media_files': index.mediaFiles.length,
    'archived_media_files': index.archivedMediaFiles.length,
    'extra_keys': index.extra.keys.toList(),
    'file_ids': [for (final f in index.files) f.id],
  });
}

void _indexFixtures(Map<String, List<int>> out) {
  // 1. Current format, built from the models (what the app writes today).
  final full = FileIndex(
    folders: const [
      Folder(id: 'fold-docs', name: 'Documents', parentId: null),
      Folder(id: 'fold-inv', name: 'Invoices', parentId: 'fold-docs'),
      Folder(id: 'fold-uni', name: 'Fotos – ñandú 🦤', parentId: null),
    ],
    files: [
      FileItem(
        id: 'file-a',
        name: 'IMG_20240105_142233.jpg',
        folderId: null,
        totalSize: 2345678,
        mimeType: 'image/jpeg',
        createdAt: DateTime.utc(2026, 11, 2, 18, 4, 5, 123),
        parts: const [FilePart(messageId: 101, part: 0, size: 2345678)],
        preview: _previewOf(_synthRgba(7, 64, 48), 64, 48),
        extra: const {'taken_at': 1704464553000},
      ),
      FileItem(
        id: 'file-b',
        name: 'clip.mp4',
        folderId: 'fold-uni',
        totalSize: 4200000000,
        mimeType: 'video/mp4',
        createdAt: DateTime.utc(2025, 7, 1, 9, 30, 0, 0, 250),
        parts: const [
          FilePart(messageId: 201, part: 0, size: 2097152000),
          FilePart(messageId: 202, part: 1, size: 2097152000),
          FilePart(messageId: 203, part: 2, size: 5696000),
        ],
        archived: true,
      ),
      FileItem(
        id: 'file-c',
        name: 'report "final" \\ v2.pdf',
        folderId: 'fold-inv',
        totalSize: 51234,
        mimeType: 'application/pdf',
        createdAt: DateTime(2023, 3, 4, 5, 6, 7),
        parts: const [FilePart(messageId: 301, part: 0, size: 51234)],
        extra: const {
          'future_flag': true,
          'future_obj': {
            'z': [1, 2, 3],
            'a': null,
            'nested': {'k': 'v'},
          },
        },
      ),
    ],
    albums: [
      Album(
        id: 'album-1',
        name: 'Trip',
        fileIds: const ['file-a', 'file-b'],
        createdAt: DateTime.utc(2025, 8, 9, 10, 11, 12),
      ),
      Album(
        id: 'album-2',
        name: 'Empty',
        fileIds: const [],
        createdAt: DateTime(2024, 2, 29, 23, 59, 59, 999),
      ),
    ],
    thumbPacks: [
      ThumbPackRef(
        id: '0b1c2d3e-aaaa-4bbb-8ccc-1234567890ab',
        messageId: 9001,
        count: 2,
        size: 12345,
        createdAt: DateTime.utc(2026, 11, 11, 12, 30, 45, 123),
      ),
    ],
    extra: const {
      'zz_future_top': {'enabled': false, 'list': []},
    },
  );
  final fullMap = full.toJson();
  _addIndex(out, 'v1_full', _json(fullMap));

  // 2. The same document pretty-printed: decodes the same, but is not
  //    byte-identical after a compact re-encode.
  _addIndex(out, 'v1_pretty', _prettyJson(fullMap));

  // 3. An index as written by older app versions: no `archived`, no
  //    `preview`, no `thumb_packs`, an album without `file_ids`, no albums
  //    key, unknown keys on a folder and a part (which the Dart models drop),
  //    and several ISO date spellings.
  _addIndex(
    out,
    'legacy_minimal',
    _json({
      'version': 1,
      'folders': [
        {'id': 'f1', 'name': 'Old', 'parent_id': null, 'color': 'red'},
      ],
      'files': [
        {
          'id': 'l1',
          'name': 'IMG-20150817-WA0003.jpg',
          'folder_id': null,
          'total_size': 1000,
          'mime_type': 'image/jpeg',
          'created_at': '2021-03-04T05:06:07',
          'parts': [
            {'message_id': 11, 'part': 0, 'size': 1000, 'dc': 2},
          ],
        },
        {
          'id': 'l2',
          'name': 'notes.txt',
          'folder_id': 'f1',
          'total_size': 12,
          'mime_type': 'text/plain',
          'created_at': '2021-03-04T05:06:07.5+02:00',
          'parts': [
            {'message_id': 12, 'part': 0, 'size': 12},
          ],
        },
        {
          'id': 'l3',
          'name': 'Screenshot_20210309-081500.png',
          'folder_id': null,
          'total_size': 77,
          'mime_type': 'image/png',
          'created_at': '2021-03-09',
          'parts': [
            {'message_id': 13, 'part': 0, 'size': 77},
          ],
        },
        {
          'id': 'l4',
          'name': 'scan.png',
          'folder_id': null,
          'total_size': 78,
          'mime_type': 'image/png',
          'created_at': '2021-03-10 01:02:03Z',
          'parts': [
            {'message_id': 14, 'part': 0, 'size': 78},
          ],
        },
        {
          'id': 'l5',
          'name': 'micro.png',
          'folder_id': null,
          'total_size': 79,
          'mime_type': 'image/png',
          'created_at': '2022-01-02T03:04:05.123456Z',
          'parts': [
            {'message_id': 15, 'part': 0, 'size': 79},
          ],
        },
      ],
    }),
  );

  // 4. String escaping: control characters, quotes, backslashes, a slash,
  //    U+2028/U+2029, a non-BMP emoji, combining marks and a lone surrogate.
  _addIndex(
    out,
    'escapes',
    _json(FileIndex(
      files: [
        FileItem(
          id: 'esc-1',
          name: 'tab\there\nnew "q" \\ /    \u{1F600} é \u0001\u001f\u007f',
          folderId: null,
          totalSize: 1,
          mimeType: 'text/plain',
          createdAt: DateTime.utc(2024, 1, 1),
          parts: const [FilePart(messageId: 1, part: 0, size: 1)],
          extra: const {'lone': '\ud800x', 'bell': '\u0007\b\f\r'},
        ),
      ],
    ).toJson()),
  );

  // 5. The empty index the app creates on a fresh account.
  _addIndex(out, 'empty', _utf8(FileIndex.empty().encode()));
}

// ---------------------------------------------------------------------------
// Synthetic pixels
// ---------------------------------------------------------------------------

/// Deterministic straight-RGBA test image: a hue gradient with a soft disc,
/// optionally with an alpha falloff.
Uint8List _synthRgba(int seed, int w, int h, {bool alpha = false}) {
  final rnd = math.Random(seed);
  final hue = rnd.nextDouble() * 360;
  final hue2 = (hue + 40 + rnd.nextDouble() * 80) % 360;
  final cx = w * (0.3 + rnd.nextDouble() * 0.4);
  final cy = h * (0.3 + rnd.nextDouble() * 0.4);
  final r = math.min(w, h) * (0.2 + rnd.nextDouble() * 0.2);
  final out = Uint8List(w * h * 4);
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) {
      final t = (x / w + y / h) / 2;
      final base = _hsv(hue + (hue2 - hue) * t, 0.55, 0.35 + 0.45 * (1 - t));
      final d = math.sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy));
      // Hard-edged disc (1 px anti-aliasing) and a darker ground band, so a
      // real thumbnail is visibly sharper than its ThumbHash placeholder.
      final k = (r - d + 0.5).clamp(0.0, 1.0);
      final ground = y > h * 0.72 ? 0.55 : 1.0;
      final disc = _hsv(hue2, 0.35, 0.95);
      final i = (y * w + x) * 4;
      for (var c = 0; c < 3; c++) {
        out[i + c] = ((base[c] * ground) * (1 - k) + disc[c] * k).round().clamp(0, 255);
      }
      out[i + 3] = alpha
          ? (255 * (1 - (d / (math.max(w, h) * 0.6))).clamp(0.0, 1.0)).round()
          : 255;
    }
  }
  return out;
}

List<double> _hsv(double h, double s, double v) {
  h = h % 360;
  final c = v * s;
  final x = c * (1 - ((h / 60) % 2 - 1).abs());
  final m = v - c;
  final (r, g, b) = h < 60
      ? (c, x, 0.0)
      : h < 120
          ? (x, c, 0.0)
          : h < 180
              ? (0.0, c, x)
              : h < 240
                  ? (0.0, x, c)
                  : h < 300
                      ? (x, 0.0, c)
                      : (c, 0.0, x);
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

String _previewOf(Uint8List rgba, int w, int h) =>
    PreviewCodec.toWire(PreviewCodec.encodeRgba(rgba, w, h)!);

Uint8List _jpeg(Uint8List rgba, int w, int h, {int quality = 70}) {
  final image = img.Image.fromBytes(
    width: w,
    height: h,
    bytes: Uint8List.fromList(rgba).buffer,
    numChannels: 4,
  );
  return Uint8List.fromList(img.encodeJpg(image, quality: quality));
}

// ---------------------------------------------------------------------------
// ThumbHash previews (`th1:`)
// ---------------------------------------------------------------------------

void _thumbHashFixtures(Map<String, List<int>> out) {
  final cases = <Map<String, Object?>>[];
  void add(String name, int seed, int w, int h, {bool alpha = false}) {
    final rgba = _synthRgba(seed, w, h, alpha: alpha);
    final wire = _previewOf(rgba, w, h);
    final decoded = PreviewCodec.decode(wire)!;
    cases.add({
      'name': name,
      'source_width': w,
      'source_height': h,
      'wire': wire,
      'width': decoded.width,
      'height': decoded.height,
      'rgba_base64': base64.encode(decoded.rgba),
      'average_argb': PreviewCodec.averageArgb(wire),
      'aspect_ratio': PreviewCodec.aspectRatio(wire),
    });
  }

  add('landscape_opaque', 1, 64, 48);
  add('portrait_opaque', 2, 40, 90);
  add('square_alpha', 3, 50, 50, alpha: true);
  add('wide_alpha', 4, 100, 30, alpha: true);
  add('downscaled_from_large', 5, 400, 300);
  add('tiny', 6, 1, 1);

  final invalid = <Map<String, Object?>>[];
  for (final wire in [
    '',
    'th1:',
    'th2:AAAA',
    'th1:!!!!',
    'th1:AAAAAAA=',
    'TH1:${(cases.first['wire'] as String).substring(4)}',
    (cases[1]['wire'] as String).replaceAll('=', ''),
    (cases[1]['wire'] as String).replaceAll('+', '-').replaceAll('/', '_'),
    ' ${cases.first['wire']}',
    '${cases.first['wire']}AAAA',
    'th1:${'A' * 200}',
  ]) {
    invalid.add({'wire': wire, 'valid': PreviewCodec.fromWire(wire) != null});
  }
  out['thumbhash/previews.json'] =
      _prettyJson({'cases': cases, 'wire_validity': invalid});
}

// ---------------------------------------------------------------------------
// Synthetic gallery (drives the web UI's fixture mode)
// ---------------------------------------------------------------------------

class _GalleryItem {
  _GalleryItem(this.file, this.rgba, this.w, this.h);
  final FileItem file;
  final Uint8List rgba;
  final int w;
  final int h;
}

const String _galleryPackId = '6f1d2c3b-0000-4000-8000-0000000f1a07';
final DateTime _galleryPackCreated = DateTime.utc(2026, 11, 20, 8);

String _two(int v) => v.toString().padLeft(2, '0');

/// Returns the gallery's thumbnail JPEGs (for the CRC fixture).
List<Uint8List> _galleryFixtures(Map<String, List<int>> out) {
  final rnd = math.Random(20261209);
  final items = <_GalleryItem>[];
  var msg = 5000;
  var t = DateTime.utc(2025, 1, 3, 10);
  for (var i = 0; i < 300; i++) {
    // ~45 h apart on average: Jan 2025 .. mid 2026, never in the future.
    t = t.add(Duration(hours: 20 + rnd.nextInt(50), minutes: rnd.nextInt(60)));
    final stamp = '${t.year}${_two(t.month)}${_two(t.day)}';
    final clock = '${_two(t.hour)}${_two(t.minute)}${_two(t.second)}';
    final kind = i % 10;
    late String name;
    var mime = 'image/jpeg';
    var created = DateTime.utc(2026, 11, 2, 18, i % 60, i % 60);
    Map<String, dynamic> extra = const {};
    switch (kind) {
      case 6:
        name = 'photo_${1000 + i}.jpg';
        extra = {'taken_at': DateTime.utc(t.year, t.month, t.day, 12).millisecondsSinceEpoch};
      case 7:
        name = 'image_${1000 + i}.jpg';
        created = t;
      case 8:
        name = 'VID_${stamp}_$clock.mp4';
        mime = 'video/mp4';
      case 9:
        name = 'Screenshot_$stamp-$clock.png';
        mime = 'image/png';
      default:
        name = 'IMG_${stamp}_$clock.jpg';
    }
    final landscape = rnd.nextInt(3) != 0;
    final w = landscape ? 128 : 96;
    final h = landscape ? 96 : 128;
    final rgba = _synthRgba(1000 + i, w, h);
    final size = mime == 'video/mp4'
        ? 20000000 + rnd.nextInt(400000000)
        : 800000 + rnd.nextInt(4000000);
    items.add(_GalleryItem(
      FileItem(
        id: 'g${i.toString().padLeft(4, '0')}',
        name: name,
        folderId: i % 25 == 0 ? 'gf-camera' : null,
        totalSize: size,
        mimeType: mime,
        createdAt: created,
        parts: [FilePart(messageId: msg++, part: 0, size: size)],
        archived: i % 37 == 5,
        preview: _previewOf(rgba, w, h),
        extra: extra,
      ),
      rgba,
      w,
      h,
    ));
  }

  // Non-media files for the Files screen.
  final docs = <FileItem>[];
  const docNames = [
    ('invoice_2025_01.pdf', 'application/pdf', 'gf-invoices'),
    ('invoice_2025_02.pdf', 'application/pdf', 'gf-invoices'),
    ('taxes.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'gf-docs'),
    ('cv.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'gf-docs'),
    ('notes.txt', 'text/plain', 'gf-docs'),
    ('song.mp3', 'audio/mpeg', 'gf-music'),
    ('album.zip', 'application/zip', 'gf-music'),
    ('backup.tar', 'application/x-tar', null),
    ('readme.md', 'text/markdown', null),
  ];
  for (var i = 0; i < docNames.length; i++) {
    final (name, mime, folder) = docNames[i];
    final size = 1000 + rnd.nextInt(9000000);
    docs.add(FileItem(
      id: 'd${i.toString().padLeft(3, '0')}',
      name: name,
      folderId: folder,
      totalSize: size,
      mimeType: mime,
      createdAt: DateTime.utc(2025, 3 + i, 10, 9),
      parts: [FilePart(messageId: msg++, part: 0, size: size)],
    ));
  }
  docs.add(FileItem(
    id: 'd-big',
    name: 'disk_image.iso',
    folderId: 'gf-docs',
    totalSize: 4200000000,
    mimeType: 'application/octet-stream',
    createdAt: DateTime.utc(2025, 12, 1, 12),
    parts: [
      FilePart(messageId: msg++, part: 0, size: 2097152000),
      FilePart(messageId: msg++, part: 1, size: 2097152000),
      FilePart(messageId: msg++, part: 2, size: 5696000),
    ],
  ));

  // The pack holds every media thumbnail.
  final jpegs = <Uint8List>[];
  final entries = <ThumbPackEntry>[];
  for (final it in items) {
    final jpeg = _jpeg(it.rgba, it.w, it.h, quality: 60);
    jpegs.add(jpeg);
    entries.add(ThumbPackEntry(
      id: it.file.id,
      jpeg: jpeg,
      width: it.w,
      height: it.h,
      preview: it.file.preview,
    ));
  }
  final pack = ThumbPackCodec.encode(
    packId: _galleryPackId,
    createdAt: _galleryPackCreated,
    entries: entries,
  );

  final media = [for (final it in items) it.file];
  final index = FileIndex(
    folders: const [
      Folder(id: 'gf-docs', name: 'Documents', parentId: null),
      Folder(id: 'gf-invoices', name: 'Invoices', parentId: 'gf-docs'),
      Folder(id: 'gf-music', name: 'Music', parentId: null),
      Folder(id: 'gf-camera', name: 'Camera exports', parentId: null),
    ],
    files: [...media, ...docs],
    albums: [
      Album(
        id: 'ga-trips',
        name: 'Trips',
        fileIds: [for (var i = 3; i < 300; i += 9) media[i].id],
        createdAt: DateTime.utc(2025, 6, 1),
      ),
      Album(
        id: 'ga-family',
        name: 'Family',
        fileIds: [for (var i = 10; i < 300; i += 13) media[i].id],
        createdAt: DateTime.utc(2025, 9, 1),
      ),
      Album(
        id: 'ga-shots',
        name: 'Screenshots',
        fileIds: [for (final f in media) if (f.mimeType == 'image/png') f.id],
        createdAt: DateTime.utc(2026, 1, 1),
      ),
      Album(
        id: 'ga-empty',
        name: 'New album',
        fileIds: const [],
        createdAt: DateTime.utc(2026, 11, 1),
      ),
    ],
    thumbPacks: [
      ThumbPackRef(
        id: _galleryPackId,
        messageId: msg++,
        count: entries.length,
        size: pack.length,
        createdAt: _galleryPackCreated,
      ),
    ],
  );
  _addIndex(out, 'gallery', _utf8(index.encode()));
  out['tvtp/gallery.tvtp'] = pack;
  return jpegs;
}

// ---------------------------------------------------------------------------
// TVTP packs
// ---------------------------------------------------------------------------

Map<String, Object?> _tocJson(ThumbPackToc toc) => {
      'pack_id': toc.packId,
      'created_at': toc.createdAt.toIso8601String(),
      'data_offset': toc.dataOffset,
      'malformed_entries': toc.malformedEntries,
      'corrupt_ids': toc.corruptIds,
      'entries': [
        for (final e in toc.entries)
          {
            'id': e.id,
            'offset': e.offset,
            'length': e.length,
            'width': e.width,
            'height': e.height,
            'crc': e.crc,
            'preview': e.preview,
          }
      ],
    };

Map<String, Object?> _decodedJson(ThumbPackDecoded d) => {
      'pack_id': d.packId,
      'created_at': d.createdAt.toIso8601String(),
      'ids': [for (final e in d.entries) e.id],
      'corrupt_ids': d.corruptIds,
      'malformed_entries': d.malformedEntries,
    };

void _addPack(Map<String, List<int>> out, String name, Uint8List bytes) {
  out['tvtp/$name.tvtp'] = bytes;
  Object? toc;
  Object? decoded;
  try {
    toc = _tocJson(ThumbPackCodec.readToc(bytes));
    decoded = _decodedJson(ThumbPackCodec.decode(bytes));
  } on ThumbPackFormatException catch (e) {
    toc = {'error': e.message};
    decoded = {'error': e.message};
  }
  out['tvtp/$name.expected.json'] = _prettyJson({'toc': toc, 'decoded': decoded});
}

void _packFixtures(Map<String, List<int>> out) {
  final created = DateTime.utc(2026, 11, 11, 12, 30, 45, 123);
  const packId = '0b1c2d3e-aaaa-4bbb-8ccc-1234567890ab';
  final entries = <ThumbPackEntry>[
    for (var i = 0; i < 4; i++)
      ThumbPackEntry(
        id: 'thumb-$i',
        jpeg: _jpeg(_synthRgba(50 + i, 80 + 8 * i, 60), 80 + 8 * i, 60),
        width: 80 + 8 * i,
        height: 60,
        preview: i.isEven ? _previewOf(_synthRgba(50 + i, 80 + 8 * i, 60), 80 + 8 * i, 60) : null,
      ),
  ];
  final small = ThumbPackCodec.encode(packId: packId, createdAt: created, entries: entries);
  _addPack(out, 'small', small);
  _addPack(out, 'empty', ThumbPackCodec.encode(packId: packId, createdAt: created, entries: const []));

  // One blob damaged after packing: its CRC no longer matches.
  final damaged = Uint8List.fromList(small);
  final toc = ThumbPackCodec.readToc(small);
  final e1 = toc.entries[1];
  damaged[toc.dataOffset + e1.offset + e1.length ~/ 2] ^= 0x5A;
  _addPack(out, 'damaged_blob', damaged);

  // Container damage: the TOC CRC no longer matches.
  final badToc = Uint8List.fromList(small);
  badToc[ThumbPackCodec.headerLength + 5] ^= 0x01;
  _addPack(out, 'bad_toc_crc', badToc);

  // Only the header + TOC (what a ranged download fetches first).
  _addPack(out, 'toc_only', Uint8List.sublistView(small, 0, toc.dataOffset));
}

// ---------------------------------------------------------------------------
// CRC-32
// ---------------------------------------------------------------------------

String _hex(List<int> b) => [for (final x in b) x.toRadixString(16).padLeft(2, '0')].join();

void _crcFixtures(Map<String, List<int>> out, List<Uint8List> galleryJpegs) {
  final rnd = math.Random(32);
  final random = Uint8List.fromList([for (var i = 0; i < 1000; i++) rnd.nextInt(256)]);
  final cases = <Map<String, Object?>>[
    {'name': 'empty', 'hex': '', 'crc': crc32(const [])},
    {'name': 'ascii_123456789', 'hex': _hex(ascii.encode('123456789')), 'crc': crc32(ascii.encode('123456789'))},
    {'name': 'a', 'hex': _hex(ascii.encode('a')), 'crc': crc32(ascii.encode('a'))},
    {'name': 'random_1000', 'hex': _hex(random), 'crc': crc32(random)},
    {
      'name': 'random_1000_chained_at_333',
      'hex': _hex(random),
      'split': 333,
      'crc': crc32(random, crc: crc32(random, end: 333), start: 333),
    },
  ];
  out['crc32.json'] = _prettyJson({
    'cases': cases,
    'gallery_thumb_crcs': [for (final j in galleryJpegs.take(5)) crc32(j)],
  });
}
