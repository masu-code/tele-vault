// Guard: the web client must NEVER delete messages, and in this milestone it
// must not reference any Telegram write RPC at all (index writes and uploads
// arrive in M2, behind review). ESLint enforces the same on src/ (see
// eslint.config.js); this test also covers anything ESLint might skip.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const SCANNED_DIRS = ['src', 'public'];
const SCANNED_FILES = ['index.html', 'vite.config.ts'];

const NEVER = /deleteMessages|deleteHistory|deleteScheduledMessages|deleteChat\b/i;
const NOT_YET = /\b(sendMedia|sendMessage|editMessage|forwardMessages|uploadMedia|saveFilePart|saveBigFilePart|uploadFile)\b/;

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(ts|tsx|js|mjs|html|json)$/.test(name)) out.push(p);
  }
  return out;
}

const files = [...SCANNED_DIRS.flatMap((d) => walk(join(root, d))), ...SCANNED_FILES.map((f) => join(root, f))];

describe('no Telegram write RPCs in the web client', () => {
  it('scans a non-trivial set of files', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it('never references message deletion', () => {
    const hits = files.filter((f) => NEVER.test(readFileSync(f, 'utf8'))).map((f) => relative(root, f));
    expect(hits).toEqual([]);
  });

  it('references no write/upload RPC in this milestone', () => {
    const hits = files.filter((f) => NOT_YET.test(readFileSync(f, 'utf8'))).map((f) => relative(root, f));
    expect(hits).toEqual([]);
  });
});
