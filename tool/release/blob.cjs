#!/usr/bin/env node
// Thin CLI over the official @vercel/blob SDK for tool/release/publish_blob.sh.
//
//   node blob.cjs base
//       Prints the store's public base URL (https://<store>.public.blob.vercel-storage.com).
//       BLOB_PUBLIC_BASE_URL wins when set; otherwise it is derived from the
//       store id inside BLOB_READ_WRITE_TOKEN (the same thing the SDK does).
//   node blob.cjs put FILE PATHNAME CONTENT_TYPE MAX_AGE_SECONDS
//       Public upload at exactly PATHNAME (no random suffix, overwrite allowed).
//   node blob.cjs prune PREFIX KEEP_VERSIONS...
//       Deletes every blob under PREFIX/releases/vX/ whose X is not listed.
//
// Environment: BLOB_READ_WRITE_TOKEN (required except for `base` with an
// explicit BLOB_PUBLIC_BASE_URL); BLOB_SDK_DIR = folder where
// `npm install @vercel/blob` was run (default: this folder).
// The token is never printed.
'use strict';

const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

function die(msg) {
  process.stderr.write('blob.cjs: ' + msg + '\n');
  process.exit(1);
}

function token() {
  const t = process.env.BLOB_READ_WRITE_TOKEN || '';
  if (!t) die('BLOB_READ_WRITE_TOKEN is not set');
  return t;
}

function sdk() {
  const dir = process.env.BLOB_SDK_DIR || __dirname;
  const req = createRequire(path.join(path.resolve(dir), 'noop.js'));
  try {
    return req('@vercel/blob');
  } catch (e) {
    die('@vercel/blob not found under ' + dir + ' (run: npm install --prefix "' + dir + '" @vercel/blob)');
  }
}

function base() {
  const explicit = (process.env.BLOB_PUBLIC_BASE_URL || '').replace(/\/+$/, '');
  if (explicit) return explicit;
  // vercel_blob_rw_<storeId>_<secret>
  const parts = token().split('_');
  if (parts.length < 5 || parts[0] !== 'vercel' || parts[1] !== 'blob' || !parts[3]) {
    die('cannot derive the store id from BLOB_READ_WRITE_TOKEN; set BLOB_PUBLIC_BASE_URL');
  }
  return 'https://' + parts[3].toLowerCase() + '.public.blob.vercel-storage.com';
}

async function put(file, pathname, contentType, maxAge) {
  const { put } = sdk();
  const body = fs.readFileSync(file);
  const res = await put(pathname, body, {
    access: 'public',
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType,
    cacheControlMaxAge: Math.max(60, parseInt(maxAge, 10) || 60),
    multipart: body.length > 8 * 1024 * 1024,
    token: token(),
  });
  if (res.pathname !== pathname) die('stored at ' + res.pathname + ' instead of ' + pathname);
  process.stdout.write('uploaded ' + pathname + '\n');
}

async function prune(prefix, keep) {
  const { list, del } = sdk();
  const root = prefix.replace(/\/+$/, '') + '/releases/';
  const keepSet = new Set(keep.filter(Boolean).map((v) => 'v' + v.replace(/^v/, '')));
  if (keepSet.size === 0) die('refusing to prune with an empty keep list');
  const doomed = [];
  let cursor;
  do {
    const page = await list({ prefix: root, cursor, limit: 1000, token: token() });
    for (const b of page.blobs) {
      const dir = b.pathname.slice(root.length).split('/')[0];
      if (dir && !keepSet.has(dir)) doomed.push(b);
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  for (const b of doomed) {
    await del(b.url, { token: token() });
    process.stdout.write('deleted ' + b.pathname + '\n');
  }
  process.stdout.write('pruned ' + doomed.length + ' blob(s); kept ' + [...keepSet].join(' ') + '\n');
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === 'base' && args.length === 0) return process.stdout.write(base() + '\n');
  if (cmd === 'put' && args.length === 4) return put(...args);
  if (cmd === 'prune' && args.length >= 2) return prune(args[0], args.slice(1));
  die('usage: base | put FILE PATHNAME CONTENT_TYPE MAX_AGE | prune PREFIX VERSION...');
}

main().catch((e) => die(e && e.message ? e.message : String(e)));
