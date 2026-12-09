#!/usr/bin/env bash
# Publishes one TeleVault release to Vercel Blob (public store). Replaces the
# earlier Cloudflare R2 design; layout and manifest schema are unchanged.
#
# Usage: publish_blob.sh VERSION BUILD PRERELEASE DIST_DIR NOTES_FILE
#   VERSION     e.g. 0.9.3 or 0.9.3-rc.1 (no leading "v")
#   BUILD       pubspec build number (the part after "+")
#   PRERELEASE  true | false
#   DIST_DIR    folder with TeleVault-vVERSION-<abi>.apk for every abi in
#               TV_ABIS, and SHA256SUMS.txt
#   NOTES_FILE  release notes markdown
#
# Environment:
#   BLOB_READ_WRITE_TOKEN  (required; never printed)
#   BLOB_PUBLIC_BASE_URL   optional; derived from the token when empty
#   BLOB_SDK_DIR           folder where `npm install @vercel/blob` ran
#   BLOB_PREFIX            path prefix inside the store (default: televault)
#   TV_ABIS                default "arm64-v8a armeabi-v7a" (Hobby plan: 1 GB
#                          storage, 10 GB transfer per month)
#   TV_KEEP                versions kept in storage (default 3); older
#                          releases/vX/ folders are deleted after publishing
#   TV_PAGE_URL            download page written into the manifest
#   PUBLISHED_AT           ISO-8601 UTC; default = value already in releases.json, else now
#   DRY_RUN=1              no token and no network: build every file into
#                          STAGE_DIR and print the uploads that would happen.
#                          An existing STAGE_DIR/releases.old.json stands in for
#                          the store's current releases.json.
#   STAGE_DIR              work folder (default: a temp dir)
#
# Upload order keeps latest.json from ever pointing at a missing file:
#   1 versioned files  2 latest/* copies  3 releases.json + index.html
#   4 latest.json  5 prune versions that fell out of releases.json
# Never add `set -x` here: the environment holds the Blob token.
set -euo pipefail

if [ "$#" -ne 5 ]; then
  echo "usage: $0 VERSION BUILD PRERELEASE DIST_DIR NOTES_FILE" >&2
  exit 2
fi
VERSION="$1"; BUILD="$2"; PRERELEASE="$3"; DIST_DIR="$4"; NOTES_FILE="$5"

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PY=python3
if ! python3 -c '' >/dev/null 2>&1; then PY=python; fi
manifest_tool() { "$PY" "$HERE/release_manifest.py" "$@"; }
blob_tool() { node "$HERE/blob.cjs" "$@"; }

DRY_RUN="${DRY_RUN:-0}"
PREFIX="${BLOB_PREFIX:-televault}"
PAGE_URL="${TV_PAGE_URL:-https://samuel-portfolio-cyan.vercel.app/televault/}"
export TV_ABIS="${TV_ABIS:-arm64-v8a armeabi-v7a}"
export TV_KEEP="${TV_KEEP:-3}"

if [ "$DRY_RUN" = "1" ]; then
  BASE="${BLOB_PUBLIC_BASE_URL:-https://dry-run.public.blob.vercel-storage.com}"
else
  [ -n "${BLOB_READ_WRITE_TOKEN:-}" ] || { echo "Missing BLOB_READ_WRITE_TOKEN" >&2; exit 1; }
  BASE="$(blob_tool base)"
fi
BASE="${BASE%/}"

case "$PRERELEASE" in true|false) ;; *) echo "PRERELEASE must be true or false" >&2; exit 2 ;; esac
case "$BUILD" in ''|*[!0-9]*) echo "BUILD must be a number" >&2; exit 2 ;; esac
[ -f "$NOTES_FILE" ] || { echo "Notes file not found: $NOTES_FILE" >&2; exit 1; }
[ -f "$DIST_DIR/SHA256SUMS.txt" ] || { echo "Missing $DIST_DIR/SHA256SUMS.txt" >&2; exit 1; }

if [ -n "${STAGE_DIR:-}" ]; then
  mkdir -p "$STAGE_DIR"
else
  STAGE_DIR="$(mktemp -d)"
  if [ "$DRY_RUN" != "1" ]; then trap 'rm -rf "$STAGE_DIR"' EXIT; fi
fi

# put LOCAL_FILE PATHNAME CONTENT_TYPE MAX_AGE_SECONDS
put() {
  local file="$1" key="$2" type="$3" age="$4"
  if [ "$DRY_RUN" = "1" ]; then
    printf 'PUT %s  (%s bytes, %s, max-age=%s)\n' "$key" "$(wc -c < "$file" | tr -d ' ')" "$type" "$age"
    return 0
  fi
  blob_tool put "$file" "$key" "$type" "$age"
}

LONG=31536000
SHORT=60
APK_TYPE='application/vnd.android.package-archive'

