// Dart `DateTime.parse` / `toIso8601String` semantics, so dates in the index
// can be compared and re-emitted exactly like the Android app does.
//
// Dart keeps a "local" DateTime (no zone designator) as wall-clock time and
// re-emits it without a `Z`; anything with `Z` or an offset becomes UTC.
// Fractions keep microseconds (Dart has microsecond precision; JS Date has
// milliseconds only, so this module never round-trips through Date for the
// string form).

/** Calendar fields of a parsed Dart DateTime (normalized, microsecond precision). */
export interface DartDateTime {
  year: number;
  month: number; // 1..12
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
  microsecond: number;
  isUtc: boolean;
}

// Same grammar as dart:core DateTime.parse.
const RE =
  /^([+-]?\d{4,6})-?(\d\d)-?(\d\d)(?:[ T](\d\d)(?::?(\d\d)(?::?(\d\d)(?:[.,](\d+))?)?)?( ?[zZ]| ?([-+])(\d\d)(?::?(\d\d))?)?)?$/;

export class DartDateFormatError extends Error {}

/**
 * Parses like Dart's `DateTime.parse`. Throws [DartDateFormatError] on input
 * Dart would reject. Fractions beyond 6 digits are truncated.
 */
export function parseDartIso(s: string): DartDateTime {
  const m = RE.exec(s);
  if (!m) throw new DartDateFormatError(`Invalid date format: ${s}`);
  const year = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  const day = parseInt(m[3], 10);
  const hour = m[4] ? parseInt(m[4], 10) : 0;
  const minute = m[5] ? parseInt(m[5], 10) : 0;
  const second = m[6] ? parseInt(m[6], 10) : 0;
  const frac = (m[7] ?? '').slice(0, 6).padEnd(6, '0');
  const millisecond = parseInt(frac.slice(0, 3), 10);
  const microsecond = parseInt(frac.slice(3, 6), 10);
  const hasZone = m[8] !== undefined;
  let offsetMinutes = 0;
  if (m[9]) {
    const sign = m[9] === '-' ? -1 : 1;
    offsetMinutes = sign * (parseInt(m[10], 10) * 60 + (m[11] ? parseInt(m[11], 10) : 0));
  }
  // Normalize overflowing fields (Dart does the same arithmetic) on a UTC
  // timeline, which needs no knowledge of the local zone.
  const ms = utcMs(year, month, day, hour, minute - offsetMinutes, second, millisecond);
  return { ...fieldsOf(ms), microsecond, isUtc: hasZone };
}

function utcMs(y: number, mo: number, d: number, h: number, mi: number, s: number, ms: number): number {
  const date = new Date(0);
  date.setUTCFullYear(y, mo - 1, d);
  date.setUTCHours(h, mi, s, ms);
  return date.getTime();
}

function fieldsOf(ms: number): Omit<DartDateTime, 'microsecond' | 'isUtc'> {
  const d = new Date(ms);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    millisecond: d.getUTCMilliseconds(),
  };
}

const pad = (n: number, w: number) => String(n).padStart(w, '0');

/** Dart's `DateTime.toIso8601String()`. */
export function dartIsoString(t: DartDateTime): string {
  const y =
    t.year >= 0 && t.year <= 9999
      ? pad(t.year, 4)
      : (t.year < 0 ? '-' : '+') + pad(Math.abs(t.year), 6);
  const us = t.microsecond === 0 ? '' : pad(t.microsecond, 3);
  return (
    `${y}-${pad(t.month, 2)}-${pad(t.day, 2)}T${pad(t.hour, 2)}:${pad(t.minute, 2)}:` +
    `${pad(t.second, 2)}.${pad(t.millisecond, 3)}${us}${t.isUtc ? 'Z' : ''}`
  );
}

/** `DateTime.parse(s).toIso8601String()` in Dart. */
export function dartIsoNormalize(s: string): string {
  return dartIsoString(parseDartIso(s));
}

/**
 * Epoch milliseconds of [t]. A local (zone-less) value is interpreted in the
 * browser's time zone, as Dart does on the device.
 */
export function dartEpochMs(t: DartDateTime): number {
  if (t.isUtc) {
    return utcMs(t.year, t.month, t.day, t.hour, t.minute, t.second, t.millisecond);
  }
  const d = new Date(0);
  d.setFullYear(t.year, t.month - 1, t.day);
  d.setHours(t.hour, t.minute, t.second, t.millisecond);
  return d.getTime();
}

/** `DateTime.parse(s).toUtc().toIso8601String()` in Dart. */
export function dartIsoToUtc(s: string): string {
  const t = parseDartIso(s);
  if (t.isUtc) return dartIsoString(t);
  return dartIsoString({ ...fieldsOf(dartEpochMs(t)), microsecond: t.microsecond, isUtc: true });
}
