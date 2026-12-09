// Reads the golden fixtures exported by tool/export_fixtures.dart.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../fixtures/', import.meta.url));

export const fixtureBytes = (rel: string): Uint8Array => new Uint8Array(readFileSync(root + rel));
export const fixtureText = (rel: string): string => readFileSync(root + rel, 'utf8');
export const fixtureJson = <T>(rel: string): T => JSON.parse(fixtureText(rel)) as T;

export const INDEX_FIXTURES = ['v1_full', 'v1_pretty', 'legacy_minimal', 'escapes', 'empty', 'gallery'] as const;

export function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
