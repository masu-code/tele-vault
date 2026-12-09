#!/usr/bin/env bash
# Checks what a visitor would download after publish_blob.sh ran. See the plan
# "TeleVault - Plan web y distribucion", A.3 step 4.
#
# Usage: verify_blob.sh VERSION BUILD PRERELEASE
# Environment: BLOB_PUBLIC_BASE_URL (required), BLOB_PREFIX (default: televault)
#
# - releases/vVERSION/manifest.json must say VERSION and its arm64 APK must
#   download and match the sha256 in the manifest and in SHA256SUMS.txt.
# - Stable only: latest.json must be VERSION, or a newer build (a backfill of
#   an older tag legitimately leaves latest.json alone).
# Public URLs only; no credentials involved. Fails the job on any mismatch.
set -euo pipefail

if [ "$#" -ne 3 ]; then
  echo "usage: $0 VERSION BUILD PRERELEASE" >&2
  exit 2
fi
VERSION="$1"; BUILD="$2"; PRERELEASE="$3"
: "${BLOB_PUBLIC_BASE_URL:?BLOB_PUBLIC_BASE_URL is required}"
BASE="${BLOB_PUBLIC_BASE_URL%/}/${BLOB_PREFIX:-televault}"

PY=python3
if ! python3 -c '' >/dev/null 2>&1; then PY=python; fi
# json_get FILE EXPRESSION-OF-d (a dict); prints the value.
json_get() { "$PY" -c 'import json,sys; d=json.load(open(sys.argv[1])); print(eval(sys.argv[2]))' "$1" "$2"; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
fetch() { curl -fsSL --retry 3 --retry-delay 5 "$1" -o "$2"; }

# Cache-busting query: the short-lived objects may still be cached for ~60 s.
STAMP="$(date +%s)"

fetch "$BASE/releases/v$VERSION/manifest.json?v=$STAMP" "$WORK/manifest.json"
GOT="$(json_get "$WORK/manifest.json" 'd["version"]')"
[ "$GOT" = "$VERSION" ] || { echo "manifest.json says $GOT, expected $VERSION" >&2; exit 1; }

URL="$(json_get "$WORK/manifest.json" 'd["assets"]["arm64-v8a"]["url"]')"
WANT="$(json_get "$WORK/manifest.json" 'd["assets"]["arm64-v8a"]["sha256"]')"
NAME="$(basename "$URL")"
fetch "$URL" "$WORK/$NAME"
fetch "$BASE/releases/v$VERSION/SHA256SUMS.txt?v=$STAMP" "$WORK/SHA256SUMS.txt"
# "hash  name" (Linux) or "hash *name" (binary mode): match the name exactly.
LISTED="$(awk -v n="$NAME" '$2 == n || $2 == "*" n { print $1 }' "$WORK/SHA256SUMS.txt")"
[ -n "$LISTED" ] || { echo "$NAME is not listed in SHA256SUMS.txt" >&2; exit 1; }
[ "$LISTED" = "$WANT" ] || { echo "SHA256SUMS.txt and manifest.json disagree for $NAME" >&2; exit 1; }
ACTUAL="$(sha256sum "$WORK/$NAME" | cut -d' ' -f1)"
[ "$ACTUAL" = "$WANT" ] || { echo "sha256 of $NAME differs from the manifest" >&2; exit 1; }

if [ "$PRERELEASE" = "false" ]; then
  fetch "$BASE/latest.json?v=$STAMP" "$WORK/latest.json"
  LATEST_V="$(json_get "$WORK/latest.json" 'd["version"]')"
  LATEST_B="$(json_get "$WORK/latest.json" 'd["build"]')"
  if [ "$LATEST_V" != "$VERSION" ] && [ "$LATEST_B" -le "$BUILD" ]; then
    echo "latest.json is $LATEST_V (build $LATEST_B), expected $VERSION (build $BUILD) or newer" >&2
    exit 1
  fi
fi
echo "Verified v$VERSION on $BASE"
