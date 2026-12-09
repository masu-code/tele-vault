# CLAUDE.md — TeleVault

Technical context for any session working in this repo. Keep it short and
public-safe: no credentials, keys, device ids, personal paths or account data
(those live in the owner's private notes, outside git).

## What it is

Flutter gallery + file manager (Android first; Windows builds) that stores the
user's photos/videos/files in **their own Telegram Saved Messages** over
MTProto. No server. Each user enters their own `api_id`/`api_hash`
(my.telegram.org) on first run. Versions: SemVer + Conventional Commits; see
`CHANGELOG.md`. Current line: 0.9.x (beta).

## Architecture (where things are)

- `packages/tg` — vendored MTProto client (fork of tg 0.0.20 + t 227). Every
  change is listed in `packages/tg/VENDORED.md`. Secure RNG, incoming msg_key
  verification, foreign/plaintext frame drop, zero-copy buffers
  (`lib/src/io`), pluggable crypto backend (`lib/src/crypto/backend.dart`).
  Goldens in `test/goldens/` are frozen — never regenerate.
- `packages/tv_crypto` — native AES-IGE/CTR + SHA-256 in C via dart:ffi
  (ARMv8 CE / AES-NI, portable fallback), built by a Dart build hook
  (`hook/build.dart`; on Windows it calls cl.exe directly).
- `packages/tv_core` — models (`FileItem`, `FileIndex` with `rebase`),
  codecs (ThumbHash previews `th1:`, TVTP thumbnail packs, crc32).
- `lib/core/telegram/client.dart` — `TelegramService`: connection, inactivity
  timeout, shared FLOOD_WAIT gate, revocation probe (`confirmRevocation`),
  session epoch, offline-safe session restore.
- `lib/core/index/*` + `lib/features/explorer/providers/index_provider.dart` —
  the vault index: a JSON document in Saved Messages (marker
  `TELEVAULT_INDEX_V1`). Writes are conditional on document id, rebase on
  conflict, local backup before every write, read-back verification. Callers
  must adopt the index `save`/`applyAndSave` returns.
- `lib/core/backup/*` — SQLite registry (`tv_registry.db`, `pending_index`
  table so an uploaded-but-unindexed file is never re-uploaded), WorkManager
  headless backup (`headless_sync.dart`), heartbeats.
- `lib/core/upload`, `lib/core/download` — workers on isolates; downloads are
  shared by file id, refresh file references, retry, safe failure codes.
- `lib/core/thumbnail/*` — ThumbStore, PreviewTable, prefetcher (stages:
  device → pack → server thumb → original), adaptive limiter, automatic
  maintenance (auto-pack with TOC coverage, capture-date recovery, backfill on
  Wi-Fi+charging), `MaintenanceLock`.
- `lib/core/metadata/*` — EXIF / MP4 `mvhd` capture-date readers.
- `lib/features/*` — UI (gallery, viewer with photo_view + media_kit,
  albums, explorer, auth, profile).

## Commands

- `flutter analyze lib` — baseline is 5 pre-existing infos; add none.
- `flutter test` — must pass (500+ tests).
- `cd packages/tg && dart test` / `dart analyze`.
- Never run two flutter/gradle builds in this folder at once (they corrupt
  each other's generated files).
- Release: bump `version:` in `pubspec.yaml`, add the `CHANGELOG.md` section,
  commit, tag `vX.Y.Z`, push the tag → `.github/workflows/release.yml` tests,
  signs (repo secrets `ANDROID_KEYSTORE_*`) and publishes split + universal
  APKs. Local signed builds read `android/key.properties` (gitignored); without
  it they fall back to debug signing — a debug-signed APK cannot update a
  release-signed install.
- Split-per-ABI APKs get versionCode `1000*abi + build`; keep the build
  number increasing so local and CI builds can update each other.

## Rules

- No destructive Telegram operations (no message deletes) outside code paths
  that already exist and were reviewed.
- Never log file names, paths, captions or phone numbers — ids and counts only
  (`test/upload_log_privacy_test.dart` enforces part of this).
- The owner's real gallery is private: measure with the synthetic/demo
  harnesses (`integration_test/synthetic_gallery_test.dart`,
  `integration_test/screenshots_test.dart`), never real data.
- Judge performance only in `--profile` builds on a device.
- On MIUI, `flutter drive`/`flutter run` uninstall the app if the install
  dialog is not accepted: install with `adb install -r` while the owner
  watches, and re-enable autostart after each install
  (`appops set <pkg> 10008 allow`).
- Offline is never "logged out": only a confirmed auth error on the home DC
  ends the session.

## In progress / next

- Planned: make the repo **private**, remove the MIT license, host the landing
  page inside the owner's portfolio site (`/televault/`) and the APKs on
  **Vercel Blob** (arm64 + armeabi-v7a only, last 3 versions; Hobby plan:
  1 GB storage, 10 GB transfer/month, blocked 30 days if exceeded), uploaded
  by `release.yml` via `tool/release/publish_blob.sh` when the secret
  `BLOB_READ_WRITE_TOKEN` exists. The app's update check reads
  `<portfolio>/televault/latest.json` (a rewrite to the store), so the store
  can change without breaking installed apps. Stop GitHub Pages.
- Idea: a **web/PWA** client. MTProto over WebSocket (`wss`) + WebCrypto/WASM
  crypto is viable; Android-only parts (isolates FFI crypto, WorkManager,
  photo_manager) need web equivalents or are dropped.
- Known open items: video streaming while downloading (local HTTP range
  proxy), fast edge-tap paging glitch in the viewer, photo crop, larger
  auto-pack bursts on idle Wi-Fi, onboarding (enter the phone once; explain
  the battery-optimisation screen), fling jumps in the gallery (needs a
  `--profile` measurement first).
