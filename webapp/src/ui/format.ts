// Display formatting (locale-aware, no file names ever logged).

const MONTHS = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const DATE_TIME = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

export const formatMonth = (year: number, month: number) => {
  const s = MONTHS.format(new Date(year, month - 1, 1));
  return s.charAt(0).toUpperCase() + s.slice(1);
};
export const formatDateTime = (ms: number) => DATE_TIME.format(new Date(ms));
export const formatDate = (ms: number) => DATE.format(new Date(ms));

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}
