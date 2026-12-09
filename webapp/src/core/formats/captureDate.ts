// When a cloud photo/video was taken. Port of lib/models/capture_date.dart
// (cloud side only): stored `taken_at`, then the date in the file name, then
// `created_at` (the upload time). Name dates are local wall-clock time, read
// in the browser's zone, exactly as the Android app reads them on the device.

import type { FileItemView } from './fileIndex';

/** Key in the file's extra JSON holding the capture time (epoch ms). */
export const TAKEN_AT_KEY = 'taken_at';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A name date more than this away from the stored date wins. */
const NAME_DATE_WINS_AFTER_MS = 36 * 60 * 60 * 1000;

function localMs(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): number {
  const t = new Date(0);
  t.setFullYear(y, mo - 1, d);
  t.setHours(h, mi, s, 0);
  return t.getTime();
}

/** [ms] when it is a believable capture time (2000-01-01 .. now + 1 day), else null. */
export function plausibleCaptureMs(ms: number | null | undefined, now: number = Date.now()): number | null {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return null;
  const min = localMs(2000, 1, 1);
  const max = now + DAY_MS;
  if (ms < min || ms > max) return null;
  return Math.trunc(ms);
}

// IMG_20240105_142233, VID_..., PXL_20240105_142233123, MVIMG_..., PANO_...,
// Screenshot_20240105-142233, and the bare Samsung 20240105_142233.
const COMPACT_NAME = /^(?:(?:IMG|VID|PXL|MVIMG|PANO|Screenshot)[_-])?(\d{4})(\d{2})(\d{2})[_-](\d{2})(\d{2})(\d{2})/i;
// WhatsApp on Android: IMG-20240105-WA0012 (date only).
const WHATSAPP_COMPACT_NAME = /^(?:IMG|VID)-(\d{4})(\d{2})(\d{2})-WA\d/i;
// Screenshot_2024-01-05-14-22-33-..., signal-2024-01-05-142233...,
// WhatsApp Image 2024-01-05 at 14.22.33 (optionally "2.22.33 PM").
const DASHED_NAME =
  /^(?:Screenshot|signal|WhatsApp (?:Image|Video))[ _-]+(\d{4})-(\d{2})-(\d{2})(?:[ _-]+(?:at[ ]+)?(\d{1,2})[.-]?(\d{2})[.-]?(\d{2})(?:[ ]?([AP]M))?)?/i;

function plausibleDate(
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  s: number,
  now: number,
): number | null {
  if (y < 2000 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  if (h > 23 || mi > 59 || s > 59) return null;
  const ms = localMs(y, mo, d, h, mi, s);
  const t = new Date(ms);
  // Feb 30 rolls over into March: reject instead.
  if (t.getFullYear() !== y || t.getMonth() + 1 !== mo || t.getDate() !== d) return null;
  if (ms > now) return null;
  return ms;
}

/**
 * The capture time encoded in a camera/app file name (local time), as epoch
 * ms; null when there is no recognized, plausible date.
 */
export function captureDateFromName(name: string, now: number = Date.now()): number | null {
  const n = (s: string | undefined) => (s === undefined ? null : parseInt(s, 10));
  let m = COMPACT_NAME.exec(name);
  if (m) return plausibleDate(n(m[1])!, n(m[2])!, n(m[3])!, n(m[4])!, n(m[5])!, n(m[6])!, now);
  m = WHATSAPP_COMPACT_NAME.exec(name);
  if (m) return plausibleDate(n(m[1])!, n(m[2])!, n(m[3])!, 0, 0, 0, now);
  m = DASHED_NAME.exec(name);
  if (m) {
    let hour = n(m[4]) ?? 0;
    const ampm = m[7]?.toUpperCase();
    if (ampm !== undefined) {
      if (hour < 1 || hour > 12) return null;
      hour = (hour % 12) + (ampm === 'PM' ? 12 : 0);
    }
    return plausibleDate(n(m[1])!, n(m[2])!, n(m[3])!, hour, n(m[5]) ?? 0, n(m[6]) ?? 0, now);
  }
  return null;
}

/**
 * The plausible [rawMs], unless the name carries a plausible date more than
 * 36 h away (then the name's); the name's date alone when [rawMs] is unusable.
 */
export function resolveCaptureMs(
  rawMs: number | null | undefined,
  name: string | null | undefined,
  now: number = Date.now(),
): number | null {
  const raw = plausibleCaptureMs(rawMs, now);
  const fromName = name == null ? null : captureDateFromName(name, now);
  if (raw === null) return fromName;
  if (fromName !== null && Math.abs(fromName - raw) > NAME_DATE_WINS_AFTER_MS) return fromName;
  return raw;
}

/** The stored `taken_at` when it is a positive number. */
export function storedTakenAt(f: Pick<FileItemView, 'extra'>): number | null {
  const v = f.extra[TAKEN_AT_KEY];
  return typeof v === 'number' && v > 0 ? v : null;
}

export type CaptureSource = 'taken_at' | 'name' | 'created_at';

const cache = new WeakMap<object, number>();

/** Capture time of a cloud item (epoch ms), cached per item instance. */
export function cloudCaptureMs(f: FileItemView): number {
  const hit = cache.get(f);
  if (hit !== undefined) return hit;
  const ms = resolveCaptureMs(storedTakenAt(f), f.name) ?? f.createdAtMs;
  cache.set(f, ms);
  return ms;
}

/** Which rule decided [cloudCaptureMs] (for diagnostics and tests). */
export function cloudCaptureSource(f: FileItemView, now: number = Date.now()): CaptureSource {
  const raw = plausibleCaptureMs(storedTakenAt(f), now);
  const resolved = resolveCaptureMs(storedTakenAt(f), f.name, now);
  if (resolved === null) return 'created_at';
  return raw !== null && resolved === raw ? 'taken_at' : 'name';
}
