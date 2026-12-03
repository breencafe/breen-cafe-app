/** Pure CSV helpers (no React Native imports, so they can be unit tested). */
export type Cell = string | number | boolean | null | undefined;

/** One CSV field. Text starting with = + - @ is prefixed so Excel can't run it as a formula; numbers are left alone. */
function field(v: Cell): string {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  let t = String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

/** Rows (first row = headers) to CSV text. */
export const toCsv = (rows: Cell[][]): string => rows.map((r) => r.map(field).join(',')).join('\r\n');

/** Date and time in East Africa Time (UTC+3), independent of the phone's own timezone. */
export function eat(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  return new Date(t + 3 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ');
}

