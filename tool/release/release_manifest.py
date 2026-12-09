#!/usr/bin/env python3
"""JSON / HTML generation for tool/release/publish_blob.sh (standard library only).

Subcommands print to stdout and never touch the network:

  manifest     latest.json / releases/vX/manifest.json for one version
  releases     releases.json with this version merged in (newest build first)
  is-latest    "true" when this build may become latest.json, else "false"
  published-at the published_at already stored for a version, or nothing
  index        index.html (stable versions only) for Obtainium's HTML source
  versions     the versions listed in a releases.json, one per line

Environment: TV_ABIS (space-separated, default "arm64-v8a armeabi-v7a") and
TV_KEEP (how many versions releases.json keeps, default 3; older versions'
files are pruned from storage by publish_blob.sh).

Schema: see "TeleVault - Plan web y distribucion" A.1. Consumers must ignore
unknown keys, so adding keys later is safe.
"""

import argparse
import hashlib
import html
import json
import os
import re
import sys

ABIS = tuple(os.environ.get("TV_ABIS", "arm64-v8a armeabi-v7a").split())
VERSION_RE = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$")
KEEP = max(1, int(os.environ.get("TV_KEEP", "3")))


def die(msg):
    print("release_manifest: " + msg, file=sys.stderr)
    sys.exit(1)


def as_bool(text):
    if text not in ("true", "false"):
        die("expected true or false, got %r" % text)
    return text == "true"


def check_version(version, prerelease):
    if not VERSION_RE.match(version):
        die("invalid version %r" % version)
    if ("-" in version) != prerelease:
        die("version %r and prerelease=%s disagree" % (version, prerelease))


def apk_name(version, abi):
    return "TeleVault-v%s-%s.apk" % (version, abi)


def read_sums(path):
    """SHA256SUMS.txt (sha256sum format) -> {file name: hex digest}."""
    sums = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            m = re.match(r"^([0-9a-fA-F]{64}) [ *](.+)$", line)
            if not m:
                die("unparseable line in %s" % path)
            sums[m.group(2)] = m.group(1).lower()
    return sums


