# Format fixtures (generated, synthetic)

Golden files exported from the Dart sources of truth in `packages/tv_core`
by `tool/export_fixtures.dart`. The web client's Vitest suite
(`webapp/test/formats.*.test.ts`) checks its TypeScript port against them.
Every name, id, date and pixel is synthetic. Do not edit by hand.

```
dart run tool/export_fixtures.dart          # regenerate (from tele-vault/)
dart run tool/export_fixtures.dart --check  # exit 1 if any file is stale
```

| Path | What | Checked how |
|---|---|---|
| `index/<n>.json` | raw index documents: current format, pretty-printed, legacy (no `archived`/`preview`/`thumb_packs`, unknown folder/part keys, several ISO spellings), string escapes, empty, the synthetic gallery | TS decode -> raw encode is byte-identical (except `v1_pretty`, flagged `roundTripExact: false`) |
| `index/<n>.dart.json` | `FileIndex.decode(raw).encode()`: what the Android app writes back | TS `canonicalIndexJson` must produce the same bytes |
| `index/<n>.summary.json` | counts, extra keys, file ids | TS decode must agree |
| `tvtp/<n>.tvtp` + `.expected.json` | TVTP packs (small, empty, damaged blob, bad TOC CRC, TOC-only) and Dart's `readToc`/`decode` result | TS reader must return the same TOC, ids, corrupt ids or error message |
| `tvtp/gallery.tvtp` | thumbnail pack for the gallery fixture (fixture mode) | every blob CRC-valid |
| `thumbhash/previews.json` | `th1:` wires with Dart's decoded RGBA, average ARGB and aspect ratio, plus wire-validity cases | RGBA within +-1, average and ratio exact, validity identical |
| `crc32.json` | CRC-32 vectors (incl. chained) | exact |

Time-zone note: no fixture depends on the generating machine's zone (UTC
values, or local wall-clock strings that Dart re-emits unchanged).