# ---- current releases.json (absent on the very first run) -----------------
OLD="$STAGE_DIR/releases.old.json"
if [ "$DRY_RUN" != "1" ]; then
  rm -f "$OLD"
  CODE="$(curl -sS -o "$OLD" -w '%{http_code}' "$BASE/$PREFIX/releases.json?t=$(date +%s)" || true)"
  case "$CODE" in
    200) ;;
    404) rm -f "$OLD" ;;
    *) echo "Could not read releases.json from the store (HTTP $CODE)" >&2; exit 1 ;;
  esac
fi
OLD_ARG="none"; [ -f "$OLD" ] && OLD_ARG="$OLD"

# ---- decide what this run is allowed to touch ------------------------------
IS_LATEST="$(manifest_tool is-latest --releases "$OLD_ARG" --build "$BUILD" --prerelease "$PRERELEASE")"
if [ "$PRERELEASE" = "false" ] && [ "$IS_LATEST" = "false" ]; then
  echo "A newer stable build is already published: latest/ and latest.json stay untouched."
fi
if [ -z "${PUBLISHED_AT:-}" ]; then
  PUBLISHED_AT="$(manifest_tool published-at --releases "$OLD_ARG" --version "$VERSION")"
fi
if [ -z "${PUBLISHED_AT:-}" ]; then
  PUBLISHED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
fi

VDIR="$PREFIX/releases/v$VERSION"
MANIFEST_URL="$BASE/$VDIR/manifest.json"

# ---- generate everything before uploading anything -------------------------
COMMON=(--version "$VERSION" --build "$BUILD" --prerelease "$PRERELEASE"
        --published-at "$PUBLISHED_AT" --base "$BASE" --prefix "$PREFIX"
        --page-url "$PAGE_URL" --dist "$DIST_DIR" --sums "$DIST_DIR/SHA256SUMS.txt")
manifest_tool manifest "${COMMON[@]}" > "$STAGE_DIR/manifest.json"
if [ "$IS_LATEST" = "true" ]; then
  manifest_tool manifest "${COMMON[@]}" --latest > "$STAGE_DIR/latest.json"
fi
manifest_tool releases --old "$OLD_ARG" --version "$VERSION" --build "$BUILD" \
  --prerelease "$PRERELEASE" --published-at "$PUBLISHED_AT" \
  --manifest-url "$MANIFEST_URL" > "$STAGE_DIR/releases.json"
manifest_tool index --releases "$STAGE_DIR/releases.json" --base "$BASE" \
  --prefix "$PREFIX" > "$STAGE_DIR/index.html"
mapfile -t KEEP_VERSIONS < <(manifest_tool versions --releases "$STAGE_DIR/releases.json")

# ---- 1. versioned files ------------------------------------------------------
for abi in $TV_ABIS; do
  name="TeleVault-v$VERSION-$abi.apk"
  put "$DIST_DIR/$name" "$VDIR/$name" "$APK_TYPE" "$LONG"
done
put "$DIST_DIR/SHA256SUMS.txt" "$VDIR/SHA256SUMS.txt" 'text/plain; charset=utf-8' "$LONG"
put "$NOTES_FILE" "$VDIR/release-notes.md" 'text/plain; charset=utf-8' "$LONG"
put "$STAGE_DIR/manifest.json" "$VDIR/manifest.json" 'application/json' "$LONG"

# ---- 2. latest/* copies (stable and newest only) ---------------------------
if [ "$IS_LATEST" = "true" ]; then
  for abi in $TV_ABIS; do
    put "$DIST_DIR/TeleVault-v$VERSION-$abi.apk" "$PREFIX/latest/TeleVault-$abi.apk" "$APK_TYPE" "$SHORT"
  done
fi

# ---- 3. history and human index ---------------------------------------------
put "$STAGE_DIR/releases.json" "$PREFIX/releases.json" 'application/json' "$SHORT"
put "$STAGE_DIR/index.html" "$PREFIX/index.html" 'text/html; charset=utf-8' "$SHORT"

# ---- 4. the pointer, last ----------------------------------------------------
if [ "$IS_LATEST" = "true" ]; then
  put "$STAGE_DIR/latest.json" "$PREFIX/latest.json" 'application/json' "$SHORT"
fi

# ---- 5. retention: only versions still listed in releases.json stay ---------
if [ "$DRY_RUN" = "1" ]; then
  echo "PRUNE $PREFIX/releases/ keeping: ${KEEP_VERSIONS[*]}"
else
  blob_tool prune "$PREFIX" "${KEEP_VERSIONS[@]}"
fi

echo "Done: v$VERSION (build $BUILD, prerelease=$PRERELEASE, latest=$IS_LATEST)"
if [ "$DRY_RUN" = "1" ]; then
  echo "DRY RUN: nothing was uploaded. Generated files are in $STAGE_DIR"
fi