def sha256_of(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_releases(path):
    """releases.json -> list of entries; a missing/"none" path is an empty list."""
    if not path or path == "none" or not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    if not isinstance(data, dict) or not isinstance(data.get("releases"), list):
        die("%s is not a releases.json document" % path)
    return data["releases"]


def cmd_manifest(a):
    prerelease = as_bool(a.prerelease)
    check_version(a.version, prerelease)
    if not re.match(r"^[0-9]+$", a.build):
        die("build must be a number")
    sums = read_sums(a.sums)
    base = "%s/%s" % (a.base.rstrip("/"), a.prefix.strip("/"))
    assets = {}
    for abi in ABIS:
        name = apk_name(a.version, abi)
        path = os.path.join(a.dist, name)
        if not os.path.isfile(path):
            die("missing %s" % path)
        digest = sha256_of(path)
        listed = sums.get(name)
        if listed is None:
            die("%s is not listed in %s" % (name, a.sums))
        if listed != digest:
            die("sha256 mismatch for %s (SHA256SUMS.txt says %s, file is %s)"
                % (name, listed, digest))
        asset = {
            "url": "%s/releases/v%s/%s" % (base, a.version, name),
            "size": os.path.getsize(path),
            "sha256": digest,
        }
        if a.latest:
            asset["latest_url"] = "%s/latest/TeleVault-%s.apk" % (base, abi)
        assets[abi] = asset
    doc = {
        "schema": 1,
        "app": "televault",
        "version": a.version,
        "build": int(a.build),
        "prerelease": prerelease,
        "published_at": a.published_at,
        "min_supported_build": None,
        "notes_url": "%s/releases/v%s/release-notes.md" % (base, a.version),
        "page_url": a.page_url,
        "assets": assets,
    }
    print(json.dumps(doc, indent=2))


def cmd_releases(a):
    prerelease = as_bool(a.prerelease)
    check_version(a.version, prerelease)
    entries = [e for e in load_releases(a.old) if e.get("version") != a.version]
    entries.append({
        "version": a.version,
        "build": int(a.build),
        "published_at": a.published_at,
        "prerelease": prerelease,
        "manifest_url": a.manifest_url,
    })
    # Newest build first, so backfilling an older tag lands in the right slot.
    entries.sort(key=lambda e: int(e.get("build", 0)), reverse=True)
    print(json.dumps({"schema": 1, "releases": entries[:KEEP]}, indent=2))


def cmd_is_latest(a):
    prerelease = as_bool(a.prerelease)
    if prerelease:
        print("false")
        return
    newer = [
        e for e in load_releases(a.releases)
        if not e.get("prerelease") and int(e.get("build", 0)) > int(a.build)
    ]
    print("false" if newer else "true")


def cmd_published_at(a):
    for e in load_releases(a.releases):
        if e.get("version") == a.version and e.get("published_at"):
            print(e["published_at"])
            return


def cmd_index(a):
    base = "%s/%s" % (a.base.rstrip("/"), a.prefix.strip("/"))
    stable = [e for e in load_releases(a.releases) if not e.get("prerelease")]
    out = [
        "<!doctype html>",
        '<html lang="en"><head><meta charset="utf-8">',
        "<title>TeleVault downloads</title>",
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        "</head><body>",
        "<h1>TeleVault downloads</h1>",
    ]
    for e in stable:
        version = str(e.get("version", ""))
        if not VERSION_RE.match(version):
            continue
        out.append("<h2>v%s</h2><ul>" % html.escape(version))
        for abi in ABIS:
            name = apk_name(version, abi)
            out.append('<li><a href="%s/releases/v%s/%s">%s</a></li>' % (
                html.escape(base), html.escape(version), html.escape(name),
                html.escape(name)))
        out.append("</ul>")
    out.append("</body></html>")
    print("\n".join(out))


def cmd_versions(a):
    for e in load_releases(a.releases):
        version = str(e.get("version", ""))
        if VERSION_RE.match(version):
            print(version)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest="cmd", required=True)

    m = sub.add_parser("manifest")
    m.add_argument("--version", required=True)
    m.add_argument("--build", required=True)
    m.add_argument("--prerelease", required=True)
    m.add_argument("--published-at", required=True)
    m.add_argument("--base", required=True)
    m.add_argument("--prefix", required=True)
    m.add_argument("--page-url", required=True)
    m.add_argument("--dist", required=True)
    m.add_argument("--sums", required=True)
    m.add_argument("--latest", action="store_true",
                   help="include latest_url per asset (only for latest.json)")
    m.set_defaults(fn=cmd_manifest)

    r = sub.add_parser("releases")
    r.add_argument("--old", default="none")
    r.add_argument("--version", required=True)
    r.add_argument("--build", required=True)
    r.add_argument("--prerelease", required=True)
    r.add_argument("--published-at", required=True)
    r.add_argument("--manifest-url", required=True)
    r.set_defaults(fn=cmd_releases)

    l = sub.add_parser("is-latest")
    l.add_argument("--releases", default="none")
    l.add_argument("--build", required=True)
    l.add_argument("--prerelease", required=True)
    l.set_defaults(fn=cmd_is_latest)

    pa = sub.add_parser("published-at")
    pa.add_argument("--releases", default="none")
    pa.add_argument("--version", required=True)
    pa.set_defaults(fn=cmd_published_at)

    i = sub.add_parser("index")
    i.add_argument("--releases", default="none")
    i.add_argument("--base", required=True)
    i.add_argument("--prefix", required=True)
    i.set_defaults(fn=cmd_index)

    vs = sub.add_parser("versions")
    vs.add_argument("--releases", required=True)
    vs.set_defaults(fn=cmd_versions)

    args = p.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
