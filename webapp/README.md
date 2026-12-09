# TeleVault Web (M0 foundation)

Cloud-only web client for a TeleVault vault: shows what is already in the
user's Telegram Saved Messages (gallery by month, albums, files, viewer).
No access to the computer's files beyond what the user picks, no automatic
sync. Plan: `TeleVault - Plan web y distribucion.md`, Workstream B.

Stack: Vite + React + TypeScript, `@mtcute/web` (MTProto over WebSocket,
Wasm crypto, IndexedDB session) in a dedicated Web Worker,
`@tanstack/react-virtual` for the grid. All versions pinned exactly.

## Commands

```
npm install
npm run dev:fixtures   # UI on the synthetic fixture vault, no Telegram
npm run dev            # real mode: asks for api_id/api_hash, then QR or phone login
npm test               # Vitest: format parity with Dart, index lookup, no-write guard
npm run lint
npm run build
```

Fixtures come from the Dart side: `dart run tool/export_fixtures.dart`
(see `fixtures/README.md`).

## Layout

- `src/core/formats/` shared formats, read-only: index decode (raw-preserving)
  + Dart-canonical encode for parity, TVTP reader, `th1:` ThumbHash decode,
  CRC-32, capture date and month grouping (mirrors `lib/models/capture_date.dart`).
- `src/core/index/indexRemote.ts` the index lookup (`loadIndex`), a port of
  `lib/core/index/index_remote.dart` `remoteLoad`, over an RPC interface.
- `src/tg/` mtcute: worker (`worker.ts`), page client (`client.ts`: session
  check, QR login, phone + code + 2FA, log out, `loadIndex`), settings in
  IndexedDB (`settingsStore.ts`).
- `src/features/` screens; `src/fixtures/fixtureVault.ts` fixture mode.

## Hard rules

- Read-only in this milestone: no Telegram write RPC is referenced anywhere.
- **Never** delete messages (`deleteMessages` and friends). Enforced by
  ESLint (`eslint.config.js`) and `test/noWriteRpc.test.ts`.
- No credentials in code: each user enters their own api_id/api_hash; they
  stay in this origin's IndexedDB.
- Never log file names, captions or phone numbers.
- Index format changes must update Dart, the fixtures and this TS port together.
